/**
 * Posteingang für Interessenten.
 *
 * Grundregel: Jede neue Anfrage landet zuerst beim Inhaber. Weder Formular noch Agent noch Automatik
 * leiten an den Kunden weiter. Eine Weiterleitung entsteht nur über prepareHandoff() nach der
 * Entscheidung "Zur Übergabe freigeben" – und gilt erst nach "Übergabe bestätigen" als erfolgt.
 */
import type { Ctx } from '../lib/core';
import { addDays, audit, id, nowIso, parseJson, UserError } from '../lib/core';
import { enqueue, processOutbox } from '../lib/outbox';
import { getFacts, factSatisfied } from './facts';
import { getProject } from './projects';

export const LEAD_STATUS: Record<string, string> = {
  neu: 'Neu – wartet auf deine Prüfung',
  qualifiziert: 'Qualifiziert',
  rueckfrage: 'Rückfrage nötig',
  unpassend: 'Unpassend',
  zur_uebergabe: 'Zur Übergabe freigegeben',
  nachricht_vorbereitet: 'Nachricht vorbereitet',
  uebergabe_bestaetigt: 'Übergabe bestätigt',
  gespraech_gefuehrt: 'Gespräch geführt',
  angebot_erstellt: 'Angebot erstellt',
  auftrag_gewonnen: 'Auftrag gewonnen',
  bezahlt: 'Bezahlt',
  verloren: 'Verloren',
};

export const SOURCE_LABEL: Record<string, string> = {
  formular: 'Formular', anzeige: 'Anzeige', email: 'E-Mail', chat: 'Website-Chat', telefon: 'Telefon', manuell: 'Manuell',
};

export interface Lead {
  id: string;
  project_id: string | null;
  source: string;
  source_detail: string | null;
  creative_id: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  concern: string | null;
  object_type: string | null;
  location: string | null;
  reachability: string | null;
  raw: string | null;
  status: string;
  qualified: number | null;
  duplicate_of: string | null;
  won_value_cents: number | null;
  fee_cents: number | null;
  external_ref: string | null;
  received_at: string;
  updated_at: string;
}

export const normPhone = (p?: string | null) => (p ? p.replace(/[^\d+]/g, '').replace(/^0049/, '+49').replace(/^0(?=\d)/, '+49') : null);
export const normEmail = (e?: string | null) => (e ? e.trim().toLowerCase() : null);

export interface LeadInput {
  projectId?: string | null;
  publicKey?: string | null;
  creativeId?: string | null;
  source: string;
  sourceDetail?: string;
  name?: string;
  email?: string;
  phone?: string;
  concern?: string;
  objectType?: string;
  location?: string;
  reachability?: string;
  raw?: unknown;
  externalRef?: string;
  receivedAt?: string;
}

/** Anfrage aufnehmen. Idempotent über externalRef. Liefert die Lead-ID (auch bei Wiederholung). */
export async function ingestLead(ctx: Ctx, i: LeadInput): Promise<{ id: string; created: boolean; duplicateOf: string | null }> {
  if (i.externalRef) {
    const ex = await ctx.db.prepare(`SELECT id, duplicate_of FROM leads WHERE external_ref=?`).bind(i.externalRef).first<{ id: string; duplicate_of: string | null }>();
    if (ex) return { id: ex.id, created: false, duplicateOf: ex.duplicate_of };
  }
  // Projektzuordnung: explizit > öffentliche Projektkennung > Anzeige. Sonst bleibt die Quelle unbekannt.
  let pid = i.projectId ?? null;
  if (!pid && i.publicKey) pid = (await ctx.db.prepare(`SELECT id FROM projects WHERE public_key=?`).bind(i.publicKey).first<{ id: string }>())?.id ?? null;
  if (!pid && i.creativeId) pid = (await ctx.db.prepare(`SELECT project_id FROM creatives WHERE id=?`).bind(i.creativeId).first<{ project_id: string }>())?.project_id ?? null;

  const phone = normPhone(i.phone);
  const email = normEmail(i.email);
  let duplicateOf: string | null = null;
  if (phone || email) {
    const since = addDays(ctx.now, -90).toISOString();
    const d = await ctx.db
      .prepare(
        `SELECT id FROM leads WHERE received_at > ? AND duplicate_of IS NULL AND (project_id IS ? OR project_id = ?)
         AND ((? IS NOT NULL AND phone = ?) OR (? IS NOT NULL AND email = ?)) ORDER BY received_at LIMIT 1`,
      )
      .bind(since, pid, pid, phone, phone, email, email)
      .first<{ id: string }>();
    duplicateOf = d?.id ?? null;
  }
  const lid = id('anf');
  const at = i.receivedAt ?? nowIso(ctx);
  await ctx.db
    .prepare(
      `INSERT INTO leads (id, project_id, source, source_detail, creative_id, name, email, phone, concern, object_type, location, reachability, raw, status, duplicate_of, external_ref, received_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'neu', ?,?,?,?)`,
    )
    .bind(lid, pid, i.source, i.sourceDetail ?? null, i.creativeId ?? null, i.name ?? null, email, phone, i.concern ?? null, i.objectType ?? null, i.location ?? null, i.reachability ?? null, i.raw ? JSON.stringify(i.raw) : null, duplicateOf, i.externalRef ?? null, at, at)
    .run();
  await leadEvent(ctx, lid, pid, 'eingegangen', `${SOURCE_LABEL[i.source] ?? i.source}${duplicateOf ? ' · mögliche Dublette' : ''}`);
  await audit(ctx, pid, 'app', 'anfrage_eingegangen', { id: lid, source: i.source, unbekannte_quelle: !pid });

  // Benachrichtigung nur mit Projektname und Link – keine Kontaktdaten, kein Anliegen.
  const pname = pid ? (await ctx.db.prepare(`SELECT name FROM projects WHERE id=?`).bind(pid).first<{ name: string }>())?.name : 'Quelle unbekannt';
  const n = await enqueue(ctx, { projectId: pid, key: `notify:lead:${lid}`, kind: 'notify', payload: { text: `Neue Anfrage – ${pname}`, link: `${ctx.appUrl}/posteingang/${lid}` } });
  await processOutbox(ctx, n.row.id);
  return { id: lid, created: true, duplicateOf };
}

export async function leadEvent(ctx: Ctx, leadId: string, pid: string | null, kind: string, detail?: string) {
  await ctx.db.prepare(`INSERT INTO lead_events (id, lead_id, project_id, kind, detail, at) VALUES (?,?,?,?,?,?)`).bind(id('ev'), leadId, pid, kind, detail ?? null, nowIso(ctx)).run();
}

export async function getLead(ctx: Ctx, leadId: string) {
  return ctx.db.prepare(`SELECT * FROM leads WHERE id=?`).bind(leadId).first<Lead>();
}

export async function listLeads(ctx: Ctx, f: { projectId?: string | null; status?: string[]; limit?: number } = {}) {
  const w: string[] = [];
  const b: unknown[] = [];
  if (f.projectId === null) w.push('project_id IS NULL');
  else if (f.projectId) {
    w.push('project_id=?');
    b.push(f.projectId);
  }
  if (f.status?.length) {
    w.push(`status IN (${f.status.map(() => '?').join(',')})`);
    b.push(...f.status);
  }
  return (await ctx.db.prepare(`SELECT * FROM leads ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY received_at DESC LIMIT ?`).bind(...b, f.limit ?? 200).all<Lead>()).results;
}

export async function assignLead(ctx: Ctx, leadId: string, pid: string) {
  await ctx.db.prepare(`UPDATE leads SET project_id=?, updated_at=? WHERE id=?`).bind(pid, nowIso(ctx), leadId).run();
  await leadEvent(ctx, leadId, pid, 'zugeordnet', 'Projekt manuell zugeordnet');
}

/** Entscheidung des Inhabers. Erst "zur_uebergabe" erlaubt eine Weiterleitung. */
export async function decideLead(ctx: Ctx, leadId: string, decision: 'qualifiziert' | 'rueckfrage' | 'unpassend' | 'zur_uebergabe', note?: string) {
  const l = await getLead(ctx, leadId);
  if (!l) throw new UserError('Anfrage nicht gefunden.');
  if (!l.project_id && decision === 'zur_uebergabe') throw new UserError('Bitte die Anfrage zuerst einem Projekt zuordnen.');
  const qualified = decision === 'unpassend' ? 0 : decision === 'rueckfrage' ? l.qualified : 1;
  await ctx.db.prepare(`UPDATE leads SET status=?, qualified=?, updated_at=? WHERE id=?`).bind(decision, qualified, nowIso(ctx), leadId).run();
  await leadEvent(ctx, leadId, l.project_id, decision, note);
  await audit(ctx, l.project_id, 'inhaber', 'anfrage_entschieden', { id: leadId, decision });
}

/** Nachträgliche Bewertung für die Optimierung (ohne Statuswechsel), z. B. nach Daniels Rückmeldung. */
export async function setQualified(ctx: Ctx, leadId: string, q: boolean, actor = 'inhaber') {
  const l = await getLead(ctx, leadId);
  if (!l) return;
  await ctx.db.prepare(`UPDATE leads SET qualified=?, updated_at=? WHERE id=?`).bind(q ? 1 : 0, nowIso(ctx), leadId).run();
  await leadEvent(ctx, leadId, l.project_id, 'bewertet', q ? 'qualifiziert' : 'unpassend');
  await audit(ctx, l.project_id, actor, 'anfrage_bewertet', { id: leadId, qualified: q });
}

function handoffText(l: Lead, clientContact: string, mode: string, clientPhone: string | null): string {
  if (mode === 'nummer_weitergeben') {
    return [
      `Guten Tag${l.name ? ' ' + l.name : ''},`,
      `vielen Dank für Ihre Anfrage. ${clientContact} freut sich auf Ihren Anruf${clientPhone ? ` unter ${clientPhone}` : ''}.`,
      'Bitte nennen Sie kurz Ihr Anliegen, damit Sie direkt richtig beraten werden.',
    ].join('\n');
  }
  return [
    `Hallo ${clientContact}, Rückrufbitte (von mir geprüft):`,
    l.name ? `Name: ${l.name}` : null,
    l.phone ? `Telefon: ${l.phone}` : null,
    l.email ? `E-Mail: ${l.email}` : null,
    l.concern ? `Anliegen: ${l.concern}` : null,
    l.object_type ? `Objekt: ${l.object_type}` : null,
    l.location ? `Ort: ${l.location}` : null,
    l.reachability ? `Erreichbar: ${l.reachability}` : null,
    'Gibst du mir nach dem Gespräch kurz Bescheid, wie es gelaufen ist?',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Kanal und Adresse aus der bestätigten Angabe "uebergabe.kontakt" lesen, z. B. "WhatsApp: 0162 …". */
export function parseContact(v: string): { channel: 'whatsapp' | 'sms' | 'email'; address: string } {
  const s = v.trim();
  const m = s.match(/^(whatsapp|sms|e-?mail)\s*[:\-]?\s*(.+)$/i);
  if (m) {
    const ch = m[1].toLowerCase().startsWith('w') ? 'whatsapp' : m[1].toLowerCase() === 'sms' ? 'sms' : 'email';
    return { channel: ch, address: m[2].trim() };
  }
  const per = s.match(/^(.+?)\s+per\s+(whatsapp|sms|e-?mail)$/i);
  if (per) {
    const ch = per[2].toLowerCase().startsWith('w') ? 'whatsapp' : per[2].toLowerCase() === 'sms' ? 'sms' : 'email';
    return { channel: ch, address: per[1].trim() };
  }
  return s.includes('@') ? { channel: 'email', address: s } : { channel: 'sms', address: s };
}

export async function prepareHandoff(ctx: Ctx, leadId: string) {
  const l = await getLead(ctx, leadId);
  if (!l || !l.project_id) throw new UserError('Anfrage ohne Projekt kann nicht weitergeleitet werden.');
  if (!['zur_uebergabe', 'nachricht_vorbereitet'].includes(l.status)) throw new UserError('Bitte die Anfrage zuerst prüfen und „Zur Übergabe freigeben“ wählen.');
  const p = (await getProject(ctx, l.project_id))!;
  const facts = await getFacts(ctx, l.project_id);
  if (!factSatisfied(facts, 'uebergabe.kontakt')) throw new UserError(`Für die Weiterleitung fehlt der bestätigte Kontaktweg zu ${p.contactName}. Bitte zuerst im Projekt bestätigen.`);
  const contact = parseContact(String(facts['uebergabe.kontakt'].value));
  const existing = await ctx.db.prepare(`SELECT * FROM handoffs WHERE lead_id=? AND status!='bestaetigt' ORDER BY created_at DESC`).bind(leadId).first<any>();
  if (existing) return existing;
  const mode = p.handoff_mode;
  const recipient = mode === 'nummer_weitergeben' ? l.phone ?? l.email ?? '' : contact.address;
  const recipientChannel = mode === 'nummer_weitergeben' ? (l.phone ? 'sms' : 'email') : contact.channel;
  const hid = id('ueb');
  await ctx.db
    .prepare(`INSERT INTO handoffs (id, lead_id, project_id, mode, recipient, recipient_channel, message, created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .bind(hid, leadId, l.project_id, mode, recipient, recipientChannel, handoffText(l, p.contactName, mode, mode === 'nummer_weitergeben' ? contact.address : null), nowIso(ctx))
    .run();
  await ctx.db.prepare(`UPDATE leads SET status='nachricht_vorbereitet', updated_at=? WHERE id=?`).bind(nowIso(ctx), leadId).run();
  await leadEvent(ctx, leadId, l.project_id, 'nachricht_vorbereitet', `an ${recipient}`);
  return ctx.db.prepare(`SELECT * FROM handoffs WHERE id=?`).bind(hid).first<any>();
}

export async function updateHandoffMessage(ctx: Ctx, hid: string, message: string) {
  await ctx.db.prepare(`UPDATE handoffs SET message=? WHERE id=? AND status!='bestaetigt'`).bind(message.slice(0, 4000), hid).run();
}

/** Teilen-Dialog geöffnet: ausdrücklich KEINE bestätigte Übergabe. */
export async function markShared(ctx: Ctx, hid: string) {
  const h = await ctx.db.prepare(`SELECT * FROM handoffs WHERE id=?`).bind(hid).first<any>();
  if (!h || h.status === 'bestaetigt') return;
  await ctx.db.prepare(`UPDATE handoffs SET status='geteilt_unbestaetigt' WHERE id=?`).bind(hid).run();
  await leadEvent(ctx, h.lead_id, h.project_id, 'teilen_geoeffnet', 'Teilen-Dialog geöffnet – Versand noch nicht bestätigt');
}

export async function confirmHandoff(ctx: Ctx, hid: string) {
  const h = await ctx.db.prepare(`SELECT * FROM handoffs WHERE id=?`).bind(hid).first<any>();
  if (!h) throw new UserError('Übergabe nicht gefunden.');
  if (h.status === 'bestaetigt') return;
  await ctx.db.prepare(`UPDATE handoffs SET status='bestaetigt', confirmed_at=? WHERE id=?`).bind(nowIso(ctx), hid).run();
  await ctx.db.prepare(`UPDATE leads SET status='uebergabe_bestaetigt', updated_at=? WHERE id=?`).bind(nowIso(ctx), h.lead_id).run();
  await leadEvent(ctx, h.lead_id, h.project_id, 'uebergabe_bestaetigt', `an ${h.recipient}`);
  await audit(ctx, h.project_id, 'inhaber', 'uebergabe_bestaetigt', { lead: h.lead_id });
}

/** Ergebnis nach Rückmeldung des Kunden. Auch späte Abschlüsse bleiben an der ursprünglichen Anfrage. */
export async function recordOutcome(ctx: Ctx, leadId: string, o: { status: 'gespraech_gefuehrt' | 'angebot_erstellt' | 'auftrag_gewonnen' | 'bezahlt' | 'verloren'; wonValueCents?: number | null; feeCents?: number | null; note?: string }) {
  const l = await getLead(ctx, leadId);
  if (!l) throw new UserError('Anfrage nicht gefunden.');
  const order = ['uebergabe_bestaetigt', 'gespraech_gefuehrt', 'angebot_erstellt', 'auftrag_gewonnen', 'bezahlt'];
  if (!['uebergabe_bestaetigt', 'gespraech_gefuehrt', 'angebot_erstellt', 'auftrag_gewonnen', 'bezahlt', 'verloren'].includes(l.status) && o.status !== 'verloren')
    throw new UserError('Ergebnis kann erst nach bestätigter Übergabe erfasst werden.');
  const qualified = o.status === 'auftrag_gewonnen' || o.status === 'bezahlt' ? 1 : l.qualified;
  await ctx.db
    .prepare(`UPDATE leads SET status=?, won_value_cents=COALESCE(?, won_value_cents), fee_cents=COALESCE(?, fee_cents), qualified=?, updated_at=? WHERE id=?`)
    .bind(o.status, o.wonValueCents ?? null, o.feeCents ?? null, qualified, nowIso(ctx), leadId)
    .run();
  const daysLater = Math.round((ctx.now.getTime() - new Date(l.received_at).getTime()) / 86400_000);
  await leadEvent(ctx, leadId, l.project_id, o.status, `${o.note ?? ''}${daysLater > 14 ? ` (${daysLater} Tage nach Eingang)` : ''}`.trim());
  await audit(ctx, l.project_id, 'inhaber', 'anfrage_ergebnis', { id: leadId, ...o, order_index: order.indexOf(o.status) });
}

export async function leadEvents(ctx: Ctx, leadId: string) {
  return (await ctx.db.prepare(`SELECT * FROM lead_events WHERE lead_id=? ORDER BY at`).bind(leadId).all<any>()).results;
}

export function leadRaw(l: Lead) {
  return parseJson<Record<string, unknown>>(l.raw, {});
}
