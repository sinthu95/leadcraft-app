/** @jsxImportSource hono/jsx */
import { dateDe, euro, id, monthKey, nowIso, parseEuro, parseJson, today, UserError } from '../lib/core';
import { createCorrection, getInvoice, invoicePdf, issueInvoice, listInvoices, monthlyBillingRun, recordPayment, updateInvoiceDraft, type InvoiceItem } from '../domain/billing';
import { listProjects, storeAsset } from '../domain/projects';
import { Back, Pill } from '../ui/layout';
import { act, ctxOf, done, form, page, router, str } from '../web';

export const billing = router();

const ST: Record<string, any> = { entwurf: undefined, ausgestellt: 'gold', teilbezahlt: 'warn', bezahlt: 'ok', storniert: 'err' };

billing.get('/rechnungen', async (c) => {
  const ctx = ctxOf(c);
  const inv = await listInvoices(ctx);
  const projects = await listProjects(ctx);
  const runs = (await ctx.db.prepare(`SELECT * FROM job_runs WHERE job='abrechnung' ORDER BY started_at DESC LIMIT 10`).all<any>()).results;
  const expenses = (await ctx.db.prepare(`SELECT e.*, p.name AS project_name FROM expenses e JOIN projects p ON p.id=e.project_id ORDER BY date DESC LIMIT 20`).all<any>()).results;
  return page(
    c,
    'Rechnungen',
    'rechnungen',
    <>
      <h1>Rechnungen</h1>
      {ctx.demo ? <p class="small"><Pill kind="gold">Demomodus</Pill> Rechnungen werden nur simuliert ausgestellt, nichts geht an eine Rechnungslösung.</p> : null}
      <div class="card list">
        {inv.length ? (
          inv.map((i) => (
            <a class="item" href={`/rechnungen/${i.id}`}>
              <div class="row" style="justify-content:space-between">
                <b>{i.number ?? 'Entwurf'}</b>
                <Pill kind={ST[i.status]}>{i.status}</Pill>
              </div>
              <div class="small">
                {i.project_name} · {i.kind} · {euro(i.gross_cents)}
              </div>
              <div class="tiny muted">
                {i.period_start ? `Zeitraum ${i.period_start} – ${i.period_end} · ` : ''}fällig {dateDe(i.due_date)}
              </div>
            </a>
          ))
        ) : (
          <p class="muted">Noch keine Rechnungen.</p>
        )}
      </div>
      <form method="post" action="/rechnungen/monatslauf" class="card stack">
        <h3>Monatsabrechnung</h3>
        <p class="small muted">Erzeugt je aktivem Projekt einen Entwurf für den Monat. Ein wiederholter Lauf erzeugt nichts doppelt.</p>
        <input type="month" name="period" value={monthKey(new Date(ctx.now.getTime() - 86400_000 * 1))} />
        <button class="btn small">Lauf starten</button>
        {runs.length ? <p class="tiny muted">Letzte Läufe: {runs.map((r) => `${r.period} (${r.status})`).join(' · ')}</p> : null}
      </form>
      <form method="post" action="/rechnungen/beleg" enctype="multipart/form-data" class="card stack">
        <h3>Eingangsbeleg / Projektkosten</h3>
        <select name="project_id">
          {projects.map((p) => (
            <option value={p.id}>{p.name}</option>
          ))}
        </select>
        <div class="grid2">
          <input type="text" name="description" placeholder="Beschreibung" required />
          <input type="text" inputmode="decimal" name="amount" placeholder="Betrag netto €" required />
          <select name="category">
            <option value="anbieter">Anbietergebühr</option>
            <option value="werkzeug">Werkzeug/Software</option>
            <option value="fremdleistung">Fremdleistung</option>
            <option value="sonstiges">Sonstiges</option>
          </select>
          <input type="date" name="date" value={today(ctx)} />
        </div>
        <input type="file" name="file" accept="application/pdf,image/*" />
        <button class="btn small">Beleg speichern</button>
        {expenses.length ? (
          <table>
            <tbody>
              {expenses.map((e) => (
                <tr>
                  <td class="small">
                    {e.date} · {e.project_name}
                    <br />
                    {e.description}
                  </td>
                  <td class="num">{euro(e.amount_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </form>
      <p class="small">
        <a href="/rechnungen/export.csv">Export (CSV)</a>
      </p>
    </>,
  );
});

billing.post('/rechnungen/monatslauf', (c) =>
  act(c, async () => {
    const f = await form(c);
    const r = await monthlyBillingRun(ctxOf(c), str(f.period));
    const created = r.filter((x) => x.status === 'entwurf_erstellt').length;
    const skipped = r.filter((x) => x.status === 'bereits_erledigt').length;
    return done(c, '/rechnungen', `${created} Entwurf/Entwürfe erstellt, ${skipped} Projekt(e) waren für ${str(f.period)} bereits abgerechnet.`);
  }),
);

billing.post('/rechnungen/beleg', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const f = await form(c);
    const pid = str(f.project_id);
    const cents = parseEuro(str(f.amount));
    if (cents == null) throw new UserError('Bitte einen gültigen Betrag eingeben.');
    let assetId: string | null = null;
    if (f.file instanceof File && f.file.size > 0) assetId = (await storeAsset(ctx, pid, { name: f.file.name, type: f.file.type, data: await f.file.arrayBuffer() }, { kind: 'beleg', uploadedBy: 'inhaber', status: 'geprueft' })).id;
    await ctx.db.prepare(`INSERT INTO expenses (id, project_id, category, description, amount_cents, date, asset_id) VALUES (?,?,?,?,?,?,?)`).bind(id('kos'), pid, str(f.category), str(f.description), cents, str(f.date), assetId).run();
    return done(c, '/rechnungen', 'Beleg gespeichert.');
  }),
);

billing.get('/rechnungen/export.csv', async (c) => {
  const rows = await listInvoices(ctxOf(c));
  const csv = ['Nummer;Projekt;Art;Status;Zeitraum von;Zeitraum bis;Netto;USt;Brutto;Fällig'].concat(rows.map((i) => [i.number ?? 'Entwurf', i.project_name, i.kind, i.status, i.period_start ?? '', i.period_end ?? '', (i.net_cents / 100).toFixed(2).replace('.', ','), (i.tax_cents / 100).toFixed(2).replace('.', ','), (i.gross_cents / 100).toFixed(2).replace('.', ','), i.due_date].join(';')));
  return new Response('﻿' + csv.join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="rechnungen.csv"' } });
});

billing.get('/rechnungen/:id', async (c) => {
  const ctx = ctxOf(c);
  const inv = await getInvoice(ctx, c.req.param('id'));
  if (!inv) return c.notFound();
  const items: InvoiceItem[] = parseJson(inv.items, []);
  const pays = (await ctx.db.prepare(`SELECT * FROM payments WHERE invoice_id=? ORDER BY paid_at`).bind(inv.id).all<any>()).results;
  const corr = (await ctx.db.prepare(`SELECT id, number, status FROM invoices WHERE corrects_invoice_id=?`).bind(inv.id).all<any>()).results;
  const paid = pays.reduce((s, p) => s + p.amount_cents, 0);
  return page(
    c,
    'Rechnung',
    'rechnungen',
    <>
      <Back href="/rechnungen" label="Rechnungen" />
      <h1>{inv.number ? `Rechnung ${inv.number}` : 'Rechnungsentwurf'}</h1>
      <p>
        <Pill kind={ST[inv.status]}>{inv.status}</Pill> {inv.external_provider === 'demo' ? <Pill kind="gold">simuliert</Pill> : null}
      </p>
      {inv.status === 'entwurf' ? (
        <form method="post" action={`/rechnungen/${inv.id}/bearbeiten`} class="card stack">
          {items.map((i, n) => (
            <div class="grid2">
              <input type="text" name={`text_${n}`} value={i.text} />
              <div class="row">
                <input type="number" step="0.01" name={`qty_${n}`} value={String(i.qty)} style="width:80px" />
                <input type="text" inputmode="decimal" name={`price_${n}`} value={(i.unit_cents / 100).toFixed(2).replace('.', ',')} style="flex:1" />
              </div>
            </div>
          ))}
          <div class="grid2">
            <input type="text" name="text_new" placeholder="Weitere Position" />
            <input type="text" inputmode="decimal" name="price_new" placeholder="Preis €" />
          </div>
          <input type="hidden" name="count" value={String(items.length)} />
          <button class="btn small ghost">Positionen speichern</button>
        </form>
      ) : (
        <div class="card">
          <table>
            <tbody>
              {items.map((i) => (
                <tr>
                  <td>{i.text}</td>
                  <td class="num">
                    {i.qty} × {euro(i.unit_cents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div class="card">
        <table>
          <tbody>
            <tr><td>Netto</td><td class="num">{euro(inv.net_cents)}</td></tr>
            <tr><td>USt {inv.tax_rate_bp / 100} %</td><td class="num">{euro(inv.tax_cents)}</td></tr>
            <tr><th>Gesamt</th><th class="num">{euro(inv.gross_cents)}</th></tr>
            <tr><td>Bezahlt</td><td class="num">{euro(paid)}</td></tr>
          </tbody>
        </table>
        {inv.tax_note ? <p class="small muted">{inv.tax_note}</p> : null}
        <p class="small muted">
          {inv.period_start ? `Leistungszeitraum ${dateDe(inv.period_start)} – ${dateDe(inv.period_end)} · ` : ''}fällig {dateDe(inv.due_date)}
        </p>
      </div>
      <div class="row">
        <a class="btn ghost" href={`/rechnungen/${inv.id}/pdf`}>
          PDF
        </a>
        {inv.status === 'entwurf' ? (
          <form method="post" action={`/rechnungen/${inv.id}/ausstellen`}>
            <button class="btn gold">{ctx.demo ? 'Ausstellen (simuliert)' : 'In Lexware ausstellen'}</button>
          </form>
        ) : null}
      </div>
      {['ausgestellt', 'teilbezahlt'].includes(inv.status) ? (
        <form method="post" action={`/rechnungen/${inv.id}/zahlung`} class="card stack" style="margin-top:12px">
          <h3>Zahlungseingang</h3>
          <div class="grid2">
            <input type="text" inputmode="decimal" name="amount" placeholder="Betrag €" value={((inv.gross_cents - paid) / 100).toFixed(2).replace('.', ',')} />
            <input type="date" name="date" value={today(ctx)} />
          </div>
          <input type="text" name="ref" placeholder="Verwendungszweck/Referenz (verhindert Doppelbuchung)" />
          <button class="btn small">Zahlung erfassen</button>
        </form>
      ) : null}
      {pays.length ? (
        <p class="small">
          Zahlungen: {pays.map((p) => `${dateDe(p.paid_at)} ${euro(p.amount_cents)}`).join(' · ')}
        </p>
      ) : null}
      {inv.status !== 'entwurf' && inv.kind !== 'korrektur' ? (
        <form method="post" action={`/rechnungen/${inv.id}/korrektur`} class="card stack">
          <h3>Korrektur</h3>
          <p class="small muted">Ausgestellte Rechnungen werden nie geändert. Eine Korrektur wird als eigener Beleg mit Bezug erstellt.</p>
          <input type="text" name="reason" placeholder="Grund" required />
          <button class="btn small ghost">Korrekturentwurf erstellen</button>
        </form>
      ) : null}
      {corr.length ? (
        <p class="small">
          Korrekturen: {corr.map((k) => <a href={`/rechnungen/${k.id}`}>{k.number ?? 'Entwurf'} ({k.status}) </a>)}
        </p>
      ) : null}
    </>,
  );
});

billing.post('/rechnungen/:id/bearbeiten', (c) =>
  act(c, async () => {
    const f = await form(c);
    const n = Number(str(f.count));
    const items: InvoiceItem[] = [];
    for (let i = 0; i < n; i++) {
      const cents = parseEuro(str(f[`price_${i}`]));
      if (str(f[`text_${i}`]) && cents != null) items.push({ text: str(f[`text_${i}`]), qty: Number(str(f[`qty_${i}`])) || 1, unit_cents: cents });
    }
    const pn = parseEuro(str(f.price_new));
    if (str(f.text_new) && pn != null) items.push({ text: str(f.text_new), qty: 1, unit_cents: pn });
    await updateInvoiceDraft(ctxOf(c), c.req.param('id'), items);
    return done(c, `/rechnungen/${c.req.param('id')}`, 'Gespeichert.');
  }),
);

billing.post('/rechnungen/:id/ausstellen', (c) =>
  act(c, async () => {
    const inv = await issueInvoice(ctxOf(c), c.req.param('id'));
    return done(c, `/rechnungen/${c.req.param('id')}`, inv.status === 'ausgestellt' ? `Rechnung ${inv.number} ${ctxOf(c).demo ? '(simuliert) ' : ''}ausgestellt.` : 'Ausstellen fehlgeschlagen – Details im Posteingang.');
  }),
);

billing.post('/rechnungen/:id/zahlung', (c) =>
  act(c, async () => {
    const f = await form(c);
    const cents = parseEuro(str(f.amount));
    if (!cents) throw new UserError('Bitte Betrag angeben.');
    await recordPayment(ctxOf(c), c.req.param('id'), cents, str(f.date), str(f.ref) || undefined);
    return done(c, `/rechnungen/${c.req.param('id')}`, 'Zahlung erfasst.');
  }),
);

billing.post('/rechnungen/:id/korrektur', (c) =>
  act(c, async () => {
    const f = await form(c);
    const cid = await createCorrection(ctxOf(c), c.req.param('id'), str(f.reason));
    return done(c, `/rechnungen/${cid}`, 'Korrekturentwurf erstellt.');
  }),
);

billing.get('/rechnungen/:id/pdf', async (c) => {
  const pdf = await invoicePdf(ctxOf(c), c.req.param('id'));
  return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="rechnung.pdf"' } });
});

export { nowIso };
