/**
 * Anbindungen an externe Dienste. Im Demomodus ruft die Warteschlange keinen Adapter auf.
 * Live-Aufrufe folgen den offiziellen Dokumentationen (Stand 12/2026, siehe docs/INTEGRATIONEN.md).
 * Jeder Live-Adapter ist als "implementiert, nicht live getestet" gekennzeichnet, bis ein echter Test erfolgt ist.
 */
import type { Ctx } from '../lib/core';
import type { Adapter, AdapterResult, OutboxRow } from '../lib/outbox';

const META_API = 'https://graph.facebook.com/v27.0';
const LEXWARE_API = 'https://api.lexware.io/v1';

async function httpJson(url: string, init: RequestInit): Promise<{ status: number; body: any }> {
  const res = await fetch(url, init);
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

/** Benachrichtigung ohne vertrauliche Details: nur Projektname und Link in die private App. */
const notify: Adapter = {
  name: 'Benachrichtigung',
  configured: (ctx) => !!(ctx.env.TELEGRAM_BOT_TOKEN && ctx.env.TELEGRAM_CHAT_ID) || !!(ctx.env.RESEND_API_KEY && ctx.env.NOTIFY_EMAIL),
  async execute(ctx, _row, p: { text: string; link: string }) {
    const text = `${p.text}\n${p.link}`;
    if (ctx.env.TELEGRAM_BOT_TOKEN && ctx.env.TELEGRAM_CHAT_ID) {
      const r = await httpJson(`https://api.telegram.org/bot${ctx.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: ctx.env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
      });
      if (r.status !== 200 || !r.body?.ok) return { ok: false, error: `Telegram antwortet ${r.status}: ${r.body?.description ?? ''}` };
      return { ok: true, providerRef: `tg:${r.body.result.message_id}` };
    }
    return sendResend(ctx, { to: ctx.env.NOTIFY_EMAIL!, subject: p.text, text }, _row.idempotency_key);
  },
};

async function sendResend(ctx: Ctx, m: { to: string; subject: string; text: string }, idemKey: string): Promise<AdapterResult> {
  const r = await httpJson('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${ctx.env.RESEND_API_KEY}`, 'content-type': 'application/json', 'Idempotency-Key': idemKey.slice(0, 256) },
    body: JSON.stringify({ from: ctx.env.NOTIFY_FROM_EMAIL, to: [m.to], subject: m.subject, text: m.text }),
  });
  if (r.status >= 500) return { ok: false, uncertain: true, error: `Resend ${r.status}` };
  if (r.status !== 200) return { ok: false, error: `Resend ${r.status}: ${r.body?.message ?? ''}` };
  return { ok: true, providerRef: `resend:${r.body.id}` };
}

const emailSend: Adapter = {
  name: 'E-Mail',
  configured: (ctx) => !!(ctx.env.RESEND_API_KEY && ctx.env.NOTIFY_FROM_EMAIL),
  execute: (ctx, row, p: { to: string; subject: string; text: string }) => sendResend(ctx, p, row.idempotency_key),
};

/**
 * Meta Marketing API. Budget-relevante Aufrufe:
 *  - Kampagnen-Ausgabenlimit: Feld spend_cap (Cent, Mindestwert ca. 100 USD-Gegenwert), wird nach dem Setzen zurückgelesen.
 *  - Ad-Set lifetime_budget: Gesamtbudget je Anzeigengruppe (Bildtest: je Motiv eine Anzeigengruppe, gleiche Ausrichtung).
 */
const meta: Adapter = {
  name: 'Meta Ads',
  configured: (ctx) => !!ctx.env.META_ACCESS_TOKEN,
  async execute(ctx, _row: OutboxRow, p: any): Promise<AdapterResult> {
    const token = ctx.env.META_ACCESS_TOKEN!;
    const post = (path: string, params: Record<string, string>) =>
      httpJson(`${META_API}/${path}`, { method: 'POST', body: new URLSearchParams({ ...params, access_token: token }) });
    if (p.action === 'set_cap') {
      const r = await post(p.externalCampaignId, { spend_cap: String(p.capCents) });
      if (r.status !== 200) return { ok: false, error: `Meta ${r.status}: ${r.body?.error?.message ?? ''}` };
      const check = await httpJson(`${META_API}/${p.externalCampaignId}?fields=spend_cap&access_token=${token}`, {});
      if (Number(check.body?.spend_cap) !== p.capCents) return { ok: false, error: 'Ausgabenlimit nach dem Setzen nicht bestätigt.' };
      return { ok: true, providerRef: `meta-cap:${p.externalCampaignId}` };
    }
    if (p.action === 'set_adset_budget') {
      const r = await post(p.externalAdsetId, { lifetime_budget: String(p.lifetimeBudgetCents) });
      if (r.status !== 200) return { ok: false, error: `Meta ${r.status}: ${r.body?.error?.message ?? ''}` };
      return { ok: true, providerRef: `meta-adset:${p.externalAdsetId}` };
    }
    if (p.action === 'pause') {
      const r = await post(p.externalCampaignId, { status: 'PAUSED' });
      if (r.status !== 200) return { ok: false, error: `Meta ${r.status}: ${r.body?.error?.message ?? ''}` };
      return { ok: true, providerRef: `meta-pause:${p.externalCampaignId}` };
    }
    // Kampagnenanlage (launch) bewusst nur als Entwurf im Status PAUSED; Aktivierung erfolgt nach Prüfung im Werbeanzeigenmanager.
    if (p.action === 'launch') {
      const r = await post(`act_${p.adAccountId}/campaigns`, {
        name: p.name,
        objective: 'OUTCOME_LEADS',
        status: 'PAUSED',
        special_ad_categories: '[]',
        spend_cap: String(p.capCents),
      });
      if (r.status !== 200) return { ok: false, error: `Meta ${r.status}: ${r.body?.error?.message ?? ''}` };
      return { ok: true, providerRef: `meta-campaign:${r.body.id}` };
    }
    return { ok: false, error: `Unbekannte Meta-Aktion ${p.action}` };
  },
};

/** Lexware Office (Tarif XL nötig). Rechnungen werden als Entwurf angelegt; Finalisieren nur auf ausdrückliche Freigabe. */
const lexware: Adapter = {
  name: 'Lexware Office',
  configured: (ctx) => !!ctx.env.LEXOFFICE_API_KEY,
  async execute(ctx, _row, p: any) {
    const r = await httpJson(`${LEXWARE_API}/invoices${p.finalize ? '?finalize=true' : ''}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ctx.env.LEXOFFICE_API_KEY}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(p.document),
    });
    if (r.status === 429) return { ok: false, error: 'Lexware: Ratenlimit (2 Anfragen/Sekunde) erreicht.', nextAction: 'Wird beim nächsten Lauf wiederholt.' };
    if (r.status >= 500) return { ok: false, uncertain: true, error: `Lexware ${r.status}` };
    if (r.status !== 200 && r.status !== 201) return { ok: false, error: `Lexware ${r.status}: ${r.body?.message ?? JSON.stringify(r.body)}` };
    return { ok: true, providerRef: `lexware:${r.body.id}` };
  },
};

function notConnected(name: string): Adapter {
  return {
    name,
    configured: () => false,
    async execute() {
      return { ok: false, error: `${name}: Live-Anbindung ist noch nicht eingerichtet.`, nextAction: 'Siehe Einstellungen › Integrationen: fehlende Zugangsdaten und erster Test.' };
    },
  };
}

const registry: Record<string, Adapter> = {
  notify,
  email_send: emailSend,
  ads_launch: meta,
  ads_budget: meta,
  ads_cap: meta,
  ads_pause: meta,
  ads_stop: meta,
  invoice_issue: lexware,
  calendar_book: notConnected('Kalender'),
  calendar_cancel: notConnected('Kalender'),
  sms: notConnected('SMS'),
  social_publish: notConnected('Social-Media-Veröffentlichung'),
  agent_stop: notConnected('Agentenplattform'),
  call_forward_off: notConnected('Telefonie'),
};

export function adapterFor(kind: string): Adapter {
  return registry[kind] ?? notConnected(kind);
}
