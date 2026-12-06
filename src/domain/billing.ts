/**
 * Angebote, Annahme, Rechnungen, Zahlungen, Korrekturen, Abrechnungsläufe.
 *
 * - Preise kommen nur aus dem Katalog des Inhabers oder aus seiner Eingabe – nie erfunden.
 * - Steuer folgt dem bestätigten Steuerstatus; ohne Bestätigung entsteht keine Rechnung.
 * - Rechnungen und Abrechnungsläufe sind idempotent (idempotency_key bzw. job_runs).
 * - Mediabudget, das der Kunde direkt an die Plattform zahlt, ist nie Teil der Agenturrechnung.
 */
import type { Ctx } from '../lib/core';
import { addDays, audit, euro, getSetting, id, inboxItem, monthKey, nowIso, parseJson, today, UserError } from '../lib/core';
import { enqueue, processOutbox } from '../lib/outbox';
import { renderPdf } from '../lib/pdf';
import { serviceByCode } from './catalog';
import { confirmed, factText, getFacts } from './facts';
import { bookService, getProject, storeAsset } from './projects';

// ---------- Steuer ----------

export interface TaxInfo {
  rateBp: number;
  note: string | null;
}

export async function taxInfo(ctx: Ctx, pid: string): Promise<TaxInfo | null> {
  const f = confirmed(await getFacts(ctx, pid));
  const s = f['agentur.steuerstatus'];
  if (!s) return null;
  if (String(s).startsWith('Kleinunternehmer')) return { rateBp: 0, note: 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.' };
  return { rateBp: 1900, note: null };
}

export function totals(items: { qty: number; unit_cents: number }[], rateBp: number) {
  const net = items.reduce((s, i) => s + Math.round(i.qty * i.unit_cents), 0);
  const tax = Math.round((net * rateBp) / 10000);
  return { net, tax, gross: net + tax };
}

// ---------- Vorlagen ----------

export const DEFAULT_TEMPLATES: Record<string, string> = {
  'vorlage.angebot':
    'Angebot {{nummer}}\n\nSehr geehrte/r {{ansprechpartner}},\n\nvielen Dank für das Gespräch. Wie besprochen biete ich Ihnen folgende Leistungen an:\n\n{{leistungen}}\n\n{{einleitung}}\n\nDas Angebot ist gültig bis {{gueltig_bis}}. Mediabudgets für Werbeplattformen sind nicht enthalten und werden direkt von Ihnen an die Plattform gezahlt.\n\n[STANDARDVORLAGE – bitte unter Einstellungen › Vorlagen durch Ihre eigene Vorlage ersetzen]',
  'vorlage.auftragsbestaetigung':
    'Auftragsbestätigung\n\nVielen Dank für Ihren Auftrag vom {{annahme_datum}} ({{annahme_weg}}). Wir bestätigen folgende Leistungen:\n\n{{leistungen}}\n\nLaufzeit: {{laufzeit}}\n\n[STANDARDVORLAGE – bitte unter Einstellungen › Vorlagen durch Ihre eigene Vorlage ersetzen]',
};

export async function getTemplate(ctx: Ctx, key: string) {
  return (await getSetting(ctx, key)) ?? DEFAULT_TEMPLATES[key];
}

function fill(t: string, v: Record<string, string>) {
  return t.replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] ?? '');
}

export async function agencyHeader(ctx: Ctx) {
  return {
    brand: (await getSetting(ctx, 'agentur.name')) ?? 'S&S Leadcraft',
    sub: (await getSetting(ctx, 'agentur.adresse')) ?? '[Anschrift der Agentur unter Einstellungen hinterlegen]',
  };
}

// ---------- Angebote ----------

export interface OfferItem {
  service_code: string;
  name: string;
  description: string;
  setup_cents: number;
  monthly_cents: number;
  months: number;
}

export async function createOffer(ctx: Ctx, pid: string, o: { title: string; intro: string; items: OfferItem[]; termMonths: number; validDays?: number }) {
  if (!o.items.length) throw new UserError('Bitte mindestens eine Leistung auswählen.');
  const unpriced = o.items.filter((i) => !i.setup_cents && !i.monthly_cents);
  if (unpriced.length) throw new UserError(`Für ${unpriced.map((i) => i.name).join(', ')} fehlt ein Preis. Die App setzt keine Preise ein – bitte eintragen.`);
  const v = await ctx.db.prepare(`SELECT COALESCE(MAX(version),0)+1 AS v FROM offers WHERE project_id=?`).bind(pid).first<{ v: number }>();
  const oid = id('ang');
  await ctx.db
    .prepare(`INSERT INTO offers (id, project_id, version, status, title, intro, items, term_months, valid_until, created_at) VALUES (?,?,?,'entwurf',?,?,?,?,?,?)`)
    .bind(oid, pid, v!.v, o.title, o.intro, JSON.stringify(o.items), o.termMonths, addDays(ctx.now, o.validDays ?? 21).toISOString().slice(0, 10), nowIso(ctx))
    .run();
  await ctx.db.prepare(`UPDATE offers SET status='ersetzt' WHERE project_id=? AND id!=? AND status IN ('entwurf')`).bind(pid, oid).run();
  await audit(ctx, pid, 'inhaber', 'angebot_erstellt', { id: oid, version: v!.v });
  return oid;
}

export async function getOffer(ctx: Ctx, pid: string, oid: string) {
  return ctx.db.prepare(`SELECT * FROM offers WHERE id=? AND project_id=?`).bind(oid, pid).first<any>();
}

export async function listOffers(ctx: Ctx, pid: string) {
  return (await ctx.db.prepare(`SELECT * FROM offers WHERE project_id=? ORDER BY version DESC`).bind(pid).all<any>()).results;
}

export function offerSums(items: OfferItem[], months: number) {
  const setup = items.reduce((s, i) => s + i.setup_cents, 0);
  const monthly = items.reduce((s, i) => s + i.monthly_cents, 0);
  return { setup, monthly, total: setup + monthly * months };
}

export async function offerPdf(ctx: Ctx, pid: string, oid: string): Promise<Uint8Array> {
  const p = (await getProject(ctx, pid))!;
  const o = await getOffer(ctx, pid, oid);
  if (!o) throw new UserError('Angebot nicht gefunden.');
  const items: OfferItem[] = parseJson(o.items, []);
  const sums = offerSums(items, o.term_months);
  const tax = await taxInfo(ctx, pid);
  const tpl = await getTemplate(ctx, 'vorlage.angebot');
  const text = fill(tpl, {
    nummer: `${p.client.name.slice(0, 12)}-${o.version}`,
    ansprechpartner: p.client.contact_name ?? p.client.name,
    leistungen: items.map((i) => `- ${i.name}`).join('\n'),
    einleitung: o.intro,
    gueltig_bis: o.valid_until,
  });
  const rows = [['Leistung', 'Einmalig', 'Monatlich']].concat(items.map((i) => [`${i.name}\n${i.description}`, euro(i.setup_cents), euro(i.monthly_cents)]));
  rows.push(['Summe netto', euro(sums.setup), euro(sums.monthly)]);
  const blocks = [
    { type: 'h1' as const, text: o.title },
    { type: 'small' as const, text: `Version ${o.version} · erstellt ${o.created_at.slice(0, 10)} · ${p.client.name}` },
    ...text.split('\n\n').map((t) => ({ type: 'p' as const, text: t })),
    { type: 'table' as const, rows, widths: [283, 100, 100] },
    { type: 'p' as const, text: `Laufzeit: ${o.term_months} Monate. Gesamtwert über die Laufzeit: ${euro(sums.total)} netto.` },
    { type: 'small' as const, text: tax ? (tax.note ?? `Alle Preise zzgl. ${tax.rateBp / 100} % USt.`) : 'Hinweis: Steuerstatus noch nicht bestätigt – Umsatzsteuerangabe folgt.' },
  ];
  const h = await agencyHeader(ctx);
  return renderPdf(o.title, h, blocks, `${h.brand} · Angebot · ${ctx.demo ? 'DEMOMODUS – nicht versendet' : ''}`);
}

export async function markOfferSent(ctx: Ctx, pid: string, oid: string, channel: string) {
  await ctx.db.prepare(`UPDATE offers SET status='versendet' WHERE id=? AND project_id=? AND status='entwurf'`).bind(oid, pid).run();
  await audit(ctx, pid, 'inhaber', 'angebot_versendet', { id: oid, channel });
}

/**
 * Annahme erfassen: Aus der angenommenen Version entstehen Projekt (aktiv), gebuchte Leistungen,
 * Auftragsbestätigung (PDF aus Vorlage), Unterlagenanforderungen und Abrechnungsplan.
 */
export async function acceptOffer(ctx: Ctx, pid: string, oid: string, a: { at: string; via: string; note?: string }) {
  const o = await getOffer(ctx, pid, oid);
  if (!o) throw new UserError('Angebot nicht gefunden.');
  if (o.status === 'angenommen') return;
  const items: OfferItem[] = parseJson(o.items, []);
  await ctx.db.prepare(`UPDATE offers SET status='angenommen', accepted_at=?, accepted_via=?, accepted_note=? WHERE id=?`).bind(a.at, a.via, a.note ?? null, oid).run();
  await ctx.db.prepare(`UPDATE offers SET status='ersetzt' WHERE project_id=? AND id!=? AND status IN ('entwurf','versendet')`).bind(pid, oid).run();
  const p = (await getProject(ctx, pid))!;
  const start = today(ctx);
  const end = addDays(ctx.now, o.term_months * 30.4).toISOString().slice(0, 10);
  await ctx.db.prepare(`UPDATE projects SET phase='aktiv', start_date=COALESCE(start_date, ?), end_date=COALESCE(end_date, ?), updated_at=? WHERE id=?`).bind(start, end, nowIso(ctx), pid).run();
  await ctx.db.prepare(`UPDATE clients SET kind='kunde', updated_at=? WHERE id=?`).bind(nowIso(ctx), p.client_id).run();
  for (const i of items) await bookService(ctx, pid, i.service_code, 'gebucht', { setup_cents: i.setup_cents, monthly_cents: i.monthly_cents });

  // Auftragsbestätigung aus Vorlage
  const tpl = await getTemplate(ctx, 'vorlage.auftragsbestaetigung');
  const text = fill(tpl, {
    annahme_datum: a.at.slice(0, 10),
    annahme_weg: a.via,
    leistungen: items.map((i) => `- ${i.name}: einmalig ${euro(i.setup_cents)}, monatlich ${euro(i.monthly_cents)}`).join('\n'),
    laufzeit: `${o.term_months} Monate ab ${start}`,
  });
  const h = await agencyHeader(ctx);
  const pdf = await renderPdf('Auftragsbestätigung', h, [{ type: 'h1', text: `Auftragsbestätigung – ${p.client.name}` }, ...text.split('\n\n').map((t) => ({ type: 'p' as const, text: t }))], `${h.brand} · Auftragsbestätigung`);
  await storeAsset(ctx, pid, { name: `Auftragsbestaetigung-v${o.version}.pdf`, type: 'application/pdf', data: pdf.buffer as ArrayBuffer }, { kind: 'vertrag', title: `Auftragsbestätigung zu Angebot v${o.version}`, uploadedBy: 'agent', status: 'freigegeben' });

  // Abrechnungsplan: Einrichtung als Entwurf, Monatsgebühren über den Monatslauf
  const setupItems = items.filter((i) => i.setup_cents > 0).map((i) => ({ text: `Einrichtung ${i.name}`, qty: 1, unit_cents: i.setup_cents, source_key: `setup:${i.service_code}` }));
  if (setupItems.length) await createInvoiceDraft(ctx, pid, { kind: 'einmalig', items: setupItems, idemKey: `setup:${oid}` }).catch(async (e) => {
    if (e instanceof UserError) await inboxItem(ctx, { projectId: pid, kind: 'pruefung', title: 'Einrichtungsrechnung wartet', body: e.message, link: `/p/${pid}`, dedupeKey: `setup-wait:${oid}` });
    else throw e;
  });
  await audit(ctx, pid, 'inhaber', 'angebot_angenommen', { id: oid, via: a.via, at: a.at });
}

// ---------- Rechnungen ----------

export interface InvoiceItem {
  text: string;
  qty: number;
  unit_cents: number;
  source_key?: string;
}

export async function createInvoiceDraft(ctx: Ctx, pid: string, i: { kind: string; items: InvoiceItem[]; idemKey: string; periodStart?: string; periodEnd?: string }) {
  const existing = await ctx.db.prepare(`SELECT id FROM invoices WHERE idempotency_key=?`).bind(i.idemKey).first<{ id: string }>();
  if (existing) return existing.id;
  const tax = await taxInfo(ctx, pid);
  if (!tax) throw new UserError('Dein Steuerstatus ist noch nicht bestätigt. Ohne ihn erstellt die App keine Rechnung.');
  const f = confirmed(await getFacts(ctx, pid));
  const payDays = parseInt(String(f['konditionen.zahlungsziel'] ?? '14'), 10) || 14;
  const t = totals(i.items, tax.rateBp);
  const iid = id('rch');
  await ctx.db
    .prepare(
      `INSERT INTO invoices (id, project_id, kind, status, period_start, period_end, items, net_cents, tax_rate_bp, tax_cents, gross_cents, tax_note, due_date, idempotency_key, created_at)
       VALUES (?,?,?, 'entwurf', ?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(idempotency_key) DO NOTHING`,
    )
    .bind(iid, pid, i.kind, i.periodStart ?? null, i.periodEnd ?? null, JSON.stringify(i.items), t.net, tax.rateBp, t.tax, t.gross, tax.note, addDays(ctx.now, payDays).toISOString().slice(0, 10), i.idemKey, nowIso(ctx))
    .run();
  const row = await ctx.db.prepare(`SELECT id FROM invoices WHERE idempotency_key=?`).bind(i.idemKey).first<{ id: string }>();
  await audit(ctx, pid, 'app', 'rechnungsentwurf_erstellt', { id: row!.id, netto: euro(t.net) });
  return row!.id;
}

export async function listInvoices(ctx: Ctx, pid?: string) {
  return (await ctx.db.prepare(`SELECT i.*, p.name AS project_name FROM invoices i JOIN projects p ON p.id=i.project_id ${pid ? 'WHERE i.project_id=?' : ''} ORDER BY i.created_at DESC`).bind(...(pid ? [pid] : [])).all<any>()).results;
}

export async function getInvoice(ctx: Ctx, iid: string) {
  return ctx.db.prepare(`SELECT * FROM invoices WHERE id=?`).bind(iid).first<any>();
}

export async function updateInvoiceDraft(ctx: Ctx, iid: string, items: InvoiceItem[]) {
  const inv = await getInvoice(ctx, iid);
  if (!inv || inv.status !== 'entwurf') throw new UserError('Nur Entwürfe können bearbeitet werden. Für ausgestellte Rechnungen bitte eine Korrektur erstellen.');
  const t = totals(items, inv.tax_rate_bp);
  await ctx.db.prepare(`UPDATE invoices SET items=?, net_cents=?, tax_cents=?, gross_cents=? WHERE id=?`).bind(JSON.stringify(items), t.net, t.tax, t.gross, iid).run();
  await audit(ctx, inv.project_id, 'inhaber', 'rechnungsentwurf_bearbeitet', { id: iid });
}

/** Ausstellen über die Rechnungslösung. Im Demomodus nur simuliert (keine echte Rechnung). */
export async function issueInvoice(ctx: Ctx, iid: string) {
  const inv = await getInvoice(ctx, iid);
  if (!inv) throw new UserError('Rechnung nicht gefunden.');
  if (inv.status !== 'entwurf') return inv;
  const p = (await getProject(ctx, inv.project_id))!;
  const items: InvoiceItem[] = parseJson(inv.items, []);
  const document = {
    voucherDate: new Date(ctx.now).toISOString(),
    address: { name: p.client.name },
    lineItems: items.map((i) => ({ type: 'custom', name: i.text, quantity: i.qty, unitName: 'Stück', unitPrice: { currency: 'EUR', netAmount: i.unit_cents / 100, taxRatePercentage: inv.tax_rate_bp / 100 } })),
    totalPrice: { currency: 'EUR' },
    taxConditions: { taxType: inv.tax_rate_bp === 0 ? 'vatfree' : 'net', ...(inv.tax_note ? { taxTypeNote: inv.tax_note } : {}) },
    shippingConditions: inv.period_start ? { shippingType: 'serviceperiod', shippingDate: `${inv.period_start}T00:00:00.000+01:00`, shippingEndDate: `${inv.period_end}T00:00:00.000+01:00` } : { shippingType: 'none' },
  };
  const job = await enqueue(ctx, { projectId: inv.project_id, key: `invoice_issue:${iid}`, kind: 'invoice_issue', payload: { document, finalize: true, manualApproved: true } });
  const res = await processOutbox(ctx, job.row.id);
  if (res.status === 'simuliert' || res.status === 'gesendet') {
    const year = new Date(ctx.now).getFullYear();
    const n = await ctx.db.prepare(`SELECT COUNT(*) AS n FROM invoices WHERE number IS NOT NULL AND number LIKE ?`).bind(`%${year}-%`).first<{ n: number }>();
    const number = `${ctx.demo ? 'DEMO-' : ''}${year}-${String((n?.n ?? 0) + 1).padStart(3, '0')}`;
    await ctx.db
      .prepare(`UPDATE invoices SET status='ausgestellt', number=?, issued_at=?, external_provider=?, external_id=? WHERE id=? AND status='entwurf'`)
      .bind(number, nowIso(ctx), ctx.demo ? 'demo' : 'lexware', res.provider_ref, iid)
      .run();
    await audit(ctx, inv.project_id, 'inhaber', ctx.demo ? 'rechnung_ausgestellt_simuliert' : 'rechnung_ausgestellt', { id: iid, number });
  }
  return getInvoice(ctx, iid);
}

export async function recordPayment(ctx: Ctx, iid: string, amountCents: number, paidAt: string, ref?: string) {
  const inv = await getInvoice(ctx, iid);
  if (!inv) throw new UserError('Rechnung nicht gefunden.');
  if (ref && (await ctx.db.prepare(`SELECT 1 FROM payments WHERE external_ref=?`).bind(ref).first())) return; // gleiche Zahlung schon verbucht
  if (!['ausgestellt', 'teilbezahlt'].includes(inv.status)) throw new UserError('Zahlungen können nur für ausgestellte Rechnungen erfasst werden.');
  const res = await ctx.db
    .prepare(`INSERT INTO payments (id, invoice_id, project_id, amount_cents, paid_at, external_ref) VALUES (?,?,?,?,?,?) ON CONFLICT(external_ref) DO NOTHING`)
    .bind(id('zlg'), iid, inv.project_id, amountCents, paidAt, ref ?? null)
    .run();
  if ((res.meta.changes ?? 0) === 0) return; // gleiche Zahlung schon verbucht
  const paid = await ctx.db.prepare(`SELECT COALESCE(SUM(amount_cents),0) s FROM payments WHERE invoice_id=?`).bind(iid).first<{ s: number }>();
  const status = paid!.s >= inv.gross_cents ? 'bezahlt' : 'teilbezahlt';
  await ctx.db.prepare(`UPDATE invoices SET status=? WHERE id=?`).bind(status, iid).run();
  await audit(ctx, inv.project_id, 'inhaber', 'zahlung_erfasst', { id: iid, betrag: euro(amountCents), status });
}

/** Korrektur statt Änderung: Original bleibt unverändert nachvollziehbar. */
export async function createCorrection(ctx: Ctx, iid: string, reason: string) {
  const inv = await getInvoice(ctx, iid);
  if (!inv || inv.status === 'entwurf') throw new UserError('Nur ausgestellte Rechnungen können korrigiert werden.');
  const items: InvoiceItem[] = parseJson(inv.items, []);
  const neg = items.map((i) => ({ ...i, text: `Korrektur zu ${inv.number}: ${i.text}`, unit_cents: -i.unit_cents }));
  const cid = await createInvoiceDraft(ctx, inv.project_id, { kind: 'korrektur', items: neg, idemKey: `korrektur:${iid}` });
  await ctx.db.prepare(`UPDATE invoices SET corrects_invoice_id=? WHERE id=?`).bind(iid, cid).run();
  await audit(ctx, inv.project_id, 'inhaber', 'rechnungskorrektur_erstellt', { original: iid, korrektur: cid, grund: reason });
  return cid;
}

export async function invoicePdf(ctx: Ctx, iid: string) {
  const inv = await getInvoice(ctx, iid);
  const p = (await getProject(ctx, inv.project_id))!;
  const items: InvoiceItem[] = parseJson(inv.items, []);
  const h = await agencyHeader(ctx);
  const rows = [['Position', 'Menge', 'Einzelpreis', 'Betrag']].concat(items.map((i) => [i.text, String(i.qty), euro(i.unit_cents), euro(Math.round(i.qty * i.unit_cents))]));
  rows.push(['Netto', '', '', euro(inv.net_cents)], [`USt ${inv.tax_rate_bp / 100} %`, '', '', euro(inv.tax_cents)], ['Gesamt', '', '', euro(inv.gross_cents)]);
  return renderPdf(
    `Rechnung ${inv.number ?? 'Entwurf'}`,
    h,
    [
      { type: 'h1', text: inv.number ? `Rechnung ${inv.number}` : 'Rechnungsentwurf' },
      { type: 'p', text: `${p.client.name}${p.client.contact_name ? ', ' + p.client.contact_name : ''}` },
      { type: 'small', text: `${inv.period_start ? `Leistungszeitraum ${inv.period_start} bis ${inv.period_end} · ` : ''}fällig am ${inv.due_date}` },
      { type: 'table', rows, widths: [263, 50, 85, 85] },
      ...(inv.tax_note ? [{ type: 'small' as const, text: inv.tax_note }] : []),
      { type: 'small', text: 'Werbebudgets, die direkt an Werbeplattformen gezahlt werden, sind nicht Bestandteil dieser Rechnung.' },
    ],
    `${h.brand} · ${inv.status === 'entwurf' ? 'ENTWURF – keine gültige Rechnung' : ctx.demo ? 'DEMOMODUS – nicht ausgestellt' : ''}`,
  );
}

// ---------- Monatlicher Abrechnungslauf ----------

/** Läuft beliebig oft: (abrechnung, Periode, Projekt) ist eindeutig – nichts wird doppelt erzeugt. */
export async function monthlyBillingRun(ctx: Ctx, period: string = monthKey(addDays(ctx.now, -1))) {
  const projects = (await ctx.db.prepare(`SELECT id FROM projects WHERE phase IN ('aktiv','pausiert')`).all<{ id: string }>()).results;
  const results: { project: string; status: string; invoice?: string }[] = [];
  for (const { id: pid } of projects) {
    const claim = await ctx.db
      .prepare(`INSERT INTO job_runs (job, period, project_id, status, started_at) VALUES ('abrechnung', ?, ?, 'laeuft', ?) ON CONFLICT DO NOTHING`)
      .bind(period, pid, nowIso(ctx))
      .run();
    if ((claim.meta.changes ?? 0) === 0) {
      results.push({ project: pid, status: 'bereits_erledigt' });
      continue;
    }
    try {
      const inv = await buildMonthlyInvoice(ctx, pid, period);
      await ctx.db.prepare(`UPDATE job_runs SET status='fertig', finished_at=?, result=? WHERE job='abrechnung' AND period=? AND project_id=?`).bind(nowIso(ctx), inv ?? 'keine Positionen', period, pid).run();
      results.push({ project: pid, status: inv ? 'entwurf_erstellt' : 'nichts_abzurechnen', invoice: inv ?? undefined });
    } catch (e: any) {
      // Fehler: Lauf freigeben, damit er wiederholt werden kann; Ursache in den Posteingang
      await ctx.db.prepare(`DELETE FROM job_runs WHERE job='abrechnung' AND period=? AND project_id=?`).bind(period, pid).run();
      await inboxItem(ctx, { projectId: pid, kind: 'pruefung', title: `Abrechnung ${period} nicht erstellt`, body: e.message, nextAction: 'Fehlende Angabe ergänzen; der Lauf wird danach erneut ausgeführt.', link: `/p/${pid}`, dedupeKey: `abr:${pid}:${period}` });
      results.push({ project: pid, status: 'fehler' });
    }
  }
  return results;
}

export async function buildMonthlyInvoice(ctx: Ctx, pid: string, period: string): Promise<string | null> {
  const f = confirmed(await getFacts(ctx, pid));
  const [y, m] = period.split('-').map(Number);
  const start = `${period}-01`;
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const items: InvoiceItem[] = [];
  const honorar = f['konditionen.honorar_monat']?.cents as number | undefined;
  if (honorar) items.push({ text: `Betreuungshonorar ${period}`, qty: 1, unit_cents: honorar, source_key: `honorar:${period}` });
  const services = (await ctx.db.prepare(`SELECT ps.*, s.name FROM project_services ps JOIN services s ON s.code=ps.service_code WHERE ps.project_id=? AND ps.status IN ('gebucht','aktiv','test')`).bind(pid).all<any>()).results;
  for (const s of services) {
    const isAgent = s.service_code.startsWith('agent_');
    // Bei vereinbartem Betreuungshonorar sind Nicht-Agenten-Leistungen darin enthalten (keine Doppelberechnung).
    if (!isAgent && honorar) continue;
    if (s.status === 'test') continue; // Testbetrieb wird nicht berechnet
    if (s.monthly_cents > 0) items.push({ text: `${s.name} – Grundgebühr ${period}`, qty: 1, unit_cents: s.monthly_cents, source_key: `grund:${s.service_code}:${period}` });
    if (isAgent) items.push(...(await usageLines(ctx, pid, s, period)));
  }
  if (!items.length) return null;
  const iid = await createInvoiceDraft(ctx, pid, { kind: 'wiederkehrend', items, idemKey: `monat:${pid}:${period}`, periodStart: start, periodEnd: end });
  // Nutzung genau einmal berechnen: Datensätze an diese Rechnung binden
  const agentIds = (await ctx.db.prepare(`SELECT id FROM agents WHERE project_id=?`).bind(pid).all<{ id: string }>()).results.map((a) => a.id);
  for (const aid of agentIds)
    await ctx.db.prepare(`UPDATE usage_records SET billed_invoice_id=? WHERE agent_id=? AND period=? AND billed_invoice_id IS NULL AND provider_cost_cents IS NOT NULL`).bind(iid, aid, period).run();
  return iid;
}

const UNIT_METRIC: Record<string, string> = { Minuten: 'telefon_minuten', Nachrichten: 'nachrichten', Gespräche: 'chats', Termine: 'termine', Vorgänge: 'dokumente' };

export async function usageLines(ctx: Ctx, pid: string, s: any, period: string): Promise<InvoiceItem[]> {
  const type = s.service_code.replace('agent_', '');
  const agent = await ctx.db.prepare(`SELECT * FROM agents WHERE project_id=? AND type=?`).bind(pid, type).first<any>();
  if (!agent) return [];
  const metric = UNIT_METRIC[s.unit] ?? 'nachrichten';
  const rows = (await ctx.db.prepare(`SELECT * FROM usage_records WHERE agent_id=? AND period=? AND metric=? AND billed_invoice_id IS NULL`).bind(agent.id, period, metric).all<any>()).results;
  const missing = rows.filter((r) => r.provider_cost_cents == null);
  if (missing.length)
    await inboxItem(ctx, { projectId: pid, kind: 'pruefung', title: `Messwerte fehlen: ${s.name} ${period}`, body: `${missing.length} Nutzungsdatensätze ohne Anbieterkosten. Diese werden erst nach Prüfung berechnet.`, nextAction: 'Werte beim Anbieter prüfen und nachtragen.', link: `/p/${pid}/agenten`, dedupeKey: `mess:${agent.id}:${period}` });
  if (agent.status === 'aktiv' && rows.length === 0)
    await inboxItem(ctx, { projectId: pid, kind: 'pruefung', title: `Keine Nutzungsdaten: ${s.name} ${period}`, body: 'Der Agent war aktiv, es liegen aber keine Messwerte vor. Bitte Anbindung prüfen, bevor abgerechnet wird.', link: `/p/${pid}/agenten`, dedupeKey: `leer:${agent.id}:${period}` });
  const qty = rows.filter((r) => r.provider_cost_cents != null).reduce((sum, r) => sum + r.quantity, 0);
  const over = Math.max(0, Math.ceil(qty - (s.included_units ?? 0)));
  if (over > 0 && s.overage_cents) return [{ text: `${s.name} – Mehrnutzung ${over} ${s.unit} (${Math.round(qty)} genutzt, ${s.included_units ?? 0} enthalten)`, qty: over, unit_cents: s.overage_cents, source_key: `mehr:${s.service_code}:${period}` }];
  return [];
}

/** Überfällige Rechnungen für "Heute" */
export async function dueInvoices(ctx: Ctx) {
  return (await ctx.db.prepare(`SELECT i.*, p.name AS project_name FROM invoices i JOIN projects p ON p.id=i.project_id WHERE i.status IN ('ausgestellt','teilbezahlt') AND i.due_date <= ? ORDER BY i.due_date`).bind(today(ctx)).all<any>()).results;
}

export function serviceName(code: string) {
  return serviceByCode(code)?.name ?? code;
}

export { factText };
