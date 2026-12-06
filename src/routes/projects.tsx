/** @jsxImportSource hono/jsx */
import { audit, dateDe, euro, nowIso, parseEuro, parseJson, UserError } from '../lib/core';
import { ASSET_NEEDS, factDef, FACTS, SERVICES } from '../domain/catalog';
import { factSatisfied, factText, getFacts, setFact, suggestionsFor } from '../domain/facts';
import { addNote, listNotes } from '../domain/briefing';
import { advanceProject, approveStep, cancelClientRequest, createClientRequest, draftClientRequest, getClientRequest, getStep, resetStep, saveStep, snoozeFollowUp, STEPS } from '../domain/assistant';
import { bookService, createClient, createProject, endService, getAsset, getClient, getProject, listAssets, listClients, listDocRequests, listProjects, listServices, setAssetRights, setAutomationPaused, storeAsset, updateClient, updateProject, createUploadLink } from '../domain/projects';
import { acceptOffer, createOffer, getOffer, listOffers, markOfferSent, offerPdf, offerSums, type OfferItem } from '../domain/billing';
import { Back, Pill, TaskCard } from '../ui/layout';
import { act, arr, ctxOf, done, form, page, router, str, type C } from '../web';

export const projects = router();

const PHASE: Record<string, string> = { vertrieb: 'Vertrieb', aktiv: 'Aktiv', pausiert: 'Pausiert', beendet: 'Beendet', archiviert: 'Archiviert' };

// ---------------- Kunden ----------------

projects.get('/kunden', async (c) => {
  const ctx = ctxOf(c);
  const all = c.req.query('alle') === '1';
  const clients = await listClients(ctx, all);
  const prj = await listProjects(ctx, { includeEnded: all });
  return page(
    c,
    'Kunden',
    'projekte',
    <>
      <div class="row" style="justify-content:space-between">
        <h1>Kunden &amp; Projekte</h1>
        <a class="btn small gold" href="/kunden/neu">+ Neu</a>
      </div>
      {clients.map((k) => (
        <div class="card">
          <div class="row" style="justify-content:space-between">
            <a href={`/kunden/${k.id}`}>
              <b>{k.name}</b>
            </a>
            <span>
              <Pill kind={k.kind === 'kunde' ? 'ok' : 'gold'}>{k.kind === 'kunde' ? 'Kunde' : 'Interessent'}</Pill> {k.status !== 'aktiv' ? <Pill kind="warn">{k.status}</Pill> : null}
            </span>
          </div>
          <div class="small muted">{k.contact_name ?? ''}</div>
          {prj
            .filter((p) => p.client_id === k.id)
            .map((p) => (
              <div class="row small" style="margin-top:6px">
                <a href={`/p/${p.id}`}>{p.name}</a> <Pill>{PHASE[p.phase]}</Pill>
                {p.automation_paused ? <Pill kind="warn">Automatik pausiert</Pill> : null}
              </div>
            ))}
        </div>
      ))}
      <p class="small">
        <a href={all ? '/kunden' : '/kunden?alle=1'}>{all ? 'Archivierte ausblenden' : 'Archivierte anzeigen'}</a>
      </p>
    </>,
  );
});

projects.get('/kunden/neu', async (c) =>
  page(
    c,
    'Neuer Kunde',
    'projekte',
    <>
      <Back href="/kunden" />
      <h1>Neuer Kunde oder Interessent</h1>
      <form method="post" action="/kunden/neu" class="card stack">
        <label>
          Firma <input type="text" name="name" required />
        </label>
        <label>
          Ansprechpartner <input type="text" name="contact_name" />
        </label>
        <div class="grid2">
          <label>
            E-Mail <input type="email" name="email" />
          </label>
          <label>
            Telefon <input type="tel" name="phone" />
          </label>
        </div>
        <label>
          Website <input type="url" name="website" placeholder="https://" />
        </label>
        <label>
          Status
          <select name="kind">
            <option value="interessent">Interessent (Vertrieb)</option>
            <option value="kunde">Bestandskunde</option>
          </select>
        </label>
        <label>
          Erstes Projekt <input type="text" name="project" placeholder="z. B. Neukundengewinnung 2027" required />
        </label>
        <button class="btn gold">Anlegen</button>
      </form>
    </>,
  ),
);

projects.post('/kunden/neu', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const f = await form(c);
    const kind = str(f.kind) === 'kunde' ? 'kunde' : 'interessent';
    const cid = await createClient(ctx, { name: str(f.name), contact_name: str(f.contact_name), email: str(f.email), phone: str(f.phone), website: str(f.website), kind });
    const pid = await createProject(ctx, { clientId: cid, name: str(f.project) || 'Projekt', phase: kind === 'kunde' ? 'aktiv' : 'vertrieb' });
    return done(c, `/p/${pid}`, 'Angelegt.');
  }),
);

projects.get('/kunden/:cid', async (c) => {
  const ctx = ctxOf(c);
  const k = await getClient(ctx, c.req.param('cid'));
  if (!k) return c.notFound();
  const prj = await listProjects(ctx, { clientId: k.id, includeEnded: true });
  const b = parseJson<any>(k.branding, {});
  return page(
    c,
    k.name,
    'projekte',
    <>
      <Back href="/kunden" label="Kunden" />
      <h1>{k.name}</h1>
      <form method="post" action={`/kunden/${k.id}`} class="card stack">
        <label>
          Firma <input type="text" name="name" value={k.name} />
        </label>
        <label>
          Ansprechpartner <input type="text" name="contact_name" value={k.contact_name ?? ''} />
        </label>
        <div class="grid2">
          <label>
            E-Mail <input type="email" name="email" value={k.email ?? ''} />
          </label>
          <label>
            Telefon <input type="tel" name="phone" value={k.phone ?? ''} />
          </label>
        </div>
        <label>
          Website <input type="url" name="website" value={k.website ?? ''} />
        </label>
        <div class="grid2">
          <label>
            Markenfarbe <input type="text" name="farbe" value={b.primary ?? ''} placeholder="#2F4A3A" />
          </label>
          <label>
            Akzentfarbe <input type="text" name="akzent" value={b.accent ?? ''} placeholder="#8A6D3B" />
          </label>
        </div>
        <label>
          Notizen <textarea name="notes">{k.notes ?? ''}</textarea>
        </label>
        <label>
          Status
          <select name="status">
            {['aktiv', 'pausiert', 'archiviert'].map((s) => (
              <option value={s} selected={k.status === s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <button class="btn">Speichern</button>
      </form>
      <h2>Projekte</h2>
      {prj.map((p) => (
        <p>
          <a href={`/p/${p.id}`}>{p.name}</a> <Pill>{PHASE[p.phase]}</Pill>
        </p>
      ))}
      <form method="post" action={`/kunden/${k.id}/projekt`} class="row">
        <input type="text" name="name" placeholder="Weiteres Projekt" required style="flex:1" />
        <button class="btn small">Anlegen</button>
      </form>
    </>,
  );
});

projects.post('/kunden/:cid', (c) =>
  act(c, async () => {
    const f = await form(c);
    await updateClient(ctxOf(c), c.req.param('cid'), {
      name: str(f.name),
      contact_name: str(f.contact_name) || null,
      email: str(f.email) || null,
      phone: str(f.phone) || null,
      website: str(f.website) || null,
      notes: str(f.notes) || null,
      status: str(f.status) as any,
      branding: { primary: str(f.farbe) || undefined, accent: str(f.akzent) || undefined },
    });
    return done(c, `/kunden/${c.req.param('cid')}`, 'Gespeichert.');
  }),
);

projects.post('/kunden/:cid/projekt', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const f = await form(c);
    const k = await getClient(ctx, c.req.param('cid'));
    const pid = await createProject(ctx, { clientId: c.req.param('cid'), name: str(f.name), phase: k?.kind === 'kunde' ? 'aktiv' : 'vertrieb' });
    return done(c, `/p/${pid}`, 'Projekt angelegt.');
  }),
);

// ---------------- Projektübersicht ----------------

export const ProjectTabs = (p: { pid: string; on: string }) => (
  <div class="tabs">
    {[
      ['uebersicht', '', 'Übersicht'],
      ['briefing', '/briefing', 'Briefing'],
      ['dateien', '/dateien', 'Unterlagen'],
      ['leistungen', '/leistungen', 'Leistungen'],
      ['kampagne', '/kampagne', 'Kampagne'],
      ['content', '/content', 'Content'],
      ['agenten', '/agenten', 'KI-Agenten'],
      ['bericht', '/bericht', 'Bericht'],
      ['abschluss', '/abschluss', 'Abschluss'],
    ].map(([k, path, label]) => (
      <a href={`/p/${p.pid}${path}`} class={p.on === k ? 'on' : ''}>
        {label}
      </a>
    ))}
  </div>
);

projects.get('/p/:pid', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const evals = await advanceProject(ctx, p.id);
  const offers = await listOffers(ctx, p.id);
  const history = (await ctx.db.prepare(`SELECT * FROM audit_log WHERE project_id=? ORDER BY at DESC LIMIT 25`).bind(p.id).all<any>()).results;
  const contacts = (await ctx.db.prepare(`SELECT * FROM contacts WHERE project_id=?`).bind(p.id).all<any>()).results;
  const STATE: Record<string, [string, any]> = { erledigt: ['erledigt', 'ok'], blockiert: ['wartet auf Vorschritt', undefined], frage: ['Angabe fehlt', 'warn'], freigabe: ['Freigabe offen', 'gold'], wartet_kunde: ['wartet auf Kunde', 'gold'], aufgabe: ['Aufgabe', 'warn'] };
  return page(
    c,
    p.name,
    'projekte',
    <>
      <Back href={`/kunden/${p.client_id}`} label={p.client.name} />
      <h1>{p.name}</h1>
      <p class="row">
        <Pill kind="gold">{PHASE[p.phase]}</Pill>
        {p.automation_paused ? <Pill kind="warn">Automatik pausiert</Pill> : <Pill kind="ok">Automatik aktiv</Pill>}
        {p.start_date ? <span class="small muted">Laufzeit {dateDe(p.start_date)} – {dateDe(p.end_date)}</span> : null}
      </p>
      <ProjectTabs pid={p.id} on="uebersicht" />
      {evals.filter((e) => e.card).map((e) => (
        <TaskCard c={{ ...e.card!, clientName: p.client.name }} />
      ))}
      <div class="card">
        <h3>Arbeitsschritte</h3>
        <table>
          <tbody>
            {evals.map((e) => (
              <tr>
                <td>{e.title}</td>
                <td class="num">
                  <Pill kind={STATE[e.state][1]}>{STATE[e.state][0]}</Pill>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.phase === 'vertrieb' || offers.length ? (
        <div class="card">
          <h3>Angebote</h3>
          {offers.map((o) => (
            <p class="small">
              <a href={`/p/${p.id}/angebot/${o.id}`}>
                Version {o.version}: {o.title}
              </a>{' '}
              <Pill kind={o.status === 'angenommen' ? 'ok' : undefined}>{o.status}</Pill>
            </p>
          ))}
          <a class="btn small ghost" href={`/p/${p.id}/angebot/neu`}>
            Neues Angebot
          </a>
        </div>
      ) : null}
      <form method="post" action={`/p/${p.id}/einstellungen`} class="card stack">
        <h3>Projekteinstellungen</h3>
        <label>
          Name <input type="text" name="name" value={p.name} />
        </label>
        <label>
          Ziel <textarea name="goal">{p.goal ?? ''}</textarea>
        </label>
        <div class="grid2">
          <label>
            Start <input type="date" name="start_date" value={p.start_date ?? ''} />
          </label>
          <label>
            Ende <input type="date" name="end_date" value={p.end_date ?? ''} />
          </label>
        </div>
        <label>
          Weiterleitung freigegebener Anfragen
          <select name="handoff_mode">
            <option value="rueckruf" selected={p.handoff_mode === 'rueckruf'}>
              Rückrufbitte an den Kunden (Standard)
            </option>
            <option value="nummer_weitergeben" selected={p.handoff_mode === 'nummer_weitergeben'}>
              Interessent erhält die Nummer des Kunden und ruft selbst an
            </option>
          </select>
        </label>
        <label>
          Phase
          <select name="phase">
            {Object.entries(PHASE).map(([k, v]) => (
              <option value={k} selected={p.phase === k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <button class="btn small">Speichern</button>
      </form>
      <form method="post" action={`/p/${p.id}/pause`} class="card">
        <h3>Pausenschalter</h3>
        <p class="small muted">Stoppt alle automatischen Aktionen dieses Projekts: Budgetänderungen, Agenten-Versand und geplante Nachrichten. Anfragen landen weiter in deinem Posteingang.</p>
        <button class={`btn ${p.automation_paused ? 'gold' : 'danger'}`} name="paused" value={p.automation_paused ? '0' : '1'}>
          {p.automation_paused ? 'Automatik fortsetzen' : 'Alles pausieren'}
        </button>
      </form>
      <details>
        <summary>Ansprechpartner ({contacts.length})</summary>
        {contacts.map((k) => (
          <p class="small">
            <b>{k.name}</b> {k.role ? `(${k.role})` : ''} {k.phone ?? ''} {k.email ?? ''}
          </p>
        ))}
        <form method="post" action={`/p/${p.id}/kontakt`} class="stack">
          <div class="grid2">
            <input type="text" name="name" placeholder="Name" required />
            <input type="text" name="role" placeholder="Rolle" />
            <input type="tel" name="phone" placeholder="Telefon" />
            <input type="email" name="email" placeholder="E-Mail" />
          </div>
          <button class="btn small ghost">Hinzufügen</button>
        </form>
      </details>
      <details>
        <summary>Verlauf</summary>
        <div class="timeline">
          {history.map((h) => (
            <div>
              <span class="tiny muted">
                {dateDe(h.at, true)} · {h.actor}
              </span>
              <br />
              {h.action.replace(/_/g, ' ')}
            </div>
          ))}
        </div>
      </details>
    </>,
  );
});

projects.post('/p/:pid/einstellungen', (c) =>
  act(c, async () => {
    const f = await form(c);
    await updateProject(ctxOf(c), c.req.param('pid'), { name: str(f.name), goal: str(f.goal) || null, start_date: str(f.start_date) || null, end_date: str(f.end_date) || null, handoff_mode: str(f.handoff_mode) as any, phase: str(f.phase) as any });
    return done(c, `/p/${c.req.param('pid')}`, 'Gespeichert.');
  }),
);

projects.post('/p/:pid/pause', async (c) => {
  const f = await form(c);
  const paused = str(f.paused) === '1';
  await setAutomationPaused(ctxOf(c), c.req.param('pid'), paused);
  return done(c, `/p/${c.req.param('pid')}`, paused ? 'Alle automatischen Aktionen sind pausiert.' : 'Automatik läuft wieder.');
});

projects.post('/p/:pid/kontakt', async (c) => {
  const ctx = ctxOf(c);
  const f = await form(c);
  await ctx.db.prepare(`INSERT INTO contacts (id, project_id, name, role, email, phone) VALUES (?,?,?,?,?,?)`).bind(crypto.randomUUID(), c.req.param('pid'), str(f.name), str(f.role) || null, str(f.email) || null, str(f.phone) || null).run();
  return done(c, `/p/${c.req.param('pid')}`, 'Ansprechpartner gespeichert.');
});

projects.post('/p/:pid/schritt/:key/freigeben', (c) =>
  act(c, async () => {
    await approveStep(ctxOf(c), c.req.param('pid'), c.req.param('key'));
    return done(c, c.req.param('key').startsWith('kampagne') ? `/p/${c.req.param('pid')}/kampagne` : `/p/${c.req.param('pid')}`, 'Freigegeben.');
  }),
);

// ---------------- Briefing ----------------

projects.get('/p/:pid/briefing', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const facts = await getFacts(ctx, p.id);
  const notes = await listNotes(ctx, p.id);
  const step = await getStep(ctx, p.id, 'vertrieb.briefing');
  const draft = parseJson<any>(step?.output ?? null, null);
  const relevant = FACTS.filter((d) => facts[d.key] || !d.agency);
  return page(
    c,
    'Briefing',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Briefing</h1>
      <ProjectTabs pid={p.id} on="briefing" />
      {draft && step?.status === 'freigabe' ? (
        <div class="card hero">
          <h3>Entwurf aus deiner Gesprächsnotiz</h3>
          <p class="small">{draft.summary}</p>
          {draft.services?.length ? (
            <>
              <b class="small">Erkannte Leistungen</b>
              <ul class="small">
                {draft.services.map((s: any) => (
                  <li>
                    {SERVICES.find((x) => x.code === s.code)?.name} <span class="muted">– „{s.evidence}“</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <b class="small">Offene Fragen</b>
          <ul class="small">
            {draft.openQuestions.map((q: string) => (
              <li>{q}</li>
            ))}
          </ul>
          <p class="small muted">Vorschläge unten sind markiert und gelten erst nach deiner Bestätigung.</p>
          <form method="post" action={`/p/${p.id}/schritt/vertrieb.briefing/freigeben`}>
            <button class="btn gold">Briefing geprüft</button>
          </form>
        </div>
      ) : null}
      <div class="card">
        <h3>Angaben</h3>
        <table>
          <tbody>
            {relevant.map((d) => {
              const fa = facts[d.key];
              return (
                <tr>
                  <td>
                    <b class="small">{d.label}</b>
                    <div class="small">{fa ? (fa.status === 'vorschlag' ? <span class="muted">Vorschlag: {suggestionsFor(facts, d.key).options.join(' / ')}</span> : fa.status === 'uebersprungen' ? <span class="muted">bewusst übersprungen</span> : factText(fa.value)) : <span class="muted">fehlt</span>}</div>
                  </td>
                  <td class="num">
                    {fa?.status === 'bestaetigt' ? <Pill kind="ok">bestätigt</Pill> : fa?.status === 'vorschlag' ? <Pill kind="gold">zu prüfen</Pill> : fa?.status === 'uebersprungen' ? <Pill>übersprungen</Pill> : <Pill kind="warn">offen</Pill>}
                    <br />
                    <a class="small" href={`/p/${p.id}/frage/${encodeURIComponent(d.key)}`}>
                      {fa?.status === 'bestaetigt' ? 'ändern' : 'beantworten'}
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <a class="btn small ghost" href={`/p/${p.id}/kundenanfrage`}>
          Offene Punkte beim Kunden anfragen
        </a>
      </div>
      <form method="post" action={`/p/${p.id}/notiz`} class="card stack" id="notiz">
        <h3>Gesprächsnotiz</h3>
        <textarea name="body" rows={6} placeholder="Stichpunkte aus dem Gespräch: Ziele, Leistungen, Budget, Region, Besonderheiten …"></textarea>
        <button class="btn">Notiz speichern {p.phase === 'vertrieb' ? 'und Briefing erstellen' : ''}</button>
      </form>
      {notes.map((n) => (
        <details>
          <summary>
            Notiz vom {dateDe(n.created_at, true)}
          </summary>
          <pre class="msg">{n.body}</pre>
        </details>
      ))}
    </>,
  );
});

projects.post('/p/:pid/notiz', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const f = await form(c);
    if (!str(f.body)) throw new UserError('Die Notiz ist leer.');
    await addNote(ctx, pid, str(f.body));
    // Neue Notiz -> Briefing neu erstellen (Vorschläge, nie Bestätigungen)
    const st = await getStep(ctx, pid, 'vertrieb.briefing');
    if (st && st.status !== 'erledigt') await resetStep(ctx, pid, 'vertrieb.briefing');
    await advanceProject(ctx, pid);
    return done(c, `/p/${pid}/briefing`, 'Notiz gespeichert.');
  }),
);

// ---------------- Gezielte Frage ----------------

projects.get('/p/:pid/frage/:key', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  const key = decodeURIComponent(c.req.param('key'));
  const d = factDef(key);
  if (!p || !d) return c.notFound();
  const facts = await getFacts(ctx, p.id);
  const cur = facts[key];
  const sugg = suggestionsFor(facts, key);
  const opts = [...new Set([...sugg.options, ...(d.options ?? [])])];
  const curVal = cur?.status === 'bestaetigt' ? cur.value : null;
  const names = { clientName: p.client.name, contactName: p.contactName };
  return page(
    c,
    'Frage',
    'heute',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <div class="card hero">
        <div class="eyebrow">{p.client.name} · {d.label}</div>
        <h2>{d.question(names)}</h2>
        <p class="why">Wofür: {d.why}</p>
        {sugg.note ? <p class="small">Hinweis: {sugg.note}</p> : null}
        {cur?.status === 'vorschlag' ? <p class="small"><Pill kind="gold">Vorschlag</Pill> {sugg.options.join(' / ')} – bitte bestätigen oder ändern.</p> : null}
        <form method="post" action={`/p/${p.id}/frage/${encodeURIComponent(key)}`} class="stack">
          {d.type === 'choice' ? (
            <>
              {opts.map((o) => (
                <label class="opt">
                  <input type="radio" name="value" value={o} checked={curVal === o || (!curVal && sugg.options[0] === o)} /> {o}
                </label>
              ))}
              {d.allowOther ? <input type="text" name="other" placeholder="Andere Antwort (frei)" value={curVal && !opts.includes(curVal) ? curVal : ''} /> : null}
            </>
          ) : d.type === 'multi' ? (
            <>
              {opts.map((o) => (
                <label class="opt">
                  <input type="checkbox" name="value[]" value={o} checked={Array.isArray(curVal) && curVal.includes(o)} /> {o}
                </label>
              ))}
              {d.allowOther ? <input type="text" name="other" placeholder="Weitere (frei, mit Komma getrennt)" /> : null}
            </>
          ) : d.type === 'money' ? (
            <>
              <input type="text" inputmode="decimal" name="value" placeholder="Betrag in €" value={curVal?.cents ? String(curVal.cents / 100).replace('.', ',') : sugg.options[0]?.replace(/[^\d.,]/g, '') ?? ''} />
            </>
          ) : d.type === 'daterange' ? (
            <div class="grid2">
              <label>
                Von <input type="date" name="from" value={curVal?.from ?? ''} required />
              </label>
              <label>
                Bis <input type="date" name="to" value={curVal?.to ?? ''} required />
              </label>
            </div>
          ) : d.type === 'textarea' ? (
            <textarea name="value">{curVal ?? ''}</textarea>
          ) : (
            <>
              {opts.map((o) => (
                <label class="opt">
                  <input type="radio" name="value" value={o} checked={curVal === o} /> {o}
                </label>
              ))}
              <input type="text" name={opts.length ? 'other' : 'value'} placeholder={opts.length ? 'Oder frei eingeben' : 'Antwort'} value={curVal && !opts.includes(curVal) ? String(curVal) : ''} />
            </>
          )}
          <button class="btn gold">Bestätigen und weiter</button>
        </form>
        <div class="row" style="margin-top:10px">
          {d.optional ? (
            <form method="post" action={`/p/${p.id}/frage/${encodeURIComponent(key)}`}>
              <input type="hidden" name="skip" value="1" />
              <button class="btn ghost small">Bewusst überspringen</button>
            </form>
          ) : null}
          {d.clientAsk && !d.agency ? (
            <a class="btn ghost small" href={`/p/${p.id}/kundenanfrage?keys=${encodeURIComponent(key)}`}>
              Bei {p.contactName} anfragen
            </a>
          ) : null}
        </div>
      </div>
    </>,
  );
});

export async function answerFact(c: C, pid: string, key: string, f: Record<string, any>) {
  const ctx = ctxOf(c);
  const d = factDef(key)!;
  const before = nowIso(ctx);
  if (str(f.skip) === '1') {
    if (!d.optional) throw new UserError('Diese Angabe ist nicht optional.');
    await setFact(ctx, pid, key, null, 'uebersprungen', 'inhaber');
  } else {
    let value: unknown;
    if (d.type === 'multi') value = [...arr(f.value), ...str(f.other).split(',').map((s) => s.trim()).filter(Boolean)];
    else if (d.type === 'money') {
      const cents = parseEuro(str(f.value));
      if (cents == null || cents <= 0) throw new UserError('Bitte einen gültigen Betrag eingeben, z. B. 1.000 oder 1000,00.');
      value = { cents };
    } else if (d.type === 'daterange') {
      if (!str(f.from) || !str(f.to) || str(f.to) < str(f.from)) throw new UserError('Bitte einen gültigen Zeitraum wählen.');
      value = { from: str(f.from), to: str(f.to) };
    } else value = str(f.other) || str(f.value);
    if (value == null || value === '' || (Array.isArray(value) && !value.length && !d.optional)) throw new UserError('Bitte eine Antwort angeben oder auswählen.');
    await setFact(ctx, pid, key, value, 'bestaetigt', 'inhaber');
  }
  // Schritte, die diese Angabe nutzen, neu erzeugen – freigegebene Starts bleiben unberührt
  for (const s of STEPS) if (s.needs.some((n) => 'fact' in n && n.fact === key)) {
    const st = await getStep(ctx, pid, s.key);
    if (st && st.status !== 'offen' && st.status !== 'wartet_kunde') await resetStep(ctx, pid, s.key);
  }
  await advanceProject(ctx, pid);
  const did = (await ctx.db.prepare(`SELECT action, detail FROM audit_log WHERE project_id=? AND actor='app' AND at>=? AND action='schritt_ausgefuehrt'`).bind(pid, before).all<any>()).results;
  return did.map((x) => parseJson<any>(x.detail, {}).title).filter(Boolean);
}

projects.post('/p/:pid/frage/:key', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const key = decodeURIComponent(c.req.param('key'));
    if (!factDef(key)) return c.notFound();
    const did = await answerFact(c, pid, key, await form(c));
    return c.redirect(`/p/${pid}/weiter?ok=${encodeURIComponent(did.length ? `Gespeichert. Erledigt: ${did.join(', ')}.` : 'Gespeichert.')}`, 303);
  }),
);

/** Nach einer Antwort direkt zur nächsten Aufgabe desselben Projekts */
projects.get('/p/:pid/weiter', async (c) => {
  const ctx = ctxOf(c);
  const pid = c.req.param('pid');
  const evals = await advanceProject(ctx, pid);
  const next = evals.map((e) => e.card).filter((x) => x && x.kind !== 'wartet').sort((a, b) => a!.priority - b!.priority)[0];
  const ok = c.req.query('ok') ?? '';
  return c.redirect(`${next ? next.action.href : `/p/${pid}`}${next?.action.href.includes('?') ? '&' : '?'}ok=${encodeURIComponent(ok)}`, 303);
});

// ---------------- Kundenanfrage mit Wiedervorlage ----------------

projects.get('/p/:pid/kundenanfrage', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const keys = (c.req.query('keys') ?? '').split(',').filter(Boolean);
  const d = await draftClientRequest(ctx, p.id, keys.length ? keys : undefined);
  const all = keys.length ? await draftClientRequest(ctx, p.id) : d;
  return page(
    c,
    'Beim Kunden anfragen',
    'heute',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Bei {p.contactName} anfragen</h1>
      {d.items.length ? (
        <form method="post" action={`/p/${p.id}/kundenanfrage`} class="card stack">
          <p class="small muted">Die Nachricht enthält nur offene Punkte. Du kannst sie frei bearbeiten. {d.needsUpload ? 'Ein zeitlich begrenzter Upload-Link wird beim Speichern eingesetzt.' : ''}</p>
          {all.items.map((i) => (
            <label class="opt">
              <input type="checkbox" name="keys[]" value={i.key} checked={d.items.some((x) => x.key === i.key)} /> {i.label}
            </label>
          ))}
          <label>
            Nachricht
            <textarea name="message" rows={12}>{d.message}</textarea>
          </label>
          <div class="grid2">
            <label>
              Weg
              <select name="channel">
                <option value="whatsapp">WhatsApp (selbst teilen)</option>
                <option value="email">E-Mail (selbst senden)</option>
                <option value="manuell">Telefon/persönlich</option>
              </select>
            </label>
            <label>
              Wiedervorlage in
              <select name="days">
                <option value="2">2 Tagen</option>
                <option value="3" selected>
                  3 Tagen
                </option>
                <option value="7">1 Woche</option>
              </select>
            </label>
          </div>
          <button class="btn gold">Als „Beim Kunden angefragt“ speichern</button>
          <p class="tiny muted">Die App versendet nichts selbst. Du teilst die Nachricht im nächsten Schritt; unabhängige Arbeiten laufen weiter.</p>
        </form>
      ) : (
        <div class="card">Für diesen Kunden sind aktuell keine Punkte offen, die er beantworten kann.</div>
      )}
    </>,
  );
});

projects.post('/p/:pid/kundenanfrage', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const f = await form(c);
    const keys = arr(f.keys);
    const d = await draftClientRequest(ctx, pid);
    const items = d.items.filter((i) => keys.includes(i.key));
    const r = await createClientRequest(ctx, pid, { items, message: str(f.message), channel: str(f.channel), followUpDays: Number(str(f.days)) || 3 });
    return done(c, `/p/${pid}/kundenanfrage/${r.id}`, 'Gespeichert. Wiedervorlage ist gesetzt.');
  }),
);

projects.get('/p/:pid/kundenanfrage/:rid', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  const r = await getClientRequest(ctx, c.req.param('pid'), c.req.param('rid'));
  if (!p || !r) return c.notFound();
  const items = parseJson<{ key: string; label: string }[]>(r.items, []);
  const facts = await getFacts(ctx, p.id);
  const text = encodeURIComponent(r.message);
  const phone = (p.client.phone ?? '').replace(/[^\d+]/g, '').replace(/^0(?=\d)/, '+49').replace(/^\+/, '');
  return page(
    c,
    'Kundenanfrage',
    'heute',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Anfrage an {p.contactName}</h1>
      <p>
        <Pill kind={r.status === 'offen' ? 'gold' : 'ok'}>{r.status}</Pill> <span class="small muted">angefragt {dateDe(r.created_at, true)} · Wiedervorlage {dateDe(r.follow_up_at)}</span>
      </p>
      <pre class="msg">{r.message}</pre>
      {r.status === 'offen' ? (
        <div class="row">
          {r.channel === 'whatsapp' ? (
            <a class="btn" href={`https://wa.me/${phone}?text=${text}`}>
              In WhatsApp teilen
            </a>
          ) : r.channel === 'email' ? (
            <a class="btn" href={`mailto:${p.client.email ?? ''}?subject=${encodeURIComponent('Kurze Rückfrage')}&body=${text}`}>
              E-Mail öffnen
            </a>
          ) : null}
        </div>
      ) : null}
      <div class="card">
        <h3>Antworten eintragen</h3>
        <p class="small muted">Sobald alle Punkte vorliegen, setzt die App genau an dieser Stelle fort.</p>
        {items.map((i) => (
          <p class="small">
            {i.key.startsWith('asset:') ? (
              <>
                {ASSET_NEEDS[i.key.slice(6)]?.label}: <a href={`/p/${p.id}/dateien?bedarf=${i.key.slice(6)}`}>Dateien hochladen</a>
              </>
            ) : (
              <>
                {factDef(i.key)?.label}: {factSatisfied(facts, i.key) ? <Pill kind="ok">liegt vor</Pill> : <a href={`/p/${p.id}/frage/${encodeURIComponent(i.key)}`}>Antwort eintragen</a>}
              </>
            )}
          </p>
        ))}
      </div>
      {r.status === 'offen' ? (
        <div class="row">
          <form method="post" action={`/p/${p.id}/kundenanfrage/${r.id}/verschieben`}>
            <button class="btn ghost small">Wiedervorlage +3 Tage</button>
          </form>
          <form method="post" action={`/p/${p.id}/kundenanfrage/${r.id}/abbrechen`}>
            <button class="btn ghost small">Anfrage zurückziehen</button>
          </form>
        </div>
      ) : null}
    </>,
  );
});

projects.post('/p/:pid/kundenanfrage/:rid/verschieben', async (c) => {
  await snoozeFollowUp(ctxOf(c), c.req.param('pid'), c.req.param('rid'), 3);
  return done(c, `/p/${c.req.param('pid')}/kundenanfrage/${c.req.param('rid')}`, 'Wiedervorlage verschoben.');
});
projects.post('/p/:pid/kundenanfrage/:rid/abbrechen', async (c) => {
  await cancelClientRequest(ctxOf(c), c.req.param('pid'), c.req.param('rid'));
  return done(c, `/p/${c.req.param('pid')}`, 'Anfrage zurückgezogen. Die Punkte erscheinen wieder als offene Fragen.');
});

// ---------------- Dateien & Unterlagen ----------------

projects.get('/p/:pid/dateien', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const assets = await listAssets(ctx, p.id);
  const docs = await listDocRequests(ctx, p.id);
  const need = c.req.query('bedarf');
  const nd = need ? ASSET_NEEDS[need] : null;
  const links = (await ctx.db.prepare(`SELECT * FROM upload_links WHERE project_id=? ORDER BY created_at DESC LIMIT 5`).bind(p.id).all<any>()).results;
  const DS: Record<string, any> = { fehlt: 'warn', angefragt: 'gold', eingegangen: undefined, freigegeben: 'ok', uebersprungen: undefined };
  return page(
    c,
    'Unterlagen',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Unterlagen &amp; Dateien</h1>
      <ProjectTabs pid={p.id} on="dateien" />
      <form method="post" action={`/p/${p.id}/dateien`} enctype="multipart/form-data" class={`card stack ${nd ? 'hero' : ''}`}>
        <h3>{nd ? nd.question({ contactName: p.contactName }) : 'Dateien hochladen'}</h3>
        {nd ? <p class="why">Wofür: {nd.why}</p> : null}
        <input type="file" name="files[]" multiple accept="image/*,application/pdf,.docx,.txt" required />
        <label>
          Art
          <select name="kind">
            {[['foto', 'Foto'], ['logo', 'Logo'], ['leistungsbeschreibung', 'Leistungsbeschreibung'], ['freigabe', 'Freigabe'], ['vertrag', 'Vertrag'], ['beleg', 'Beleg / Eingangsrechnung'], ['unterlage', 'Unterlage'], ['sonstiges', 'Sonstiges']].map(([k, v]) => (
              <option value={k} selected={(nd?.kind ?? 'foto') === k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Motiv <span class="muted">(für Fotos, optional)</span>
          <select name="motiv">
            <option value="">–</option>
            <option value="aussen">Außenansicht</option>
            <option value="innen">Innenraum</option>
            <option value="detail">Detail</option>
            <option value="person">Person/Porträt</option>
            <option value="plan">Plan/Grafik</option>
          </select>
        </label>
        <fieldset class="stack" style="border:0;padding:0">
          <b class="small">Freigegeben für</b>
          <label class="opt">
            <input type="checkbox" name="usage[]" value="meta_ads" checked={!!nd} /> Meta-Werbung (Facebook/Instagram) – Bildrechte liegen vor
          </label>
          <label class="opt">
            <input type="checkbox" name="usage[]" value="google_ads" /> Google-Werbung
          </label>
          <label class="opt">
            <input type="checkbox" name="usage[]" value="website" /> Website/Landingpage
          </label>
          <label class="opt">
            <input type="checkbox" name="usage[]" value="social" /> Social-Media-Beiträge
          </label>
        </fieldset>
        <button class="btn gold">Hochladen</button>
        <p class="tiny muted">Ohne Haken wird ein Bild nicht für Werbung verwendet. Die App verändert Bilder nicht, sie werden nur zugeschnitten.</p>
      </form>

      <div class="card">
        <h3>Checkliste</h3>
        {docs.length ? (
          <table>
            <tbody>
              {docs.map((d) => (
                <tr>
                  <td>
                    {d.label}
                    {d.context !== 'agentur' ? <div class="tiny muted">Auftrag {d.context.slice(8)}</div> : null}
                  </td>
                  <td class="num">
                    <Pill kind={DS[d.status]}>{d.status}</Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="muted small">Noch keine Unterlagen angefordert. Sie entstehen aus den gebuchten Leistungen.</p>
        )}
        <form method="post" action={`/p/${p.id}/uploadlink`} class="row" style="margin-top:10px">
          <button class="btn small ghost">Upload-Link für offene Unterlagen erstellen</button>
        </form>
        {links.length ? (
          <p class="tiny muted">
            Letzte Links: {links.map((l) => `${dateDe(l.created_at)} (gültig bis ${dateDe(l.expires_at)}${l.revoked ? ', gesperrt' : ''}, ${l.used_files} Dateien)`).join(' · ')}
          </p>
        ) : null}
      </div>

      <h2>Dateien ({assets.length})</h2>
      {assets.map((a) => {
        const u = parseJson<Record<string, boolean>>(a.usage_rights, {});
        const m = parseJson<any>(a.meta, {});
        return (
          <div class="card">
            <div class="row" style="align-items:flex-start">
              {a.content_type.startsWith('image/') ? <img src={`/datei/${p.id}/${a.id}`} alt="" style="width:84px;height:84px;object-fit:cover;border-radius:8px" /> : <div class="pill">{a.content_type.split('/')[1]}</div>}
              <div style="flex:1">
                <b class="small">{a.title}</b> <span class="tiny muted">v{a.version}</span>
                <div class="tiny muted">
                  {a.kind} · {Math.round(a.size / 1024)} KB · {a.uploaded_by} · {dateDe(a.created_at, true)}
                  {m.width ? ` · ${m.width}×${m.height}` : ''}
                </div>
                <div class="row" style="margin-top:4px">
                  <Pill kind={a.status === 'freigegeben' ? 'ok' : a.status === 'unklar' ? 'warn' : undefined}>{a.status}</Pill>
                  {u.meta_ads ? <Pill kind="gold">Meta</Pill> : null}
                  {u.google_ads ? <Pill kind="gold">Google</Pill> : null}
                  {u.website ? <Pill>Website</Pill> : null}
                  {u.social ? <Pill>Social</Pill> : null}
                </div>
              </div>
            </div>
            <details style="margin-top:8px">
              <summary class="small">Freigabe ändern</summary>
              <form method="post" action={`/p/${p.id}/dateien/${a.id}`} class="stack">
                {[['meta_ads', 'Meta-Werbung'], ['google_ads', 'Google-Werbung'], ['website', 'Website'], ['social', 'Social Media']].map(([k, v]) => (
                  <label class="opt">
                    <input type="checkbox" name="usage[]" value={k} checked={!!u[k]} /> {v}
                  </label>
                ))}
                <select name="status">
                  {['eingegangen', 'geprueft', 'freigegeben', 'abgelehnt', 'unklar'].map((s) => (
                    <option value={s} selected={a.status === s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select name="motiv">
                  <option value="">Motiv –</option>
                  {[['aussen', 'Außenansicht'], ['innen', 'Innenraum'], ['detail', 'Detail'], ['person', 'Person'], ['plan', 'Plan']].map(([k, v]) => (
                    <option value={k} selected={m.motiv === k}>
                      {v}
                    </option>
                  ))}
                </select>
                <button class="btn small">Speichern</button>
              </form>
            </details>
          </div>
        );
      })}
    </>,
  );
});

projects.post('/p/:pid/dateien', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const f = await form(c);
    const files = (Array.isArray(f.files) ? f.files : [f.files]).filter((x): x is File => x instanceof File && x.size > 0);
    if (!files.length) throw new UserError('Bitte mindestens eine Datei auswählen.');
    const usage = Object.fromEntries(arr(f.usage).map((u) => [u, true]));
    const kind = str(f.kind) || 'foto';
    const anyUsage = Object.keys(usage).length > 0;
    for (const file of files)
      await storeAsset(ctx, pid, { name: file.name, type: file.type, data: await file.arrayBuffer() }, { kind, uploadedBy: 'inhaber', usage, status: kind === 'foto' && anyUsage ? 'freigegeben' : 'eingegangen', meta: str(f.motiv) ? { motiv: str(f.motiv) } : {} });
    const before = nowIso(ctx);
    await advanceProject(ctx, pid);
    const did = (await ctx.db.prepare(`SELECT detail FROM audit_log WHERE project_id=? AND actor='app' AND action='schritt_ausgefuehrt' AND at>=?`).bind(pid, before).all<any>()).results.map((x) => parseJson<any>(x.detail, {}).title);
    return c.redirect(`/p/${pid}/weiter?ok=${encodeURIComponent(`${files.length} Datei(en) gespeichert.${did.length ? ' Erledigt: ' + did.join(', ') + '.' : ''}`)}`, 303);
  }),
);

projects.post('/p/:pid/dateien/:aid', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const f = await form(c);
    const usage = Object.fromEntries(['meta_ads', 'google_ads', 'website', 'social'].map((k) => [k, arr(f.usage).includes(k)]));
    await setAssetRights(ctx, c.req.param('pid'), c.req.param('aid'), usage, str(f.status), str(f.motiv) ? { motiv: str(f.motiv) } : undefined);
    // Geänderte Freigaben können die Motivauswahl betreffen
    const st = await getStep(ctx, c.req.param('pid'), 'kampagne.motive');
    if (st && st.status !== 'erledigt') await resetStep(ctx, c.req.param('pid'), 'kampagne.motive');
    await advanceProject(ctx, c.req.param('pid'));
    return done(c, `/p/${c.req.param('pid')}/dateien`, 'Freigabe gespeichert.');
  }),
);

projects.post('/p/:pid/uploadlink', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const docs = (await listDocRequests(ctx, pid)).filter((d) => ['fehlt', 'angefragt'].includes(d.status));
    if (!docs.length) throw new UserError('Es sind keine Unterlagen offen.');
    const l = await createUploadLink(ctx, pid, docs.map((d) => d.id), 7);
    return c.redirect(`/p/${pid}/dateien?ok=${encodeURIComponent('Link (7 Tage gültig): ' + l.url)}`, 303);
  }),
);

/** Private Dateien nur mit Anmeldung und nur innerhalb des Projekts */
projects.get('/datei/:pid/:aid', async (c) => {
  const ctx = ctxOf(c);
  const a = await getAsset(ctx, c.req.param('pid'), c.req.param('aid'));
  if (!a) return c.notFound();
  const obj = await ctx.files.get(a.r2_key);
  if (!obj) return c.notFound();
  return new Response(obj.body, { headers: { 'content-type': a.content_type, 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'content-disposition': a.content_type.startsWith('image/') ? 'inline' : `attachment; filename="${a.title.replace(/[^\w.\- ]/g, '_')}"` } });
});

// ---------------- Leistungen ----------------

projects.get('/p/:pid/leistungen', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const catalog = await listServices(ctx);
  const booked = new Map(p.services.map((s) => [s.service_code, s]));
  return page(
    c,
    'Leistungen',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Gebuchte Leistungen</h1>
      <ProjectTabs pid={p.id} on="leistungen" />
      <p class="small muted">Aus jeder gebuchten Leistung entstehen Arbeitsschritte, Unterlagenanforderungen und Abrechnungspositionen.</p>
      {catalog.map((s: any) => {
        const b = booked.get(s.code);
        return (
          <form method="post" action={`/p/${p.id}/leistungen`} class="card stack">
            <input type="hidden" name="code" value={s.code} />
            <div class="row" style="justify-content:space-between">
              <b>{s.name}</b>
              {b ? <Pill kind="ok">{b.status}</Pill> : <Pill>nicht gebucht</Pill>}
            </div>
            <div class="small muted">{s.description}</div>
            <div class="grid2">
              <label class="small">
                Einrichtung € <input type="text" inputmode="decimal" name="setup" value={b ? String(b.setup_cents / 100) : s.setup_cents ? String(s.setup_cents / 100) : ''} />
              </label>
              <label class="small">
                Monatlich € <input type="text" inputmode="decimal" name="monthly" value={b ? String(b.monthly_cents / 100) : s.monthly_cents ? String(s.monthly_cents / 100) : ''} />
              </label>
              {s.unit ? (
                <>
                  <label class="small">
                    Enthaltene {s.unit} <input type="number" name="included" value={b?.included_units ?? s.included_units ?? ''} />
                  </label>
                  <label class="small">
                    Mehrnutzung € je Einheit <input type="text" inputmode="decimal" name="overage" value={b?.overage_cents != null ? String(b.overage_cents / 100) : s.overage_cents != null ? String(s.overage_cents / 100) : ''} />
                  </label>
                </>
              ) : null}
            </div>
            <div class="row">
              <button class="btn small" name="action" value="buchen">
                {b ? 'Konditionen speichern' : 'Buchen'}
              </button>
              {s.code.startsWith('agent_') && !b ? (
                <button class="btn small ghost" name="action" value="test">
                  Als Test buchen
                </button>
              ) : null}
              {b ? (
                <button class="btn small ghost" name="action" value="beenden">
                  Beenden
                </button>
              ) : null}
            </div>
          </form>
        );
      })}
    </>,
  );
});

projects.post('/p/:pid/leistungen', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const f = await form(c);
    const code = str(f.code);
    if (str(f.action) === 'beenden') {
      await endService(ctx, pid, code);
      return done(c, `/p/${pid}/leistungen`, 'Leistung beendet.');
    }
    await bookService(ctx, pid, code, str(f.action) === 'test' ? 'test' : 'gebucht', {
      setup_cents: parseEuro(str(f.setup)) ?? 0,
      monthly_cents: parseEuro(str(f.monthly)) ?? 0,
      included_units: str(f.included) ? Number(str(f.included)) : null,
      overage_cents: parseEuro(str(f.overage)),
    });
    await advanceProject(ctx, pid);
    return done(c, `/p/${pid}/leistungen`, code.startsWith('agent_') ? 'Gebucht. Das Onboarding findest du unter KI-Agenten.' : 'Gespeichert.');
  }),
);

// ---------------- Angebote ----------------

projects.get('/p/:pid/angebot/neu', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const catalog = await listServices(ctx);
  const st = await getStep(ctx, p.id, 'vertrieb.briefing');
  const detected = new Set<string>((parseJson<any>(st?.output ?? null, {})?.services ?? []).map((s: any) => s.code));
  const facts = await getFacts(ctx, p.id);
  return page(
    c,
    'Angebot',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Angebotsentwurf</h1>
      <p class="small muted">Vorausgewählt sind die Leistungen aus dem Briefing. Preise kommen aus deinem Katalog oder deiner Eingabe – die App setzt keine Preise ein.</p>
      <form method="post" action={`/p/${p.id}/angebot/neu`} class="card stack">
        <label>
          Titel <input type="text" name="title" value={`Angebot für ${p.client.name}`} />
        </label>
        <label>
          Einleitung
          <textarea name="intro">{p.goal ? `Ziel: ${p.goal}` : facts['kampagne.gutachtenart']?.status === 'bestaetigt' ? `Ziel: mehr qualifizierte Anfragen für ${factText(facts['kampagne.gutachtenart'].value)}.` : ''}</textarea>
        </label>
        {catalog.map((s: any) => (
          <div style="border-top:1px solid var(--line);padding-top:8px">
            <label class="opt">
              <input type="checkbox" name="codes[]" value={s.code} checked={detected.has(s.code)} /> <b>{s.name}</b>
            </label>
            <div class="grid2" style="margin-top:6px">
              <input type="text" inputmode="decimal" name={`setup_${s.code}`} placeholder="Einrichtung €" value={s.setup_cents ? String(s.setup_cents / 100) : ''} />
              <input type="text" inputmode="decimal" name={`monthly_${s.code}`} placeholder="Monatlich €" value={s.monthly_cents ? String(s.monthly_cents / 100) : ''} />
            </div>
          </div>
        ))}
        <label>
          Laufzeit (Monate) <input type="number" name="months" value="6" min="1" />
        </label>
        <button class="btn gold">Entwurf speichern</button>
      </form>
    </>,
  );
});

projects.post('/p/:pid/angebot/neu', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const f = await form(c);
    const catalog = await listServices(ctx);
    const items: OfferItem[] = arr(f.codes).map((code) => {
      const s = catalog.find((x: any) => x.code === code);
      return { service_code: code, name: s.name, description: s.description, setup_cents: parseEuro(str(f[`setup_${code}`])) ?? 0, monthly_cents: parseEuro(str(f[`monthly_${code}`])) ?? 0, months: Number(str(f.months)) || 6 };
    });
    const oid = await createOffer(ctx, pid, { title: str(f.title), intro: str(f.intro), items, termMonths: Number(str(f.months)) || 6 });
    return done(c, `/p/${pid}/angebot/${oid}`, 'Angebotsentwurf gespeichert.');
  }),
);

projects.get('/p/:pid/angebot/:oid', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  const o = await getOffer(ctx, c.req.param('pid'), c.req.param('oid'));
  if (!p || !o) return c.notFound();
  const items: OfferItem[] = parseJson(o.items, []);
  const sums = offerSums(items, o.term_months);
  return page(
    c,
    'Angebot',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>
        {o.title} <span class="muted small">v{o.version}</span>
      </h1>
      <p>
        <Pill kind={o.status === 'angenommen' ? 'ok' : 'gold'}>{o.status}</Pill> <span class="small muted">gültig bis {dateDe(o.valid_until)}</span>
      </p>
      <div class="card">
        <p>{o.intro}</p>
        <table>
          <thead>
            <tr>
              <th>Leistung</th>
              <th class="num">Einmalig</th>
              <th class="num">Monatlich</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr>
                <td>{i.name}</td>
                <td class="num">{euro(i.setup_cents)}</td>
                <td class="num">{euro(i.monthly_cents)}</td>
              </tr>
            ))}
            <tr>
              <th>Summe netto</th>
              <th class="num">{euro(sums.setup)}</th>
              <th class="num">{euro(sums.monthly)}</th>
            </tr>
          </tbody>
        </table>
        <p class="small">
          Laufzeit {o.term_months} Monate · Gesamtwert {euro(sums.total)} netto
        </p>
      </div>
      <div class="row">
        <a class="btn" href={`/p/${p.id}/angebot/${o.id}/pdf`}>
          PDF ansehen
        </a>
        {o.status === 'entwurf' ? (
          <a class="btn ghost" href={`/p/${p.id}/angebot/neu`}>
            Neue Version
          </a>
        ) : null}
      </div>
      {o.status === 'entwurf' ? (
        <form method="post" action={`/p/${p.id}/angebot/${o.id}/versendet`} class="card stack" style="margin-top:12px">
          <h3>Versenden</h3>
          <p class="small muted">Lade das PDF herunter und sende es selbst (im Demomodus verschickt die App nichts). Danach hier als versendet markieren.</p>
          <select name="channel">
            <option>E-Mail</option>
            <option>WhatsApp</option>
            <option>persönlich</option>
          </select>
          <button class="btn gold">Als versendet markieren</button>
        </form>
      ) : null}
      {['entwurf', 'versendet'].includes(o.status) ? (
        <form method="post" action={`/p/${p.id}/angebot/${o.id}/annahme`} class="card stack" id="annahme" style="margin-top:12px">
          <h3>Annahme erfassen</h3>
          <div class="grid2">
            <label>
              Wann <input type="datetime-local" name="at" required />
            </label>
            <label>
              Wie
              <select name="via">
                <option value="E-Mail">per E-Mail</option>
                <option value="Unterschrift">Unterschrift</option>
                <option value="mündlich">mündlich/telefonisch</option>
                <option value="WhatsApp">per WhatsApp</option>
              </select>
            </label>
          </div>
          <input type="text" name="note" placeholder="Notiz, z. B. „Mail vom 12.12., 9:14 Uhr“" />
          <button class="btn gold">Angebot angenommen</button>
          <p class="tiny muted">Daraus entstehen: aktives Projekt, gebuchte Leistungen, Auftragsbestätigung (aus deiner Vorlage), Unterlagenanforderungen und der Abrechnungsplan.</p>
        </form>
      ) : null}
      {o.accepted_at ? (
        <p class="small">
          Angenommen am {dateDe(o.accepted_at, true)} per {o.accepted_via}
          {o.accepted_note ? ` · ${o.accepted_note}` : ''}
        </p>
      ) : null}
    </>,
  );
});

projects.get('/p/:pid/angebot/:oid/pdf', async (c) => {
  const pdf = await offerPdf(ctxOf(c), c.req.param('pid'), c.req.param('oid'));
  return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="angebot.pdf"' } });
});

projects.post('/p/:pid/angebot/:oid/versendet', (c) =>
  act(c, async () => {
    const f = await form(c);
    await markOfferSent(ctxOf(c), c.req.param('pid'), c.req.param('oid'), str(f.channel));
    return done(c, `/p/${c.req.param('pid')}`, 'Als versendet markiert. Die App erinnert dich an die Annahme.');
  }),
);

projects.post('/p/:pid/angebot/:oid/annahme', (c) =>
  act(c, async () => {
    const f = await form(c);
    const at = str(f.at);
    if (!at) throw new UserError('Bitte Zeitpunkt der Annahme angeben.');
    await acceptOffer(ctxOf(c), c.req.param('pid'), c.req.param('oid'), { at: new Date(at).toISOString(), via: str(f.via), note: str(f.note) || undefined });
    await advanceProject(ctxOf(c), c.req.param('pid'));
    return done(c, `/p/${c.req.param('pid')}`, 'Angenommen. Projekt, Auftragsbestätigung, Aufgaben und Abrechnungsplan sind angelegt.');
  }),
);

export { audit, saveStep };
