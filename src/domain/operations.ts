/**
 * Betrieb: Content-Kalender, Zeiterfassung/Ausgaben, Monatsbericht und geführter Projektabschluss.
 * Grundsatz: Status sind ehrlich. Ein Beitrag gilt erst als veröffentlicht, wenn der Inhaber das bestätigt
 * (oder eine echte API-Antwort vorliegt). Der Bericht trennt Mediabudget, Kundenumsatz und Agenturumsatz.
 */
import type { Ctx } from '../lib/core';
import { addDays, audit, euro, id, inboxItem, nowIso, parseJson, today, UserError } from '../lib/core';
import { enqueue, processOutbox } from '../lib/outbox';
import { renderPdf, type PdfBlock } from '../lib/pdf';
import { confirmed, getFacts } from './facts';
import { approvedImages, endService, getProject, setAutomationPaused } from './projects';
import { agencyHeader, createInvoiceDraft, type InvoiceItem } from './billing';
import { regionPhrase } from './textgen';

// ---------------- Content-Kalender ----------------

export const PLATFORMS: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', google_business: 'Google-Unternehmensprofil' };
export const POST_STATUS: Record<string, string> = {
  idee: 'Idee',
  entwurf: 'Entwurf',
  freigegeben: 'Freigegeben',
  geplant: 'Geplant (API)',
  manuell_bereit: 'Bereit zum manuellen Posten',
  veroeffentlicht: 'Veröffentlicht (bestätigt)',
};

/**
 * Themenvorschläge nur aus bestätigten Angaben. Ohne bestätigte Leistungsart entstehen nur Ideen,
 * keine fertigen Texte – es werden keine Aussagen erfunden.
 */
function topicsFor(f: Record<string, any>, clientName: string): { topic: string; body: string | null }[] {
  const art = f['kampagne.gutachtenart'] as string | undefined;
  const region = regionPhrase(f['region']);
  const aussagen = f['angebot.aussagen'] as string | undefined;
  if (!art) return [{ topic: 'Vorstellung: Wer steckt hinter ' + clientName + '?', body: null }, { topic: 'Häufige Frage aus der Praxis', body: null }];
  return [
    { topic: `Wann brauche ich ein ${art}?`, body: `Wann brauche ich ein ${art}? Typische Anlässe sind Verkauf, Erbschaft, Scheidung oder steuerliche Fragen. ${clientName} berät Sie ${region}.${aussagen ? ' ' + aussagen + '.' : ''}\n\nFragen? Schreiben Sie uns.` },
    { topic: 'Blick hinter die Kulissen: Ablauf einer Besichtigung', body: `So läuft eine Besichtigung bei ${clientName} ab: Termin vereinbaren, Unterlagen bereitlegen, gemeinsamer Rundgang, danach die Auswertung.\n\nWelche Unterlagen Sie brauchen, sagen wir Ihnen vorab.` },
    { topic: 'Checkliste: Diese Unterlagen helfen beim Termin', body: `Checkliste für Ihren Termin: Grundbuchauszug, Flurkarte, Baupläne, Wohnflächenberechnung, Energieausweis. Fehlt etwas? Kein Problem – ${clientName} hilft weiter.` },
    { topic: `Regionaler Bezug ${region}`, body: null },
  ];
}

/** Legt für die nächsten Wochen Entwürfe an (idempotent je Projekt, Datum und Plattform). */
export async function planContent(ctx: Ctx, pid: string, weeks = 4, platforms = ['instagram', 'facebook']) {
  const p = (await getProject(ctx, pid))!;
  const f = confirmed(await getFacts(ctx, pid));
  const topics = topicsFor(f, p.client.name);
  const images = await approvedImages(ctx, pid, 'social');
  let n = 0;
  for (let w = 0; w < weeks; w++) {
    const t = topics[w % topics.length];
    const day = addDays(ctx.now, 7 * w + ((9 - ctx.now.getUTCDay()) % 7 || 7)).toISOString().slice(0, 10); // jeweils dienstags
    for (const pl of platforms) {
      const pidKey = `post_${pid.slice(-8)}_${day}_${pl}`;
      const r = await ctx.db
        .prepare(`INSERT INTO content_posts (id, project_id, platform, topic, body, asset_id, scheduled_for, status, publish_mode, created_at) VALUES (?,?,?,?,?,?,?,?, 'manuell', ?) ON CONFLICT(id) DO NOTHING`)
        .bind(pidKey, pid, pl, t.topic, t.body ?? '', images.length ? images[w % images.length].id : null, `${day}T09:00:00.000Z`, t.body ? 'entwurf' : 'idee', nowIso(ctx))
        .run();
      n += r.meta.changes ?? 0;
    }
  }
  if (n) await audit(ctx, pid, 'app', 'content_geplant', `${n} Beiträge für ${weeks} Wochen vorbereitet`);
  return n;
}

export async function listPosts(ctx: Ctx, pid: string) {
  return (await ctx.db.prepare(`SELECT * FROM content_posts WHERE project_id=? ORDER BY scheduled_for, platform`).bind(pid).all<any>()).results;
}

export async function getPost(ctx: Ctx, pid: string, postId: string) {
  return ctx.db.prepare(`SELECT * FROM content_posts WHERE id=? AND project_id=?`).bind(postId, pid).first<any>();
}

export async function updatePost(ctx: Ctx, pid: string, postId: string, u: { body: string; topic: string; scheduled_for: string; asset_id: string | null }) {
  const post = await getPost(ctx, pid, postId);
  if (!post) throw new UserError('Beitrag nicht gefunden.');
  if (post.status === 'veroeffentlicht') throw new UserError('Veröffentlichte Beiträge können hier nicht mehr geändert werden.');
  if (u.asset_id) {
    const ok = (await approvedImages(ctx, pid, 'social')).some((a) => a.id === u.asset_id);
    if (!ok) throw new UserError('Dieses Bild ist für Social Media nicht freigegeben.');
  }
  // Änderung nach Freigabe macht die Freigabe ungültig
  const status = u.body.trim() ? (['freigegeben', 'manuell_bereit', 'geplant'].includes(post.status) ? 'entwurf' : post.status === 'idee' ? 'entwurf' : post.status) : 'idee';
  await ctx.db.prepare(`UPDATE content_posts SET body=?, topic=?, scheduled_for=?, asset_id=?, status=? WHERE id=? AND project_id=?`).bind(u.body, u.topic, u.scheduled_for, u.asset_id, status, postId, pid).run();
}

export async function addPost(ctx: Ctx, pid: string, u: { platform: string; topic: string; body: string; scheduled_for: string }) {
  if (!PLATFORMS[u.platform]) throw new UserError('Unbekannte Plattform.');
  const pidKey = id('post');
  await ctx.db
    .prepare(`INSERT INTO content_posts (id, project_id, platform, topic, body, scheduled_for, status, publish_mode, created_at) VALUES (?,?,?,?,?,?,?, 'manuell', ?)`)
    .bind(pidKey, pid, u.platform, u.topic, u.body, u.scheduled_for, u.body.trim() ? 'entwurf' : 'idee', nowIso(ctx))
    .run();
  return pidKey;
}

/**
 * Freigabe: Ohne API-Verbindung wird der Beitrag als fertiges Paket zum manuellen Posten bereitgestellt.
 * Es gibt derzeit keine Social-API-Anbindung, daher immer "manuell_bereit".
 */
export async function approvePost(ctx: Ctx, pid: string, postId: string) {
  const post = await getPost(ctx, pid, postId);
  if (!post) throw new UserError('Beitrag nicht gefunden.');
  if (!post.body.trim()) throw new UserError('Bitte zuerst einen Text schreiben. Ideen können nicht freigegeben werden.');
  await ctx.db.prepare(`UPDATE content_posts SET status='manuell_bereit' WHERE id=? AND project_id=?`).bind(postId, pid).run();
  await audit(ctx, pid, 'inhaber', 'beitrag_freigegeben', { id: postId, modus: 'manuell' });
}

export async function markPostPublished(ctx: Ctx, pid: string, postId: string, ref: string) {
  const post = await getPost(ctx, pid, postId);
  if (!post || post.status !== 'manuell_bereit') throw new UserError('Nur freigegebene, bereitgestellte Beiträge können als veröffentlicht markiert werden.');
  await ctx.db.prepare(`UPDATE content_posts SET status='veroeffentlicht', published_ref=? WHERE id=? AND project_id=?`).bind(ref || 'manuell bestätigt', postId, pid).run();
  await audit(ctx, pid, 'inhaber', 'beitrag_veroeffentlicht', { id: postId, ref });
}

export async function deletePost(ctx: Ctx, pid: string, postId: string) {
  await ctx.db.prepare(`DELETE FROM content_posts WHERE id=? AND project_id=? AND status!='veroeffentlicht'`).bind(postId, pid).run();
}

// ---------------- Zeit und Ausgaben ----------------

export async function addTime(ctx: Ctx, pid: string, minutes: number, description: string, date = today(ctx)) {
  if (!(minutes > 0)) throw new UserError('Bitte Minuten angeben.');
  await ctx.db.prepare(`INSERT INTO time_entries (id, project_id, minutes, description, date) VALUES (?,?,?,?,?)`).bind(id('zeit'), pid, Math.round(minutes), description || 'Arbeitszeit', date).run();
}

export async function addExpense(ctx: Ctx, pid: string, e: { category: string; description: string; amountCents: number; date?: string; sourceKey?: string }) {
  await ctx.db
    .prepare(`INSERT INTO expenses (id, project_id, category, description, amount_cents, date, source_key) VALUES (?,?,?,?,?,?,?) ON CONFLICT(source_key) DO NOTHING`)
    .bind(id('aus'), pid, e.category, e.description, e.amountCents, e.date ?? today(ctx), e.sourceKey ?? null)
    .run();
}

// ---------------- Monatsbericht ----------------

export interface Report {
  period: { from: string; to: string; label: string };
  media: { spendCents: number; byChannel: { channel: string; spend: number }[]; forms: number; impressions: number; clicks: number };
  leads: { total: number; qualified: number; unqualified: number; open: number; handedOver: number; won: number; duplicates: number; unknown: number };
  cpqlCents: number | null;
  creatives: { label: string; spend: number; forms: number; qualified: number }[];
  clientRevenueCents: number; // Umsatz des Kunden aus vermittelten Aufträgen
  agencyRevenueCents: number; // Agenturumsatz (Rechnungen netto im Zeitraum)
  agencyFeesFromLeadsCents: number; // Vermittlungshonorare aus gewonnenen Aufträgen
  expensesCents: number;
  minutes: number;
  marginCents: number;
  posts: { published: number; ready: number; planned: number };
  agentUsage: { type: string; quantity: number; costCents: number; missing: number }[];
  decisions: { at: string; decision: string; reason: string }[];
}

export function monthRange(period: string) {
  const [y, m] = period.split('-').map(Number);
  const from = `${period}-01`;
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const label = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
  return { from, to, label };
}

export async function buildReport(ctx: Ctx, pid: string, range: { from: string; to: string; label: string }): Promise<Report> {
  const q = <T>(sql: string, ...b: unknown[]) => ctx.db.prepare(sql).bind(...b).first<T>();
  const all = async <T>(sql: string, ...b: unknown[]) => (await ctx.db.prepare(sql).bind(...b).all<T>()).results;
  const end = range.to + 'T23:59:59.999Z';
  const media = await q<any>(`SELECT COALESCE(SUM(spend_cents),0) spend, COALESCE(SUM(form_leads),0) forms, COALESCE(SUM(impressions),0) imp, COALESCE(SUM(clicks),0) clicks FROM ad_stats WHERE project_id=? AND date BETWEEN ? AND ?`, pid, range.from, range.to);
  const byChannel = await all<any>(`SELECT c.channel, COALESCE(SUM(s.spend_cents),0) spend FROM ad_stats s JOIN creatives cr ON cr.id=s.creative_id JOIN campaigns c ON c.id=cr.campaign_id WHERE s.project_id=? AND s.date BETWEEN ? AND ? GROUP BY c.channel`, pid, range.from, range.to);
  const leads = await q<any>(
    `SELECT COUNT(*) total, SUM(qualified=1) q, SUM(qualified=0) uq, SUM(qualified IS NULL) open, SUM(duplicate_of IS NOT NULL) dup,
       SUM(status IN ('uebergabe_bestaetigt','gespraech_gefuehrt','angebot_erstellt','auftrag_gewonnen','bezahlt','verloren')) handed
     FROM leads WHERE project_id=? AND received_at BETWEEN ? AND ?`,
    pid, range.from, end,
  );
  // Abschlüsse zählen in dem Monat, in dem sie erfasst wurden – zugeordnet bleibt die ursprüngliche Anfrage
  const won = await q<any>(`SELECT COUNT(*) n, COALESCE(SUM(l.won_value_cents),0) v, COALESCE(SUM(l.fee_cents),0) fee FROM leads l WHERE l.project_id=? AND l.won_value_cents IS NOT NULL AND EXISTS (SELECT 1 FROM lead_events e WHERE e.lead_id=l.id AND e.kind='auftrag_gewonnen' AND e.at BETWEEN ? AND ?)`, pid, range.from, end);
  const creatives = await all<any>(
    `SELECT cr.label, COALESCE((SELECT SUM(spend_cents) FROM ad_stats s WHERE s.creative_id=cr.id AND s.date BETWEEN ? AND ?),0) spend,
       COALESCE((SELECT SUM(form_leads) FROM ad_stats s WHERE s.creative_id=cr.id AND s.date BETWEEN ? AND ?),0) forms,
       (SELECT COUNT(*) FROM leads l WHERE l.creative_id=cr.id AND l.qualified=1 AND l.received_at BETWEEN ? AND ?) qualified
     FROM creatives cr WHERE cr.project_id=? ORDER BY cr.label`,
    range.from, range.to, range.from, range.to, range.from, end, pid,
  );
  const inv = await q<any>(`SELECT COALESCE(SUM(net_cents),0) net FROM invoices WHERE project_id=? AND status IN ('ausgestellt','teilbezahlt','bezahlt','korrigiert') AND issued_at BETWEEN ? AND ?`, pid, range.from, end);
  const exp = await q<any>(`SELECT COALESCE(SUM(amount_cents),0) s FROM expenses WHERE project_id=? AND date BETWEEN ? AND ?`, pid, range.from, range.to);
  const usageCost = await q<any>(`SELECT COALESCE(SUM(provider_cost_cents),0) s FROM usage_records WHERE project_id=? AND created_at BETWEEN ? AND ?`, pid, range.from, end);
  const mins = await q<any>(`SELECT COALESCE(SUM(minutes),0) m FROM time_entries WHERE project_id=? AND date BETWEEN ? AND ?`, pid, range.from, range.to);
  const posts = await q<any>(`SELECT SUM(status='veroeffentlicht') pub, SUM(status='manuell_bereit') ready, SUM(status IN ('idee','entwurf','freigegeben','geplant')) planned FROM content_posts WHERE project_id=? AND scheduled_for BETWEEN ? AND ?`, pid, range.from, end);
  const agentUsage = await all<any>(`SELECT a.type, COALESCE(SUM(u.quantity),0) quantity, COALESCE(SUM(u.provider_cost_cents),0) cost, SUM(u.provider_cost_cents IS NULL) missing FROM usage_records u JOIN agents a ON a.id=u.agent_id WHERE u.project_id=? AND u.created_at BETWEEN ? AND ? GROUP BY a.type`, pid, range.from, end);
  const decisions = await all<any>(`SELECT created_at at, decision, reason FROM optimization_log WHERE project_id=? AND created_at BETWEEN ? AND ? ORDER BY created_at`, pid, range.from, end);
  const qualified = leads?.q ?? 0;
  const expensesCents = (exp?.s ?? 0) + (usageCost?.s ?? 0);
  const agencyRevenueCents = inv?.net ?? 0;
  return {
    period: range,
    media: { spendCents: media?.spend ?? 0, byChannel: byChannel.map((b) => ({ channel: b.channel, spend: b.spend })), forms: media?.forms ?? 0, impressions: media?.imp ?? 0, clicks: media?.clicks ?? 0 },
    leads: { total: leads?.total ?? 0, qualified, unqualified: leads?.uq ?? 0, open: leads?.open ?? 0, handedOver: leads?.handed ?? 0, won: won?.n ?? 0, duplicates: leads?.dup ?? 0, unknown: 0 },
    cpqlCents: qualified ? Math.round((media?.spend ?? 0) / qualified) : null,
    creatives: creatives.map((c) => ({ label: c.label, spend: c.spend, forms: c.forms, qualified: c.qualified })),
    clientRevenueCents: won?.v ?? 0,
    agencyRevenueCents,
    agencyFeesFromLeadsCents: won?.fee ?? 0,
    expensesCents,
    minutes: mins?.m ?? 0,
    marginCents: agencyRevenueCents - expensesCents,
    posts: { published: posts?.pub ?? 0, ready: posts?.ready ?? 0, planned: posts?.planned ?? 0 },
    agentUsage: agentUsage.map((a) => ({ type: a.type, quantity: a.quantity, costCents: a.cost, missing: a.missing ?? 0 })),
    decisions: decisions.map((d) => ({ at: d.at, decision: d.decision, reason: d.reason })),
  };
}

/** Kundenbericht als PDF (ohne interne Zahlen wie Marge, Arbeitszeit, Anbieterkosten). */
export async function reportPdf(ctx: Ctx, pid: string, r: Report, title = 'Monatsbericht') {
  const p = (await getProject(ctx, pid))!;
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '–');
  const blocks: PdfBlock[] = [
    { type: 'h1', text: `${title} ${r.period.label}` },
    { type: 'small', text: `${p.client.name} · ${p.name} · Zeitraum ${r.period.from} bis ${r.period.to}` },
    { type: 'h2', text: 'Ergebnis in Zahlen' },
    {
      type: 'table',
      rows: [
        ['Kennzahl', 'Wert'],
        ['Werbeausgaben (zahlt der Kunde direkt an die Plattform)', euro(r.media.spendCents)],
        ['Formulare', String(r.media.forms)],
        ['Qualifizierte Anfragen', `${r.leads.qualified} von ${r.leads.total} (${pct(r.leads.qualified, r.leads.total)})`],
        ['Kosten je qualifizierter Anfrage', r.cpqlCents != null ? euro(r.cpqlCents) : 'noch nicht berechenbar'],
        ['An Sie weitergeleitet', String(r.leads.handedOver)],
        ['Gemeldete Aufträge', `${r.leads.won} · ${euro(r.clientRevenueCents)}`],
        ['Veröffentlichte Beiträge', String(r.posts.published)],
      ],
      widths: [323, 160],
    },
  ];
  if (r.creatives.length)
    blocks.push(
      { type: 'h2', text: 'Bildtest' },
      { type: 'table', rows: [['Motiv', 'Ausgaben', 'Formulare', 'Qualifiziert']].concat(r.creatives.map((c) => [c.label, euro(c.spend), String(c.forms), String(c.qualified)])), widths: [183, 100, 100, 100] },
    );
  if (r.decisions.length) blocks.push({ type: 'h2', text: 'Entscheidungen' }, ...r.decisions.slice(-5).map((d) => ({ type: 'p' as const, text: `${d.at.slice(0, 10)}: ${d.reason}` })));
  blocks.push({ type: 'small', text: 'Hinweis: Zahlen mit kleiner Fallzahl sind nur eingeschränkt aussagekräftig. Fallzahlen stehen deshalb immer neben den Quoten.' });
  const h = await agencyHeader(ctx);
  return renderPdf(`${title} ${p.client.name}`, h, blocks, `${h.brand} · ${title}${ctx.demo ? ' · DEMOMODUS' : ''}`);
}

// ---------------- Projektabschluss ----------------

export const CLOSEOUT_ITEMS: { key: string; label: string; hint: string }[] = [
  { key: 'werbung_gestoppt', label: 'Werbung gestoppt', hint: 'Alle laufenden Kampagnen werden pausiert. Es gibt keine automatische Verlängerung.' },
  { key: 'agenten_aus', label: 'KI-Agenten abgeschaltet', hint: 'Agenten antworten nicht mehr; offene Gespräche gehen an den Inhaber.' },
  { key: 'rufumleitung', label: 'Rufumleitung entfernt', hint: 'Manuell: beim Kunden die Weiterleitung auf die Agentennummer deaktivieren lassen und bestätigen.' },
  { key: 'wiederkehrend_beendet', label: 'Wiederkehrende Leistungen beendet', hint: 'Ab jetzt entstehen keine neuen Monatsrechnungen.' },
  { key: 'schlussrechnung', label: 'Schlussrechnung erstellt', hint: 'Noch nicht berechnete Nutzung als Entwurf; offene Rechnungen prüfen.' },
  { key: 'abschlussbericht', label: 'Abschlussbericht erstellt', hint: 'Bericht über die gesamte Laufzeit für den Kunden.' },
  { key: 'export', label: 'Unterlagen exportiert', hint: 'JSON-Export des Projekts sichern.' },
];

export async function closeoutState(ctx: Ctx, pid: string) {
  const rows = (await ctx.db.prepare(`SELECT * FROM closeout WHERE project_id=?`).bind(pid).all<any>()).results;
  const done = new Map(rows.map((r) => [r.item, r]));
  const activeCampaigns = (await ctx.db.prepare(`SELECT COUNT(*) n FROM campaigns WHERE project_id=? AND status IN ('aktiv','freigegeben')`).bind(pid).first<any>()).n as number;
  const activeAgents = (await ctx.db.prepare(`SELECT COUNT(*) n FROM agents WHERE project_id=? AND status IN ('aktiv','test','einrichtung','pausiert')`).bind(pid).first<any>()).n as number;
  const recurring = (await ctx.db.prepare(`SELECT COUNT(*) n FROM project_services WHERE project_id=? AND status IN ('gebucht','aktiv','test')`).bind(pid).first<any>()).n as number;
  const openInvoices = (await ctx.db.prepare(`SELECT COUNT(*) n FROM invoices WHERE project_id=? AND status IN ('entwurf','ausgestellt','teilbezahlt')`).bind(pid).first<any>()).n as number;
  const unbilled = (await ctx.db.prepare(`SELECT COUNT(*) n FROM usage_records WHERE project_id=? AND billed_invoice_id IS NULL`).bind(pid).first<any>()).n as number;
  const auto: Record<string, boolean> = { werbung_gestoppt: activeCampaigns === 0, agenten_aus: activeAgents === 0, wiederkehrend_beendet: recurring === 0 };
  const items = CLOSEOUT_ITEMS.map((i) => ({ ...i, done: auto[i.key] ?? false ? true : done.get(i.key)?.status === 'erledigt', at: done.get(i.key)?.done_at ?? null }));
  return { items, activeCampaigns, activeAgents, recurring, openInvoices, unbilled, allDone: items.every((i) => i.done) };
}

async function markItem(ctx: Ctx, pid: string, item: string) {
  await ctx.db.prepare(`INSERT INTO closeout (project_id, item, status, done_at) VALUES (?,?,'erledigt',?) ON CONFLICT(project_id, item) DO UPDATE SET status='erledigt', done_at=excluded.done_at`).bind(pid, item, nowIso(ctx)).run();
}

export async function closeoutAction(ctx: Ctx, pid: string, item: string) {
  switch (item) {
    case 'werbung_gestoppt': {
      const cs = (await ctx.db.prepare(`SELECT * FROM campaigns WHERE project_id=? AND status IN ('aktiv','freigegeben','entwurf')`).bind(pid).all<any>()).results;
      for (const c of cs) {
        if (c.status !== 'entwurf') {
          const job = await enqueue(ctx, { projectId: pid, key: `ads_stop:${c.id}`, kind: 'ads_stop', payload: { action: 'pause', externalCampaignId: c.external_id } });
          await processOutbox(ctx, job.row.id);
        }
        await ctx.db.prepare(`UPDATE campaigns SET status='beendet', enabled=0 WHERE id=?`).bind(c.id).run();
      }
      break;
    }
    case 'agenten_aus': {
      const ags = (await ctx.db.prepare(`SELECT * FROM agents WHERE project_id=? AND status!='beendet'`).bind(pid).all<any>()).results;
      for (const a of ags) {
        const job = await enqueue(ctx, { projectId: pid, key: `agent_stop:${a.id}`, kind: 'agent_stop', payload: { agentId: a.id, type: a.type } });
        await processOutbox(ctx, job.row.id);
        await ctx.db.prepare(`UPDATE agents SET status='beendet' WHERE id=?`).bind(a.id).run();
        await ctx.db.prepare(`UPDATE agent_threads SET human_takeover=1 WHERE agent_id=? AND status='offen'`).bind(a.id).run();
      }
      break;
    }
    case 'wiederkehrend_beendet': {
      const svcs = (await ctx.db.prepare(`SELECT service_code FROM project_services WHERE project_id=? AND status IN ('gebucht','aktiv','test')`).bind(pid).all<any>()).results;
      for (const s of svcs) await endService(ctx, pid, s.service_code);
      break;
    }
    case 'schlussrechnung': {
      const iid = await finalInvoice(ctx, pid);
      await markItem(ctx, pid, item);
      await audit(ctx, pid, 'inhaber', 'abschluss_schritt', item);
      return iid;
    }
    case 'rufumleitung':
    case 'abschlussbericht':
    case 'export':
      await markItem(ctx, pid, item);
      break;
    default:
      throw new UserError('Unbekannter Abschlussschritt.');
  }
  await audit(ctx, pid, 'inhaber', 'abschluss_schritt', item);
  return null;
}

/** Schlussrechnung: nur noch nicht berechnete, geprüfte Nutzung. Ohne Positionen kein Entwurf. */
async function finalInvoice(ctx: Ctx, pid: string): Promise<string | null> {
  const rows = (await ctx.db
    .prepare(`SELECT u.*, a.type FROM usage_records u JOIN agents a ON a.id=u.agent_id WHERE u.project_id=? AND u.billed_invoice_id IS NULL`)
    .bind(pid)
    .all<any>()).results;
  const missing = rows.filter((r) => r.provider_cost_cents == null);
  if (missing.length)
    await inboxItem(ctx, { projectId: pid, kind: 'pruefung', title: 'Schlussrechnung: Messwerte fehlen', body: `${missing.length} Nutzungsdatensätze ohne Anbieterkosten werden nicht berechnet, bis sie geprüft sind.`, link: `/p/${pid}/agenten`, dedupeKey: `schluss_mess:${pid}` });
  const ok = rows.filter((r) => r.provider_cost_cents != null);
  if (!ok.length) return null;
  const byType = new Map<string, number>();
  for (const r of ok) byType.set(r.type, (byType.get(r.type) ?? 0) + r.quantity);
  const items: InvoiceItem[] = [];
  for (const [type, qty] of byType) {
    const s = await ctx.db.prepare(`SELECT ps.*, s.name FROM project_services ps JOIN services s ON s.code=ps.service_code WHERE ps.project_id=? AND ps.service_code=?`).bind(pid, `agent_${type}`).first<any>();
    if (!s || !s.overage_cents) continue;
    const over = Math.max(0, Math.ceil(qty - (s.included_units ?? 0)));
    if (over) items.push({ text: `${s.name} – Nutzung bis Projektende (${Math.round(qty)} ${s.unit}, ${s.included_units ?? 0} enthalten)`, qty: over, unit_cents: s.overage_cents, source_key: `schluss:${type}` });
  }
  if (!items.length) return null;
  const iid = await createInvoiceDraft(ctx, pid, { kind: 'schluss', items, idemKey: `schluss:${pid}` });
  for (const r of ok) await ctx.db.prepare(`UPDATE usage_records SET billed_invoice_id=? WHERE id=? AND billed_invoice_id IS NULL`).bind(iid, r.id).run();
  return iid;
}

/** Archivieren erst, wenn alle Schritte erledigt sind. */
export async function archiveProject(ctx: Ctx, pid: string) {
  const st = await closeoutState(ctx, pid);
  if (!st.allDone) throw new UserError(`Noch offen: ${st.items.filter((i) => !i.done).map((i) => i.label).join(', ')}.`);
  await setAutomationPaused(ctx, pid, true);
  await ctx.db.prepare(`UPDATE projects SET phase='archiviert', end_date=COALESCE(end_date, ?), updated_at=? WHERE id=?`).bind(today(ctx), nowIso(ctx), pid).run();
  await ctx.db.prepare(`UPDATE upload_links SET revoked=1 WHERE project_id=?`).bind(pid).run();
  await ctx.db.prepare(`UPDATE client_requests SET status='abgebrochen' WHERE project_id=? AND status='offen'`).bind(pid).run();
  await audit(ctx, pid, 'inhaber', 'projekt_archiviert', st.openInvoices ? `${st.openInvoices} Rechnungen noch offen (Zahlungen werden weiter erfasst)` : undefined);
}

/** Gesamter Projektzeitraum für den Abschlussbericht. */
export async function projectRange(ctx: Ctx, pid: string) {
  const p = (await getProject(ctx, pid))!;
  const first = await ctx.db.prepare(`SELECT MIN(d) d FROM (SELECT MIN(date) d FROM ad_stats WHERE project_id=? UNION SELECT MIN(substr(received_at,1,10)) FROM leads WHERE project_id=?)`).bind(pid, pid).first<any>();
  const from = (p.start_date ?? first?.d ?? p.created_at.slice(0, 10)) as string;
  return { from, to: today(ctx), label: 'gesamte Laufzeit' };
}

export function parseReportPeriod(period: string | undefined, ctx: Ctx) {
  const pr = period && /^\d{4}-\d{2}$/.test(period) ? period : new Date(ctx.now).toISOString().slice(0, 7);
  return { key: pr, ...monthRange(pr) };
}

export { parseJson };
