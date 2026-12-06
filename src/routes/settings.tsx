/** @jsxImportSource hono/jsx */
import { audit, dateDe, euro, getSetting, parseEuro, setSetting } from '../lib/core';
import { DEFAULT_TEMPLATES } from '../domain/billing';
import { INTEGRATIONS } from '../domain/integrations';
import { listServices, updateServicePrice } from '../domain/projects';
import { advanceDemoClock, resetDemo, uploadDemoPhotos } from '../domain/demo';
import { processOutbox, kindLabel } from '../lib/outbox';
import { Pill } from '../ui/layout';
import { act, ctxOf, done, form, page, router, str } from '../web';

export const settings = router();

settings.get('/einstellungen', async (c) => {
  const ctx = ctxOf(c);
  const services = await listServices(ctx);
  const tpl = async (k: string) => (await getSetting(ctx, k)) ?? DEFAULT_TEMPLATES[k];
  return page(
    c,
    'Einstellungen',
    'mehr',
    <>
      <h1>Mehr</h1>
      <div class="tabs">
        <a href="/einstellungen" class="on">Agentur</a>
        <a href="/einstellungen/integrationen">Integrationen</a>
        <a href="/einstellungen/aktionen">Externe Aktionen</a>
        <a href="/agenten/konsole">Agenten-Konsole</a>
        <a href="/agentenkatalog">KI-Agenten</a>
        {ctx.demo ? <a href="/demo">Demo</a> : null}
      </div>
      <form method="post" action="/einstellungen/agentur" class="card stack">
        <h3>Agentur</h3>
        <label>
          Name <input type="text" name="name" value={(await getSetting(ctx, 'agentur.name')) ?? 'S&S Leadcraft'} />
        </label>
        <label>
          Anschrift und Kontakt (für Dokumente) <textarea name="adresse">{(await getSetting(ctx, 'agentur.adresse')) ?? ''}</textarea>
        </label>
        <label>
          Aufbewahrung: unpassende Anfragen nach … Monaten anonymisieren
          <input type="number" name="retention" value={(await getSetting(ctx, 'retention.unpassend_monate')) ?? '6'} min="1" />
        </label>
        <button class="btn small">Speichern</button>
      </form>
      <form method="post" action="/einstellungen/vorlagen" class="card stack">
        <h3>Vorlagen für Vertragsdokumente</h3>
        <p class="small muted">Platzhalter: {'{{nummer}} {{ansprechpartner}} {{leistungen}} {{einleitung}} {{gueltig_bis}} {{annahme_datum}} {{annahme_weg}} {{laufzeit}}'}</p>
        <label>
          Angebot <textarea name="angebot" rows={8}>{await tpl('vorlage.angebot')}</textarea>
        </label>
        <label>
          Auftragsbestätigung <textarea name="ab" rows={6}>{await tpl('vorlage.auftragsbestaetigung')}</textarea>
        </label>
        <button class="btn small">Vorlagen speichern</button>
      </form>
      <div class="card">
        <h3>Leistungskatalog &amp; Preise</h3>
        <p class="small muted">Leere Preise bedeuten „nicht hinterlegt“. Die App setzt keine Preise selbst ein.</p>
        {services.map((s: any) => (
          <form method="post" action="/einstellungen/preis" class="stack" style="border-top:1px solid var(--line);padding:8px 0">
            <input type="hidden" name="code" value={s.code} />
            <b class="small">{s.name}</b>
            <div class="grid2">
              <input type="text" inputmode="decimal" name="setup" placeholder="Einrichtung €" value={s.setup_cents ? String(s.setup_cents / 100) : ''} />
              <input type="text" inputmode="decimal" name="monthly" placeholder="Monatlich €" value={s.monthly_cents ? String(s.monthly_cents / 100) : ''} />
              {s.unit ? <input type="number" name="included" placeholder={`enthaltene ${s.unit}`} value={s.included_units ?? ''} /> : null}
              {s.unit ? <input type="text" inputmode="decimal" name="overage" placeholder={`€ je weitere ${s.unit}`} value={s.overage_cents != null ? String(s.overage_cents / 100) : ''} /> : null}
            </div>
            <button class="btn small ghost">Speichern</button>
          </form>
        ))}
      </div>
      <div class="card">
        <h3>Sicherung &amp; Export</h3>
        <p class="small">
          <a href="/export.json">Gesamtexport (JSON)</a> · <a href="/rechnungen/export.csv">Rechnungen (CSV)</a>
        </p>
        <p class="small muted">Wiederherstellung: D1 bietet Time Travel (bis 30 Tage, siehe README). Dateien liegen privat in R2.</p>
      </div>
      <form method="post" action="/logout">
        <button class="btn ghost">Abmelden</button>
      </form>
    </>,
  );
});

settings.post('/einstellungen/agentur', async (c) => {
  const ctx = ctxOf(c);
  const f = await form(c);
  await setSetting(ctx, 'agentur.name', str(f.name) || 'S&S Leadcraft');
  await setSetting(ctx, 'agentur.adresse', str(f.adresse));
  await setSetting(ctx, 'retention.unpassend_monate', String(Math.max(1, Number(str(f.retention)) || 6)));
  return done(c, '/einstellungen', 'Gespeichert.');
});

settings.post('/einstellungen/vorlagen', async (c) => {
  const ctx = ctxOf(c);
  const f = await form(c);
  await setSetting(ctx, 'vorlage.angebot', str(f.angebot));
  await setSetting(ctx, 'vorlage.auftragsbestaetigung', str(f.ab));
  await audit(ctx, null, 'inhaber', 'vorlagen_geaendert');
  return done(c, '/einstellungen', 'Vorlagen gespeichert.');
});

settings.post('/einstellungen/preis', async (c) => {
  const f = await form(c);
  await updateServicePrice(ctxOf(c), str(f.code), { setup_cents: parseEuro(str(f.setup)) ?? 0, monthly_cents: parseEuro(str(f.monthly)) ?? 0, included_units: str(f.included) ? Number(str(f.included)) : null, overage_cents: parseEuro(str(f.overage)) });
  return done(c, '/einstellungen', 'Preis gespeichert.');
});

settings.get('/einstellungen/integrationen', async (c) => {
  const ctx = ctxOf(c);
  return page(
    c,
    'Integrationen',
    'mehr',
    <>
      <h1>Integrationen</h1>
      <p class="small">Modus: {ctx.demo ? <Pill kind="gold">Demo – keine echten externen Aktionen</Pill> : <Pill kind="warn">Live</Pill>}</p>
      {INTEGRATIONS.map((i) => {
        const miss = i.missing(ctx);
        return (
          <div class="card">
            <div class="row" style="justify-content:space-between">
              <b>{i.name}</b>
              {miss.length ? <Pill kind="warn">nicht verbunden</Pill> : <Pill kind="ok">Zugangsdaten vorhanden</Pill>}
            </div>
            <p class="small">{i.purpose}</p>
            <table class="small">
              <tbody>
                <tr><th>Demo</th><td>{i.demo}</td></tr>
                <tr><th>Implementiert</th><td>{i.implemented}</td></tr>
                <tr><th>Geprüft</th><td>{i.tested}</td></tr>
                <tr><th>Es fehlt</th><td>{miss.length ? miss.join('; ') : '–'}</td></tr>
                <tr><th>Erster echter Test</th><td>{i.firstTest}</td></tr>
                <tr><th>Kosten</th><td>{i.cost}</td></tr>
              </tbody>
            </table>
          </div>
        );
      })}
    </>,
  );
});

settings.get('/einstellungen/aktionen', async (c) => {
  const ctx = ctxOf(c);
  const rows = (await ctx.db.prepare(`SELECT o.*, p.name AS project_name FROM outbox o LEFT JOIN projects p ON p.id=o.project_id ORDER BY o.created_at DESC LIMIT 100`).all<any>()).results;
  const SK: Record<string, any> = { simuliert: 'gold', gesendet: 'ok', fehler: 'err', unklar: 'warn', blockiert: 'warn' };
  return page(
    c,
    'Externe Aktionen',
    'mehr',
    <>
      <h1>Externe Aktionen</h1>
      <p class="small muted">Jede Aktion nach außen läuft über diese Liste. Dieselbe fachliche Aktion kann nur einmal entstehen (eindeutiger Schlüssel). Bei unklarem Status prüft die App vor einem neuen Versuch beim Anbieter.</p>
      <div class="card">
        <table>
          <tbody>
            {rows.map((r) => (
              <tr>
                <td class="small">
                  <b>{kindLabel(r.kind)}</b> {r.project_name ? `· ${r.project_name}` : ''}
                  <div class="tiny muted">
                    {dateDe(r.created_at, true)} · Versuche {r.attempts} · {r.idempotency_key}
                  </div>
                  {r.error ? <div class="tiny" style="color:var(--err)">{r.error}</div> : null}
                  {r.next_action ? <div class="tiny muted">Nächster Schritt: {r.next_action}</div> : null}
                </td>
                <td class="num">
                  <Pill kind={SK[r.status]}>{r.status}</Pill>
                  {['fehler', 'unklar', 'blockiert'].includes(r.status) ? (
                    <form method="post" action={`/einstellungen/aktionen/${r.id}`}>
                      <button class="btn small ghost">Erneut</button>
                    </form>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>,
  );
});

settings.post('/einstellungen/aktionen/:id', async (c) => {
  const ctx = ctxOf(c);
  await ctx.db.prepare(`UPDATE outbox SET status='bereit' WHERE id=? AND status='blockiert'`).bind(c.req.param('id')).run();
  const r = await processOutbox(ctx, c.req.param('id'));
  return done(c, '/einstellungen/aktionen', `Status: ${r.status}`);
});

/** Gesamtexport aller Fachdaten (ohne Passwort/Sitzungen) */
settings.get('/export.json', async (c) => {
  const ctx = ctxOf(c);
  const tables = ['clients', 'projects', 'contacts', 'services', 'project_services', 'facts', 'steps', 'client_requests', 'notes', 'assets', 'doc_requests', 'offers', 'invoices', 'payments', 'expenses', 'time_entries', 'ad_accounts', 'campaigns', 'creatives', 'ad_stats', 'optimization_log', 'leads', 'lead_events', 'handoffs', 'outbox', 'inbox_items', 'audit_log', 'content_posts', 'agents', 'agent_config_versions', 'agent_threads', 'agent_messages', 'usage_records', 'bookings', 'reminders', 'closeout'];
  const out: Record<string, unknown[]> = {};
  const pid = c.req.query('projekt');
  for (const t of tables) {
    if (!pid) {
      out[t] = (await ctx.db.prepare(`SELECT * FROM ${t}`).all()).results;
      continue;
    }
    // Projektexport: nur Daten dieses Projekts
    const cols = (await ctx.db.prepare(`PRAGMA table_info(${t})`).all<{ name: string }>()).results.map((r) => r.name);
    if (t === 'projects') out[t] = (await ctx.db.prepare(`SELECT * FROM projects WHERE id=?`).bind(pid).all()).results;
    else if (t === 'clients') out[t] = (await ctx.db.prepare(`SELECT * FROM clients WHERE id=(SELECT client_id FROM projects WHERE id=?)`).bind(pid).all()).results;
    else if (cols.includes('project_id')) out[t] = (await ctx.db.prepare(`SELECT * FROM ${t} WHERE project_id=?`).bind(pid).all()).results;
    else if (cols.includes('agent_id')) out[t] = (await ctx.db.prepare(`SELECT * FROM ${t} WHERE agent_id IN (SELECT id FROM agents WHERE project_id=?)`).bind(pid).all()).results;
    else if (cols.includes('invoice_id')) out[t] = (await ctx.db.prepare(`SELECT * FROM ${t} WHERE invoice_id IN (SELECT id FROM invoices WHERE project_id=?)`).bind(pid).all()).results;
  }
  await audit(ctx, pid ?? null, 'inhaber', 'export_erstellt');
  return new Response(JSON.stringify({ exportiert: new Date().toISOString(), daten: out }, null, 1), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="leadcraft-export${pid ? '-' + pid : ''}.json"` } });
});

// ---------------- Demo ----------------

settings.get('/demo', async (c) => {
  const ctx = ctxOf(c);
  if (!ctx.demo) return c.notFound();
  const outage = ((await getSetting(ctx, 'demo_outage')) ?? '').split(',').filter(Boolean);
  const projects = (await ctx.db.prepare(`SELECT p.id, p.name FROM projects p ORDER BY created_at`).all<any>()).results;
  const daniel = projects[0];
  return page(
    c,
    'Demo',
    'mehr',
    <>
      <h1>Geführter Demodurchlauf</h1>
      <p class="small">Uhrzeit der App: <b>{dateDe(ctx.now.toISOString(), true)}</b>. Im Demomodus werden keine Anzeigen geschaltet, keine Nachrichten verschickt, keine Anrufe ausgelöst und keine Rechnungen ausgestellt.</p>
      <div class="card">
        <h3>Zeit</h3>
        <form method="post" action="/demo/zeit" class="row">
          <button class="btn small" name="h" value="24">+1 Tag</button>
          <button class="btn small ghost" name="h" value="72">+3 Tage</button>
          <button class="btn small ghost" name="h" value="720">+30 Tage</button>
        </form>
      </div>
      <div class="card">
        <h3>Anbieterausfall simulieren</h3>
        <form method="post" action="/demo/ausfall" class="stack">
          {['Meta Ads', 'Lexware Office', 'Benachrichtigung', 'E-Mail', 'Kalender', 'Telefonie'].map((a) => (
            <label class="opt">
              <input type="checkbox" name="a[]" value={a} checked={outage.includes(a)} /> {a} nicht erreichbar
            </label>
          ))}
          <button class="btn small">Übernehmen</button>
        </form>
      </div>
      {daniel ? (
        <div class="card">
          <h3>Abkürzungen</h3>
          <form method="post" action={`/demo/fotos/${daniel.id}`}>
            <button class="btn small ghost">Sechs Demo-Fotos für {daniel.name} hochladen</button>
          </form>
        </div>
      ) : null}
      <div class="card">
        <h3>Szenarien zum Ausprobieren</h3>
        <ol class="small">
          <li><b>Fotos fehlen:</b> Heute → Frage zu Daniel beantworten, bis „Für den Bildtest fehlen zwei freigegebene Motive“ erscheint → „Bei Daniel anfragen“ → speichern. App schließen, hier „+1 Tag“, dann über den Upload-Link (Kundenanfrage) oder „Unterlagen“ Fotos hochladen → Vorschau entsteht von selbst.</li>
          <li><b>Budgetentscheidung:</b> Test freigeben → Kampagne → „+3 Tage simulieren“ (zu wenig Daten → „Weiter beobachten“) → „+7 Tage“ und „Rückmeldungen eintragen“ → Motiv B wird bevorzugt, obwohl es weniger Formulare hat.</li>
          <li><b>Mehrfamilienhaus-Anruf:</b> <a href="/agenten/konsole">Agenten-Konsole</a> → Telefonassistenz von ImmoCheck wählen, Text z. B. „Ich habe ein Mehrfamilienhaus geerbt und brauche eine Bewertung, bitte Rückruf“ → nur dein Posteingang erhält die Rückrufbitte; Daniel erst nach deiner Weiterleitung.</li>
          <li><b>Unbekannter Preis:</b> Agenten-Konsole → E-Mail „Was kostet ein Gutachten?“ → Vorgang landet bei dir, kein Betrag wird erfunden.</li>
          <li><b>Doppelte Buchung, Monatslauf, später Abschluss:</b> ImmoCheck → KI-Agenten → Terminassistenz: denselben Termin zweimal buchen · Rechnungen → Monatslauf zweimal · Posteingang → alte Anfrage auf „Auftrag gewonnen“.</li>
          <li><b>Budgetlimit, Ausfall, Projektende:</b> Simulieren bis Budget aufgebraucht · Meta-Ausfall oben anhaken · Projekt → Abschluss. Musterdach bleibt unberührt.</li>
        </ol>
      </div>
      <form method="post" action="/demo/reset" class="card">
        <h3>Zurücksetzen</h3>
        <p class="small muted">Löscht alle Demodaten und legt beide Projekte neu an. Dein Passwort bleibt.</p>
        <button class="btn danger small">Demo zurücksetzen</button>
      </form>
    </>,
  );
});

settings.post('/demo/zeit', async (c) => {
  const ctx = ctxOf(c);
  if (!ctx.demo) return c.notFound();
  const f = await form(c);
  await advanceDemoClock(ctx, Number(str(f.h)) || 24);
  const { runScheduled } = await import('../jobs');
  await runScheduled(ctx);
  return done(c, '/', `Zeit vorgestellt auf ${dateDe(ctx.now.toISOString(), true)}. Geplante Läufe wurden ausgeführt.`);
});

settings.post('/demo/ausfall', async (c) => {
  const ctx = ctxOf(c);
  if (!ctx.demo) return c.notFound();
  const f = await form(c);
  const list = Array.isArray(f.a) ? (f.a as string[]) : [];
  await setSetting(ctx, 'demo_outage', list.join(','));
  return done(c, '/demo', list.length ? `Ausfall aktiv: ${list.join(', ')}` : 'Alle Anbieter erreichbar.');
});

settings.post('/demo/fotos/:pid', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    await uploadDemoPhotos(ctx, c.req.param('pid'));
    const { advanceProject } = await import('../domain/assistant');
    await advanceProject(ctx, c.req.param('pid'));
    return done(c, `/p/${c.req.param('pid')}/kampagne`, 'Sechs Demo-Fotos hochgeladen.');
  }),
);

settings.post('/demo/reset', async (c) => {
  const ctx = ctxOf(c);
  if (!ctx.demo) return c.notFound();
  await resetDemo(ctx);
  return done(c, '/', 'Demo zurückgesetzt.');
});

export { euro };
