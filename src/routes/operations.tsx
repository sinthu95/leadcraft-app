/** @jsxImportSource hono/jsx */
/** Content-Kalender, Monatsbericht (Kunde/intern) und geführter Projektabschluss. */
import { act, ctxOf, done, form, page, router, str } from '../web';
import { dateDe, euro, parseEuro, parseJson, UserError } from '../lib/core';
import { Back, Pill } from '../ui/layout';
import { ProjectTabs } from './projects';
import { approvedImages, getProject } from '../domain/projects';
import {
  addExpense, addPost, addTime, approvePost, archiveProject, buildReport, closeoutAction, closeoutState, deletePost, listPosts, markPostPublished,
  parseReportPeriod, planContent, PLATFORMS, POST_STATUS, projectRange, reportPdf, updatePost, type Report,
} from '../domain/operations';

export const ops = router();

// ---------------- Content ----------------

ops.get('/p/:pid/content', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const posts = await listPosts(ctx, p.id);
  const images = await approvedImages(ctx, p.id, 'social');
  const edit = c.req.query('b');
  return page(
    c,
    'Content',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Redaktionskalender</h1>
      <ProjectTabs pid={p.id} on="content" />
      <div class="card">
        <p class="small muted">
          Es ist keine Social-Media-Schnittstelle verbunden. Freigegebene Beiträge erscheinen deshalb als fertiges Paket (Text plus Bild) zum manuellen Posten. „Veröffentlicht“ steht erst da, wenn du es bestätigst.
        </p>
        <div class="row">
          <form method="post" action={`/p/${p.id}/content/planen`}>
            <button class="btn small gold">4 Wochen vorbereiten</button>
          </form>
          <span class="small muted">{images.length} Bilder mit Social-Media-Freigabe</span>
        </div>
      </div>
      {posts.length === 0 ? <p class="muted">Noch keine Beiträge geplant.</p> : null}
      {posts.map((po) => {
        const img = images.find((i) => i.id === po.asset_id);
        const editing = edit === po.id;
        return (
          <div class="card" id={po.id}>
            <div class="eyebrow">
              {dateDe(po.scheduled_for)} · {PLATFORMS[po.platform] ?? po.platform} · <Pill kind={po.status === 'veroeffentlicht' ? 'ok' : po.status === 'manuell_bereit' ? 'gold' : undefined}>{POST_STATUS[po.status] ?? po.status}</Pill>
            </div>
            <b>{po.topic}</b>
            {editing ? (
              <form method="post" action={`/p/${p.id}/content/${po.id}`} class="stack">
                <label>
                  Thema <input name="topic" value={po.topic} />
                </label>
                <label>
                  Text <textarea name="body" rows={6}>{po.body}</textarea>
                </label>
                <label>
                  Termin <input type="date" name="date" value={(po.scheduled_for ?? '').slice(0, 10)} />
                </label>
                <label>
                  Bild
                  <select name="asset_id">
                    <option value="">ohne Bild</option>
                    {images.map((i) => (
                      <option value={i.id} selected={i.id === po.asset_id}>
                        {i.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button class="btn small">Speichern</button>
              </form>
            ) : (
              <>
                {po.body ? <pre class="msg">{po.body}</pre> : <p class="small muted">Nur Idee – Text fehlt noch. Ich schreibe keine Aussagen, die nicht bestätigt sind.</p>}
                {img ? <img src={`/datei/${p.id}/${img.id}`} alt="" style="max-width:160px;border-radius:8px" /> : null}
                <div class="row" style="margin-top:8px">
                  {po.status !== 'veroeffentlicht' ? (
                    <a class="btn small ghost" href={`/p/${p.id}/content?b=${po.id}#${po.id}`}>
                      Bearbeiten
                    </a>
                  ) : null}
                  {['entwurf'].includes(po.status) ? (
                    <form method="post" action={`/p/${p.id}/content/${po.id}/freigeben`}>
                      <button class="btn small">Freigeben</button>
                    </form>
                  ) : null}
                  {po.status === 'manuell_bereit' ? (
                    <>
                      {img ? (
                        <a class="btn small ghost" href={`/datei/${p.id}/${img.id}`} download>
                          Bild laden
                        </a>
                      ) : null}
                      <form method="post" action={`/p/${p.id}/content/${po.id}/veroeffentlicht`} class="row">
                        <input name="ref" placeholder="Link zum Beitrag (optional)" />
                        <button class="btn small">Ist veröffentlicht</button>
                      </form>
                    </>
                  ) : null}
                  {po.status === 'veroeffentlicht' && po.published_ref ? <span class="small muted">{po.published_ref}</span> : null}
                  {po.status !== 'veroeffentlicht' ? (
                    <form method="post" action={`/p/${p.id}/content/${po.id}/loeschen`}>
                      <button class="btn small ghost">Entfernen</button>
                    </form>
                  ) : null}
                </div>
              </>
            )}
          </div>
        );
      })}
      <details class="card">
        <summary>Eigenen Beitrag anlegen</summary>
        <form method="post" action={`/p/${p.id}/content/neu`} class="stack">
          <select name="platform">
            {Object.entries(PLATFORMS).map(([k, v]) => (
              <option value={k}>{v}</option>
            ))}
          </select>
          <input name="topic" placeholder="Thema" required />
          <textarea name="body" rows={4} placeholder="Text (leer lassen für eine Idee)" />
          <input type="date" name="date" required />
          <button class="btn small">Anlegen</button>
        </form>
      </details>
    </>,
  );
});

ops.post('/p/:pid/content/planen', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const n = await planContent(ctxOf(c), pid);
    return done(c, `/p/${pid}/content`, n ? `${n} Beiträge vorbereitet.` : 'Für diese Wochen gibt es schon Beiträge.');
  }),
);
ops.post('/p/:pid/content/neu', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    await addPost(ctxOf(c), pid, { platform: str(f.platform), topic: str(f.topic), body: str(f.body), scheduled_for: `${str(f.date)}T09:00:00.000Z` });
    return done(c, `/p/${pid}/content`, 'Beitrag angelegt.');
  }),
);
ops.post('/p/:pid/content/:id', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    await updatePost(ctxOf(c), pid, c.req.param('id'), { topic: str(f.topic), body: str(f.body), scheduled_for: `${str(f.date)}T09:00:00.000Z`, asset_id: str(f.asset_id) || null });
    return done(c, `/p/${pid}/content#${c.req.param('id')}`, 'Gespeichert. Nach Änderungen ist eine neue Freigabe nötig.');
  }),
);
ops.post('/p/:pid/content/:id/freigeben', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    await approvePost(ctxOf(c), pid, c.req.param('id'));
    return done(c, `/p/${pid}/content#${c.req.param('id')}`, 'Freigegeben. Text und Bild liegen zum manuellen Posten bereit.');
  }),
);
ops.post('/p/:pid/content/:id/veroeffentlicht', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    await markPostPublished(ctxOf(c), pid, c.req.param('id'), str(f.ref));
    return done(c, `/p/${pid}/content`, 'Als veröffentlicht vermerkt.');
  }),
);
ops.post('/p/:pid/content/:id/loeschen', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    await deletePost(ctxOf(c), pid, c.req.param('id'));
    return done(c, `/p/${pid}/content`, 'Beitrag entfernt.');
  }),
);

// ---------------- Bericht ----------------

const Kpi = (p: { label: string; value: string; sub?: string }) => (
  <div class="kpi">
    <b>{p.value}</b>
    <span>{p.label}</span>
    {p.sub ? <span class="tiny muted">{p.sub}</span> : null}
  </div>
);

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '–');

const ReportBody = (p: { r: Report; internal: boolean }) => {
  const r = p.r;
  return (
    <>
      <h3>Werbung</h3>
      <div class="kpis">
        <Kpi label="Mediabudget (zahlt Kunde direkt)" value={euro(r.media.spendCents)} />
        <Kpi label="Formulare" value={String(r.media.forms)} />
        <Kpi label="Qualifiziert" value={`${r.leads.qualified} von ${r.leads.total}`} sub={pct(r.leads.qualified, r.leads.total)} />
        <Kpi label="je qualifizierter Anfrage" value={r.cpqlCents != null ? euro(r.cpqlCents) : '–'} sub={r.leads.qualified < 5 ? 'kleine Fallzahl' : undefined} />
      </div>
      {r.creatives.length ? (
        <table>
          <tr>
            <th>Motiv</th>
            <th class="num">Ausgaben</th>
            <th class="num">Formulare</th>
            <th class="num">Qualifiziert</th>
          </tr>
          {r.creatives.map((c) => (
            <tr>
              <td>{c.label}</td>
              <td class="num">{euro(c.spend)}</td>
              <td class="num">{c.forms}</td>
              <td class="num">
                {c.qualified} ({pct(c.qualified, c.forms)})
              </td>
            </tr>
          ))}
        </table>
      ) : null}
      <h3>Anfragen und Ergebnisse</h3>
      <div class="kpis">
        <Kpi label="weitergeleitet" value={String(r.leads.handedOver)} />
        <Kpi label="offen bewertet" value={String(r.leads.open)} />
        <Kpi label="Aufträge gemeldet" value={String(r.leads.won)} />
        <Kpi label="Kundenumsatz aus vermittelten Aufträgen" value={euro(r.clientRevenueCents)} />
      </div>
      <p class="small muted">Content: {r.posts.published} veröffentlicht, {r.posts.ready} bereit, {r.posts.planned} geplant.</p>
      {r.decisions.length ? (
        <>
          <h3>Entscheidungen</h3>
          <ul class="small">
            {r.decisions.map((d) => (
              <li>
                {dateDe(d.at)}: {d.reason}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {p.internal ? (
        <div class="card" style="border-color:var(--gold)">
          <h3>Intern (nicht im Kundenbericht)</h3>
          <div class="kpis">
            <Kpi label="Agenturumsatz (Rechnungen netto)" value={euro(r.agencyRevenueCents)} />
            <Kpi label="davon Vermittlungshonorare" value={euro(r.agencyFeesFromLeadsCents)} />
            <Kpi label="Anbieterkosten und Ausgaben" value={euro(r.expensesCents)} />
            <Kpi label="Marge" value={euro(r.marginCents)} />
          </div>
          <p class="small">
            Arbeitszeit: {Math.floor(r.minutes / 60)} h {r.minutes % 60} min
            {r.minutes ? ` · Stundenwert ${euro(Math.round((r.marginCents / r.minutes) * 60))}` : ''}
          </p>
          {r.agentUsage.length ? (
            <table>
              <tr>
                <th>Agent</th>
                <th class="num">Menge</th>
                <th class="num">Kosten</th>
                <th>Prüfung</th>
              </tr>
              {r.agentUsage.map((a) => (
                <tr>
                  <td>{a.type}</td>
                  <td class="num">{Math.round(a.quantity)}</td>
                  <td class="num">{euro(a.costCents)}</td>
                  <td>{a.missing ? <Pill kind="warn">{a.missing} ohne Messwert</Pill> : 'ok'}</td>
                </tr>
              ))}
            </table>
          ) : null}
          <p class="tiny muted">Mediabudget, Kundenumsatz und Agenturumsatz sind getrennte Größen und werden nie addiert.</p>
        </div>
      ) : null}
    </>
  );
};

ops.get('/p/:pid/bericht', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const per = parseReportPeriod(c.req.query('monat'), ctx);
  const r = await buildReport(ctx, p.id, per);
  const view = c.req.query('ansicht') === 'kunde' ? 'kunde' : 'intern';
  const b = parseJson<any>(p.client.branding, {});
  return page(
    c,
    'Bericht',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Monatsbericht {per.label}</h1>
      <ProjectTabs pid={p.id} on="bericht" />
      <form method="get" class="row">
        <input type="month" name="monat" value={per.key} />
        <select name="ansicht">
          <option value="intern" selected={view === 'intern'}>
            Interne Ansicht
          </option>
          <option value="kunde" selected={view === 'kunde'}>
            Kundenansicht
          </option>
        </select>
        <button class="btn small ghost">Anzeigen</button>
        <a class="btn small" href={`/p/${p.id}/bericht.pdf?monat=${per.key}`}>
          Kundenbericht als PDF
        </a>
      </form>
      {view === 'kunde' ? (
        <div class="card" style={`border-top:4px solid ${b.primary ?? 'var(--gold)'}`}>
          <div class="eyebrow" style={`color:${b.accent ?? 'inherit'}`}>
            {p.client.name} · Monatsbericht
          </div>
          <ReportBody r={r} internal={false} />
        </div>
      ) : (
        <ReportBody r={r} internal={true} />
      )}
      <div class="grid2">
        <form method="post" action={`/p/${p.id}/zeit`} class="card stack">
          <h3>Arbeitszeit erfassen</h3>
          <input type="number" name="min" min="1" placeholder="Minuten" required />
          <input name="desc" placeholder="Wofür?" />
          <button class="btn small">Speichern</button>
        </form>
        <form method="post" action={`/p/${p.id}/ausgabe`} class="card stack">
          <h3>Ausgabe erfassen</h3>
          <select name="cat">
            <option value="anbieter">Anbietergebühr</option>
            <option value="werkzeug">Werkzeug</option>
            <option value="fremdleistung">Fremdleistung</option>
            <option value="sonstiges">Sonstiges</option>
          </select>
          <input name="desc" placeholder="Beschreibung" required />
          <input name="betrag" placeholder="Betrag in €" required />
          <button class="btn small">Speichern</button>
        </form>
      </div>
    </>,
  );
});

ops.get('/p/:pid/bericht.pdf', async (c) => {
  const ctx = ctxOf(c);
  const pid = c.req.param('pid');
  if (!(await getProject(ctx, pid))) return c.notFound();
  const gesamt = c.req.query('gesamt') === '1';
  const range = gesamt ? await projectRange(ctx, pid) : parseReportPeriod(c.req.query('monat'), ctx);
  const r = await buildReport(ctx, pid, range);
  const pdf = await reportPdf(ctx, pid, r, gesamt ? 'Abschlussbericht' : 'Monatsbericht');
  return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${gesamt ? 'abschlussbericht' : 'bericht'}.pdf"` } });
});

ops.post('/p/:pid/zeit', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    await addTime(ctxOf(c), pid, Number(str(f.min)), str(f.desc));
    return done(c, `/p/${pid}/bericht`, 'Zeit erfasst.');
  }),
);
ops.post('/p/:pid/ausgabe', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    const cents = parseEuro(str(f.betrag));
    if (cents == null) throw new UserError('Betrag nicht lesbar.');
    await addExpense(ctxOf(c), pid, { category: str(f.cat), description: str(f.desc), amountCents: cents });
    return done(c, `/p/${pid}/bericht`, 'Ausgabe erfasst.');
  }),
);

// ---------------- Abschluss ----------------

ops.get('/p/:pid/abschluss', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const st = await closeoutState(ctx, p.id);
  return page(
    c,
    'Projektabschluss',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Projektabschluss</h1>
      <ProjectTabs pid={p.id} on="abschluss" />
      {p.phase === 'archiviert' ? <div class="flash">Projekt ist archiviert. Zahlungen für offene Rechnungen können weiter erfasst werden.</div> : null}
      <div class="card">
        <p class="small">
          Schritt für Schritt: Nichts wird ohne deinen Klick beendet. Laufende Kampagnen: {st.activeCampaigns} · Agenten: {st.activeAgents} · laufende Leistungen: {st.recurring} · offene Rechnungen: {st.openInvoices} · nicht berechnete Nutzung: {st.unbilled}
        </p>
      </div>
      {st.items.map((i) => (
        <div class="card">
          <div class="row">
            <b>{i.label}</b>
            {i.done ? <Pill kind="ok">erledigt</Pill> : <Pill kind="warn">offen</Pill>}
          </div>
          <p class="small muted">{i.hint}</p>
          {!i.done && p.phase !== 'archiviert' ? (
            <div class="row">
              {i.key === 'abschlussbericht' ? (
                <a class="btn small ghost" href={`/p/${p.id}/bericht.pdf?gesamt=1`} target="_blank">
                  Bericht ansehen
                </a>
              ) : null}
              {i.key === 'export' ? (
                <a class="btn small ghost" href={`/export.json?projekt=${p.id}`}>
                  Export laden
                </a>
              ) : null}
              <form method="post" action={`/p/${p.id}/abschluss/${i.key}`}>
                <button class="btn small">{['rufumleitung', 'abschlussbericht', 'export'].includes(i.key) ? 'Als erledigt bestätigen' : 'Jetzt ausführen'}</button>
              </form>
            </div>
          ) : null}
        </div>
      ))}
      {p.phase !== 'archiviert' ? (
        <form method="post" action={`/p/${p.id}/abschluss/archivieren`} class="card">
          <button class="btn danger" disabled={!st.allDone}>
            Projekt archivieren
          </button>
          {!st.allDone ? <p class="small muted">Erst möglich, wenn alle Schritte erledigt sind.</p> : null}
        </form>
      ) : null}
    </>,
  );
});

ops.post('/p/:pid/abschluss/archivieren', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    await archiveProject(ctxOf(c), pid);
    return done(c, `/p/${pid}/abschluss`, 'Projekt archiviert.');
  }),
);
ops.post('/p/:pid/abschluss/:item', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const iid = await closeoutAction(ctxOf(c), pid, c.req.param('item'));
    if (iid) return done(c, `/rechnungen/${iid}`, 'Schlussrechnung als Entwurf erstellt. Bitte prüfen.');
    return done(c, `/p/${pid}/abschluss`, 'Erledigt.');
  }),
);
