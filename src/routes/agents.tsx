/** @jsxImportSource hono/jsx */
/** KI-Agenten: Übersicht je Projekt, Onboarding und Versionen, Tests, Betrieb, Vorgänge, Demo-Konsole, Website-Chat. */
import { act, ctxOf, done, form, page, router, str, arr, withMsg, type C } from '../web';
import { dateDe, euro, nowIso, parseEuro, randomToken, UserError } from '../lib/core';
import { verifyHmac } from '../lib/auth';
import { Back, CSS, Pill } from '../ui/layout';
import { ProjectTabs } from './projects';
import { getProject, hasService, listProjects } from '../domain/projects';
import { getLead } from '../domain/leads';
import {
  AGENT_TYPES, type AgentConfig, type AgentType, addSlots, book, cancelBooking, createAgent, currentConfig, DOC_LABELS, fillUsageCost, freeSlots, getAgent, getThread,
  handleInbound, listAgents, listBookings, listThreads, monthCost, onboardingGaps, publishAndActivate, runTests, saveConfig, sendDraft, discardDraft, setAgentStatus,
  setCostLimit, takeOver, testResult, threadMessages,
} from '../domain/agents';

export const agents = router();

const STATUS: Record<string, [string, 'ok' | 'warn' | 'err' | 'gold' | undefined]> = {
  einrichtung: ['Einrichtung', 'warn'],
  test: ['Testbetrieb', 'gold'],
  aktiv: ['Aktiv', 'ok'],
  pausiert: ['Pausiert', 'warn'],
  beendet: ['Beendet', undefined],
};

agents.get('/p/:pid/agenten', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const list = await listAgents(ctx, p.id);
  const rows = [];
  for (const [type, def] of Object.entries(AGENT_TYPES) as [AgentType, (typeof AGENT_TYPES)[AgentType]][]) {
    const a = list.find((x) => x.type === type);
    const booked = await hasService(ctx, p.id, [def.service]);
    const mc = a ? await monthCost(ctx, a.id) : null;
    rows.push({ type, def, a, booked, mc });
  }
  return page(
    c,
    'KI-Agenten',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>KI-Agenten</h1>
      <ProjectTabs pid={p.id} on="agenten" />
      <p class="small muted">Jeder Agent arbeitet nur mit den Daten dieses Projekts. Neue Anfragen landen immer zuerst bei dir; kein Agent leitet an {p.client.contact_name ?? 'den Kunden'} weiter.</p>
      {rows.map((r) => (
        <div class="card">
          <div class="row">
            <b>{r.def.label}</b>
            {r.a ? <Pill kind={STATUS[r.a.status]?.[1]}>{STATUS[r.a.status]?.[0] ?? r.a.status}</Pill> : r.booked ? <Pill>gebucht, nicht eingerichtet</Pill> : <Pill>nicht gebucht</Pill>}
          </div>
          {r.a && r.mc ? (
            <p class="small muted">
              Diesen Monat: {Math.round(r.mc.quantity)} {r.def.unit} · Anbieterkosten {euro(r.mc.costCents)}
              {r.a.monthly_cost_limit_cents ? ` von ${euro(r.a.monthly_cost_limit_cents)} Limit` : ' · kein Kostenlimit gesetzt'}
              {r.mc.missing ? ` · ${r.mc.missing} ohne Messwert` : ''}
            </p>
          ) : null}
          <div class="row">
            {r.a ? (
              <a class="btn small" href={`/p/${p.id}/agenten/${r.a.id}`}>
                Öffnen
              </a>
            ) : r.booked ? (
              <form method="post" action={`/p/${p.id}/agenten/neu`}>
                <input type="hidden" name="type" value={r.type} />
                <button class="btn small gold">Einrichten</button>
              </form>
            ) : (
              <a class="btn small ghost" href={`/p/${p.id}/leistungen`}>
                Buchen oder testen
              </a>
            )}
          </div>
        </div>
      ))}
      <p class="small">
        <a href="/agenten/konsole">Konsole</a> · Vorgänge aller Projekte und Demo-Eingänge
      </p>
    </>,
  );
});

agents.post('/p/:pid/agenten/neu', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    const aid = await createAgent(ctxOf(c), pid, str(f.type) as AgentType);
    return done(c, `/p/${pid}/agenten/${aid}`, 'Agent angelegt. Bitte das Onboarding ausfüllen.');
  }),
);

const Field = (p: { label: string; name: string; value: unknown; type?: string; hint?: string }) => (
  <label>
    {p.label}
    {p.hint ? <span class="muted"> · {p.hint}</span> : null}
    <input name={p.name} type={p.type ?? 'text'} value={Array.isArray(p.value) ? p.value.join(', ') : String(p.value ?? '')} />
  </label>
);

agents.get('/p/:pid/agenten/:aid', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const a = await getAgent(ctx, p.id, c.req.param('aid'));
  if (!a) return c.notFound();
  const def = AGENT_TYPES[a.type as AgentType];
  const latest = (await currentConfig(ctx, a.id))!;
  const cfg = latest.config;
  const gaps = onboardingGaps(a.type, cfg);
  const test = await testResult(ctx, a.id, latest.version);
  const versions = (await ctx.db.prepare(`SELECT version, note, created_at, published FROM agent_config_versions WHERE agent_id=? ORDER BY version DESC LIMIT 8`).bind(a.id).all<any>()).results;
  const usage = (await ctx.db.prepare(`SELECT * FROM usage_records WHERE agent_id=? ORDER BY created_at DESC LIMIT 20`).bind(a.id).all<any>()).results;
  const threads = await listThreads(ctx, { agentId: a.id, includeTests: true, limit: 20 });
  const mc = await monthCost(ctx, a.id);
  const bookings = a.type === 'termin' ? await listBookings(ctx, p.id) : [];
  const slots = a.type === 'termin' ? await freeSlots(ctx, p.id, cfg, 10) : [];
  return page(
    c,
    def.label,
    'projekte',
    <>
      <Back href={`/p/${p.id}/agenten`} label="KI-Agenten" />
      <h1>
        {def.label} <Pill kind={STATUS[a.status]?.[1]}>{STATUS[a.status]?.[0]}</Pill>
      </h1>
      <p class="small muted">
        {p.name} · wirksame Version {a.config_version || '–'} · Entwurf Version {latest.version}
      </p>

      <div class="card hero">
        <h3>Inbetriebnahme</h3>
        <ol class="small">
          <li>Onboarding {gaps.length ? <Pill kind="warn">{gaps.length} offen</Pill> : <Pill kind="ok">vollständig</Pill>}</li>
          <li>Tests für Version {latest.version} {test ? test.passed ? <Pill kind="ok">bestanden</Pill> : <Pill kind="err">fehlgeschlagen</Pill> : <Pill kind="warn">noch nicht ausgeführt</Pill>}</li>
          <li>Kostenlimit {a.monthly_cost_limit_cents ? <Pill kind="ok">{euro(a.monthly_cost_limit_cents)} / Monat</Pill> : <Pill kind="warn">fehlt</Pill>}</li>
        </ol>
        {gaps.map((g) => (
          <p class="small">
            <b>{g.q}</b> <span class="muted">Wofür: {g.why}</span>
          </p>
        ))}
        <div class="row">
          <form method="post" action={`/p/${p.id}/agenten/${a.id}/test`}>
            <button class="btn small">Tests ausführen</button>
          </form>
          <form method="post" action={`/p/${p.id}/agenten/${a.id}/aktivieren`}>
            <input type="hidden" name="mode" value="test" />
            <button class="btn small ghost">In Testbetrieb (nicht berechnet)</button>
          </form>
          <form method="post" action={`/p/${p.id}/agenten/${a.id}/aktivieren`}>
            <input type="hidden" name="mode" value="aktiv" />
            <button class="btn small gold">Aktivieren</button>
          </form>
          {a.status === 'aktiv' || a.status === 'test' ? (
            <form method="post" action={`/p/${p.id}/agenten/${a.id}/status`}>
              <input type="hidden" name="s" value="pausiert" />
              <button class="btn small danger">Pausieren</button>
            </form>
          ) : null}
        </div>
        {test ? (
          <table class="small">
            <tr>
              <th>Test</th>
              <th>Erwartet</th>
              <th>Ergebnis</th>
            </tr>
            {test.results.map((r: any) => (
              <tr>
                <td>
                  {r.ok ? '✓' : '✗'} {r.name}
                </td>
                <td>{r.expectText}</td>
                <td class="muted">{r.got}</td>
              </tr>
            ))}
          </table>
        ) : null}
      </div>

      <form method="post" action={`/p/${p.id}/agenten/${a.id}/konfig`} class="card stack">
        <h3>Onboarding und Regeln (neue Version)</h3>
        <Field label="Begrüßung" name="greeting" value={cfg.greeting} />
        <Field label="Signatur" name="signature" value={cfg.signature} />
        <Field label="Erreichbarkeit" name="hours" value={cfg.hours} hint="z. B. Mo–Fr 9–17 Uhr" />
        {a.type === 'telefon' ? (
          <>
            <Field label="Rückfallweg" name="fallback" value={cfg.fallback} />
            <Field label="Max. Gesprächsdauer (Minuten)" name="maxCallMinutes" type="number" value={cfg.maxCallMinutes} />
            <p class="small muted">Gesprächsaufzeichnung: aus (fest). Es wird nur eine Gesprächsnotiz gespeichert.</p>
          </>
        ) : null}
        {a.type === 'termin' ? (
          <>
            <Field label="Termindauer (Minuten)" name="slotMinutes" type="number" value={cfg.slotMinutes} />
            <Field label="Erinnerungen (Stunden vorher)" name="reminderHours" value={cfg.reminderHours} />
          </>
        ) : null}
        {a.type === 'unterlagen' ? (
          <label>
            Angeforderte Unterlagen
            {Object.entries(DOC_LABELS).map(([k, v]) => (
              <label class="opt">
                <input type="checkbox" name="docKeys[]" value={k} checked={(cfg.docKeys ?? []).includes(k)} /> {v}
              </label>
            ))}
          </label>
        ) : null}
        {a.type === 'email' || a.type === 'chat' ? (
          <>
            <label class="opt">
              <input type="checkbox" name="autoSend" value="1" checked={cfg.autoSend} /> Bestätigte Standardantworten automatisch senden
            </label>
            <Field label="Max. automatische Antworten je Vorgang (Schleifenschutz, höchstens 3)" name="maxAutoReplies" type="number" value={cfg.maxAutoReplies} />
          </>
        ) : null}
        <h3>Standardantworten</h3>
        <p class="small muted">Nur bestätigte Antworten werden genutzt. Keine Preise eintragen, die nicht mit dem Kunden vereinbart sind.</p>
        {[...cfg.faq, { id: 'neu', q: '', a: '', approved: false }].map((f, i) => (
          <div class="card">
            <input type="hidden" name="faq_id[]" value={f.id} />
            <input name="faq_q[]" value={f.q} placeholder="Stichworte, mit Komma getrennt (z. B. unterlagen, welche dokumente)" />
            <textarea name="faq_a[]" rows={3} placeholder="Freigegebene Antwort">
              {f.a}
            </textarea>
            <label class="opt">
              <input type="checkbox" name={`faq_ok_${i}`} value="1" checked={f.approved} /> bestätigt
            </label>
          </div>
        ))}
        <input name="note" placeholder="Notiz zur Änderung" />
        <button class="btn">Als neue Version speichern</button>
        <p class="tiny muted">Eine neue Version braucht wieder bestandene Tests, bevor sie wirksam wird.</p>
      </form>

      <div class="grid2">
        <form method="post" action={`/p/${p.id}/agenten/${a.id}/limit`} class="card stack">
          <h3>Kostenlimit pro Monat</h3>
          <input name="limit" value={a.monthly_cost_limit_cents ? euro(a.monthly_cost_limit_cents) : ''} placeholder="z. B. 50 €" />
          <p class="small muted">
            Diesen Monat: {euro(mc.costCents)} · bei Erreichen wird der Agent pausiert und der Rückfallweg greift.
          </p>
          <button class="btn small">Speichern</button>
        </form>
        <div class="card">
          <h3>Versionen</h3>
          <ul class="small">
            {versions.map((v) => (
              <li>
                V{v.version} · {dateDe(v.created_at)} {v.published ? '· veröffentlicht' : ''} {v.version === a.config_version ? '· wirksam' : ''} <span class="muted">{v.note}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {a.type === 'termin' ? (
        <div class="card">
          <h3>Termine</h3>
          <form method="post" action={`/p/${p.id}/termine/slots`} class="row">
            <input type="datetime-local" name="start" required />
            <input type="number" name="count" value="5" min="1" max="30" />
            <button class="btn small ghost">Freie Zeiten anlegen (täglich)</button>
          </form>
          {slots.length ? (
            <form method="post" action={`/p/${p.id}/termine/buchen`} class="row">
              <input type="hidden" name="key" value={randomToken(10)} />
              <select name="start">
                {slots.map((s) => (
                  <option value={s}>{dateDe(s, true)}</option>
                ))}
              </select>
              <button class="btn small">Termin buchen</button>
            </form>
          ) : (
            <p class="small muted">Keine freien Zeiten.</p>
          )}
          <table class="small">
            {bookings.map((b) => (
              <tr>
                <td>{dateDe(b.start_at, true)}</td>
                <td>{b.lead_name ?? '–'}</td>
                <td>{b.status}</td>
                <td>
                  {b.status === 'gebucht' ? (
                    <form method="post" action={`/p/${p.id}/termine/${b.id}/absagen`}>
                      <button class="btn small ghost">Absagen</button>
                    </form>
                  ) : null}
                </td>
              </tr>
            ))}
          </table>
        </div>
      ) : null}

      <div class="card">
        <h3>Nutzung</h3>
        <table class="small">
          <tr>
            <th>Zeit</th>
            <th>Ereignis</th>
            <th class="num">Menge</th>
            <th class="num">Kosten</th>
            <th>Berechnet</th>
          </tr>
          {usage.map((u) => (
            <tr>
              <td>{dateDe(u.created_at, true)}</td>
              <td class="muted">{u.source_event_id.slice(0, 28)}</td>
              <td class="num">{u.quantity}</td>
              <td class="num">
                {u.provider_cost_cents == null ? (
                  <form method="post" action={`/p/${p.id}/agenten/${a.id}/nutzung/${u.id}`} class="row">
                    <input name="cost" placeholder="€" style="width:70px" />
                    <button class="btn small">Nachtragen</button>
                  </form>
                ) : (
                  euro(u.provider_cost_cents)
                )}
              </td>
              <td>{u.billed_invoice_id ? 'ja' : 'offen'}</td>
            </tr>
          ))}
        </table>
      </div>

      <div class="card">
        <h3>Vorgänge</h3>
        <ThreadList threads={threads} />
      </div>
    </>,
  );
});

const ThreadList = (p: { threads: any[] }) => (
  <div class="list">
    {p.threads.length === 0 ? <p class="muted small">Noch keine Vorgänge.</p> : null}
    {p.threads.map((t) => (
      <a class="item" href={`/agenten/vorgang/${t.id}`}>
        <b>{t.counterpart ?? 'unbekannt'}</b> · {AGENT_TYPES[t.agent_type as AgentType]?.label} · {t.category ?? '–'} {t.is_test ? <Pill>Test</Pill> : null} {t.human_takeover ? <Pill kind="gold">übernommen</Pill> : null}
        <div class="tiny muted">
          {t.project_name} · {dateDe(t.created_at, true)}
        </div>
      </a>
    ))}
  </div>
);

function parseConfig(f: Record<string, any>, old: AgentConfig): AgentConfig {
  const ids = arr(f['faq_id[]']);
  const qs = arr(f['faq_q[]']);
  const as = arr(f['faq_a[]']);
  const faq = ids
    .map((fid, i) => ({ id: fid === 'neu' ? randomToken(6) : fid, q: (qs[i] ?? '').trim(), a: (as[i] ?? '').trim(), approved: str(f[`faq_ok_${i}`]) === '1' }))
    .filter((x) => x.q && x.a);
  const num = (k: string, d: number | undefined) => (f[k] !== undefined && str(f[k]) !== '' ? Number(str(f[k])) : d);
  return {
    ...old,
    greeting: str(f.greeting) || old.greeting,
    signature: str(f.signature) || old.signature,
    hours: str(f.hours),
    fallback: f.fallback !== undefined ? str(f.fallback) : old.fallback,
    maxCallMinutes: num('maxCallMinutes', old.maxCallMinutes),
    slotMinutes: num('slotMinutes', old.slotMinutes),
    reminderHours: f.reminderHours !== undefined ? str(f.reminderHours).split(/[,;\s]+/).map(Number).filter((n) => n > 0) : old.reminderHours,
    docKeys: f['docKeys[]'] !== undefined ? arr(f['docKeys[]']) : old.docKeys,
    autoSend: str(f.autoSend) === '1',
    maxAutoReplies: num('maxAutoReplies', old.maxAutoReplies) ?? 2,
    faq,
  };
}

agents.post('/p/:pid/agenten/:aid/konfig', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const aid = c.req.param('aid');
    const a = await getAgent(ctx, pid, aid);
    if (!a) throw new UserError('Agent nicht gefunden.');
    const f = await form(c);
    const old = (await currentConfig(ctx, aid))!.config;
    const cfg = parseConfig(f, old);
    if (a.type === 'unterlagen' && f['docKeys[]'] === undefined) cfg.docKeys = [];
    const v = await saveConfig(ctx, pid, aid, cfg, str(f.note) || 'Änderung im Onboarding');
    return done(c, `/p/${pid}/agenten/${aid}`, `Version ${v} gespeichert. Bitte Tests ausführen.`);
  }),
);
agents.post('/p/:pid/agenten/:aid/test', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const r = await runTests(ctxOf(c), pid, c.req.param('aid'));
    return done(c, `/p/${pid}/agenten/${c.req.param('aid')}`, r.passed ? `Alle Tests für Version ${r.version} bestanden.` : 'Mindestens ein Test ist fehlgeschlagen. Details in der Tabelle.');
  }),
);
agents.post('/p/:pid/agenten/:aid/aktivieren', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    const mode = str(f.mode) === 'aktiv' ? 'aktiv' : 'test';
    await publishAndActivate(ctxOf(c), pid, c.req.param('aid'), mode);
    return done(c, `/p/${pid}/agenten/${c.req.param('aid')}`, mode === 'aktiv' ? 'Agent ist aktiv.' : 'Agent ist im Testbetrieb (wird nicht berechnet).');
  }),
);
agents.post('/p/:pid/agenten/:aid/status', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    await setAgentStatus(ctxOf(c), pid, c.req.param('aid'), str(f.s) as any);
    return done(c, `/p/${pid}/agenten/${c.req.param('aid')}`, 'Status geändert.');
  }),
);
agents.post('/p/:pid/agenten/:aid/limit', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    const cents = parseEuro(str(f.limit));
    if (!cents) throw new UserError('Bitte einen Betrag angeben.');
    await setCostLimit(ctxOf(c), pid, c.req.param('aid'), cents);
    return done(c, `/p/${pid}/agenten/${c.req.param('aid')}`, 'Kostenlimit gespeichert.');
  }),
);
agents.post('/p/:pid/agenten/:aid/nutzung/:uid', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    const f = await form(c);
    const cents = parseEuro(str(f.cost));
    if (cents == null) throw new UserError('Betrag nicht lesbar.');
    await fillUsageCost(ctxOf(c), pid, c.req.param('uid'), cents);
    return done(c, `/p/${pid}/agenten/${c.req.param('aid')}`, 'Messwert nachgetragen.');
  }),
);

// ---------------- Termine ----------------

agents.post('/p/:pid/termine/slots', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const f = await form(c);
    const start = new Date(str(f.start) + ':00+01:00');
    if (isNaN(start.getTime())) throw new UserError('Startzeit nicht lesbar.');
    const a = (await listAgents(ctx, pid)).find((x) => x.type === 'termin');
    const mins = a ? (await currentConfig(ctx, a.id))!.config.slotMinutes ?? 60 : 60;
    await addSlots(ctx, pid, start.toISOString(), Math.min(30, Number(str(f.count)) || 5), mins);
    return done(c, withBack(c, `/p/${pid}/agenten`), 'Freie Zeiten angelegt.');
  }),
);
agents.post('/p/:pid/termine/buchen', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const f = await form(c);
    const a = (await listAgents(ctx, pid)).find((x) => x.type === 'termin');
    const cfg = a ? (await currentConfig(ctx, a.id))!.config : null;
    const r = await book(ctx, pid, { startAt: str(f.start), minutes: cfg?.slotMinutes ?? 60, idemKey: `manuell:${str(f.key)}`, reminderHours: cfg?.reminderHours });
    if (!r.ok) throw new UserError(`${r.reason} Alternativen: ${r.alternatives.map((x) => dateDe(x, true)).join(', ') || 'keine'}.`);
    return done(c, withBack(c, `/p/${pid}/agenten`), r.repeated ? 'Diese Buchung war schon erfasst (keine Doppelbuchung).' : 'Termin gebucht, Erinnerungen geplant.');
  }),
);
agents.post('/p/:pid/termine/:bid/absagen', (c) =>
  act(c, async () => {
    const pid = c.req.param('pid');
    await cancelBooking(ctxOf(c), pid, c.req.param('bid'));
    return done(c, withBack(c, `/p/${pid}/agenten`), 'Termin abgesagt, Erinnerungen gestoppt.');
  }),
);

function withBack(c: C, fallback: string) {
  const ref = c.req.header('referer');
  try {
    if (ref && new URL(ref).host === new URL(c.req.url).host) return new URL(ref).pathname;
  } catch {
    /* */
  }
  return fallback;
}

// ---------------- Vorgang ----------------

agents.get('/agenten/vorgang/:tid', async (c) => {
  const ctx = ctxOf(c);
  const t = await getThread(ctx, c.req.param('tid'));
  if (!t) return c.notFound();
  const p = (await getProject(ctx, t.project_id))!;
  const msgs = await threadMessages(ctx, t.id);
  const lead = t.lead_id ? await getLead(ctx, t.lead_id) : null;
  const LABEL: Record<string, string> = { ein: 'Eingang', aus: 'Gesendet', entwurf: 'Entwurf', intern: 'Notiz' };
  return page(
    c,
    'Vorgang',
    'posteingang',
    <>
      <Back href={`/p/${p.id}/agenten/${t.agent_id}`} label={AGENT_TYPES[t.agent_type as AgentType]?.label} />
      <h1>Vorgang · {t.counterpart}</h1>
      <p class="small muted">
        {p.name} · {t.category ?? '–'} · {t.is_test ? 'Testvorgang' : ''} {t.human_takeover ? '· von dir übernommen' : ''}
      </p>
      {lead ? (
        <div class="card">
          Anfrage im Posteingang: <a href={`/posteingang/${lead.id}`}>{lead.name ?? lead.phone ?? lead.email ?? 'öffnen'}</a> · Status {lead.status}. Weiterleitung nur durch dich.
        </div>
      ) : null}
      <form method="post" action={`/agenten/vorgang/${t.id}/uebernehmen`}>
        <input type="hidden" name="on" value={t.human_takeover ? '0' : '1'} />
        <button class="btn small ghost">{t.human_takeover ? 'An Agent zurückgeben' : 'Selbst übernehmen (Agent pausiert hier)'}</button>
      </form>
      <div class="timeline">
        {msgs.map((m) => (
          <div class="card" style={m.direction === 'intern' ? 'background:var(--gold-l)' : ''}>
            <div class="eyebrow">
              {LABEL[m.direction] ?? m.direction} · {dateDe(m.created_at, true)} {m.status ? `· ${m.status}` : ''}
            </div>
            {m.direction === 'entwurf' && m.status === 'zur_pruefung' && !t.is_test ? (
              <form method="post" action={`/agenten/vorgang/${t.id}/senden/${m.id}`} class="stack">
                <textarea name="text" rows={7}>
                  {m.body}
                </textarea>
                <div class="row">
                  <button class="btn small gold">Freigeben und senden{ctx.demo ? ' (simuliert)' : ''}</button>
                  <button class="btn small ghost" formaction={`/agenten/vorgang/${t.id}/verwerfen/${m.id}`}>
                    Verwerfen
                  </button>
                </div>
              </form>
            ) : (
              <pre class="msg">{m.body}</pre>
            )}
          </div>
        ))}
      </div>
    </>,
  );
});

agents.post('/agenten/vorgang/:tid/senden/:mid', (c) =>
  act(c, async () => {
    const f = await form(c);
    await sendDraft(ctxOf(c), c.req.param('tid'), c.req.param('mid'), str(f.text));
    return done(c, `/agenten/vorgang/${c.req.param('tid')}`, ctxOf(c).demo ? 'Freigegeben (Demomodus: nicht wirklich versendet).' : 'Gesendet.');
  }),
);
agents.post('/agenten/vorgang/:tid/verwerfen/:mid', (c) =>
  act(c, async () => {
    await discardDraft(ctxOf(c), c.req.param('tid'), c.req.param('mid'));
    return done(c, `/agenten/vorgang/${c.req.param('tid')}`, 'Entwurf verworfen.');
  }),
);
agents.post('/agenten/vorgang/:tid/uebernehmen', (c) =>
  act(c, async () => {
    const f = await form(c);
    await takeOver(ctxOf(c), c.req.param('tid'), str(f.on) === '1');
    return done(c, `/agenten/vorgang/${c.req.param('tid')}`, str(f.on) === '1' ? 'Übernommen. Der Agent antwortet in diesem Vorgang nicht mehr.' : 'Zurückgegeben.');
  }),
);

// ---------------- Konsole ----------------

agents.get('/agenten/konsole', async (c) => {
  const ctx = ctxOf(c);
  const projects = await listProjects(ctx, {});
  const all: any[] = [];
  for (const p of projects) for (const a of await listAgents(ctx, p.id)) all.push({ ...a, project_name: p.name });
  const threads = await listThreads(ctx, { limit: 30 });
  return page(
    c,
    'Agenten-Konsole',
    'mehr',
    <>
      <Back href="/einstellungen" label="Mehr" />
      <h1>Agenten-Konsole</h1>
      {ctx.demo ? (
        <form method="post" action="/agenten/konsole" class="card stack">
          <h3>Eingang simulieren</h3>
          <p class="small muted">So würde eine E-Mail, ein Anruf (als Gesprächsnotiz) oder eine Chatnachricht beim Agenten ankommen.</p>
          <select name="aid" required>
            {all.map((a) => (
              <option value={`${a.project_id}|${a.id}`}>
                {a.project_name} · {AGENT_TYPES[a.type as AgentType].label} ({STATUS[a.status]?.[0]})
              </option>
            ))}
          </select>
          <input name="from" placeholder="Absender (E-Mail oder Nummer)" required />
          <textarea name="body" rows={4} placeholder="Inhalt" required />
          <input name="minutes" type="number" placeholder="Gesprächsminuten (nur Telefon)" />
          <label class="opt">
            <input type="checkbox" name="nocost" value="1" /> Anbieter liefert keinen Kostenwert (löst Prüfung aus)
          </label>
          <button class="btn">Eingang verarbeiten</button>
        </form>
      ) : (
        <p class="muted">Simulation nur im Demomodus.</p>
      )}
      <h3>Letzte Vorgänge (ohne Tests)</h3>
      <ThreadList threads={threads} />
    </>,
  );
});

agents.post('/agenten/konsole', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    if (!ctx.demo) throw new UserError('Nur im Demomodus.');
    const f = await form(c);
    const [pid, aid] = str(f.aid).split('|');
    const ev = `konsole:${nowIso(ctx)}`;
    const r = await handleInbound(ctx, pid, aid, { channelRef: `${str(f.from)}`, from: str(f.from), body: str(f.body), externalId: ev, minutes: Number(str(f.minutes)) || undefined, providerCostCents: str(f.nocost) === '1' ? null : undefined });
    const LABEL: Record<string, string> = { auto_antwort: 'Automatisch beantwortet', entwurf: 'Antwortentwurf zur Prüfung', eskaliert: 'An dich eskaliert', anfrage_erfasst: 'Anfrage in deinem Posteingang erfasst', termin_vorschlag: 'Terminvorschlag als Entwurf', unterlagen: 'Unterlagen zugeordnet', ignoriert: 'Ignoriert (Spam/Schleifenschutz)', rueckfall: 'Agent nicht verfügbar – Rückfallweg', uebernommen: 'Vorgang ist von dir übernommen' };
    return done(c, `/agenten/vorgang/${r.threadId}`, `${LABEL[r.action] ?? r.action} (Kategorie: ${r.category}).`);
  }),
);

// ---------------- Öffentlicher Website-Chat ----------------

async function chatAgent(c: C) {
  const ctx = ctxOf(c);
  const pr = await ctx.db.prepare(`SELECT id FROM projects WHERE public_key=? AND phase NOT IN ('archiviert','beendet')`).bind(c.req.param('key')).first<{ id: string }>();
  if (!pr) return null;
  const a = (await listAgents(ctx, pr.id)).find((x) => x.type === 'chat');
  return a ? { pid: pr.id, agent: a } : null;
}

agents.get('/chat/:key', async (c) => {
  const ctx = ctxOf(c);
  const ca = await chatAgent(c);
  if (!ca) return c.text('Chat nicht verfügbar', 404);
  const p = (await getProject(ctx, ca.pid))!;
  let sid = c.req.query('s');
  if (!sid || !/^[a-z0-9]{12,40}$/i.test(sid)) sid = randomToken(12).replace(/[^a-z0-9]/gi, 'x');
  const t = await ctx.db.prepare(`SELECT id FROM agent_threads WHERE agent_id=? AND channel_ref=?`).bind(ca.agent.id, `chat:${sid}`).first<{ id: string }>();
  const msgs = t ? (await threadMessages(ctx, t.id)).filter((m) => m.direction === 'ein' || m.direction === 'aus') : [];
  const cfg = (await currentConfig(ctx, ca.agent.id, ca.agent.config_version || undefined))?.config;
  return c.html(
    <html lang="de">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>Chat · {p.client.name}</title>
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
      </head>
      <body style="padding:0">
        <main style="max-width:480px">
          <h2>{p.client.name}</h2>
          <p class="small muted">Digitale Assistenz. Für verbindliche Auskünfte meldet sich ein Mensch bei Ihnen.</p>
          <div class="card">{cfg?.greeting}</div>
          {msgs.map((m) => (
            <div class="card" style={m.direction === 'ein' ? 'margin-left:20%;background:#f1efe9' : 'margin-right:20%'}>
              {m.body}
            </div>
          ))}
          <form method="post" action={`/chat/${c.req.param('key')}?s=${sid}`} class="stack">
            <input type="text" name="website" style="display:none" tabindex={-1} autocomplete="off" />
            <textarea name="body" rows={3} required maxlength={1500} />
            <button class="btn gold">Senden</button>
          </form>
        </main>
      </body>
    </html>,
  );
});

agents.post('/chat/:key', async (c) => {
  const ctx = ctxOf(c);
  const ca = await chatAgent(c);
  if (!ca) return c.text('Chat nicht verfügbar', 404);
  const sid = c.req.query('s') ?? '';
  if (!/^[a-z0-9]{12,40}$/i.test(sid)) return c.text('Sitzung ungültig', 400);
  const f = await form(c);
  if (str(f.website)) return c.redirect(`/chat/${c.req.param('key')}?s=${sid}`, 303);
  const ip = `chat:${c.req.header('cf-connecting-ip') ?? 'lokal'}`;
  const n = await ctx.db.prepare(`SELECT COUNT(*) n FROM login_attempts WHERE ip=? AND at>?`).bind(ip, new Date(Date.now() - 3600_000).toISOString()).first<{ n: number }>();
  if ((n?.n ?? 0) > 30) return c.text('Zu viele Nachrichten. Bitte später erneut versuchen.', 429);
  await ctx.db.prepare(`INSERT INTO login_attempts (ip, at) VALUES (?,?)`).bind(ip, new Date().toISOString()).run();
  const body = str(f.body).slice(0, 1500);
  const r = await handleInbound(ctx, ca.pid, ca.agent.id, { channelRef: `chat:${sid}`, from: `Website-Besucher ${sid.slice(0, 4)}`, body, externalId: `chat:${sid}:${randomToken(6)}` });
  // Im Chat wird nur eine automatisch freigegebene Antwort gezeigt; sonst ein neutraler Hinweis.
  if (r.action !== 'auto_antwort') {
    const t = await getThread(ctx, r.threadId);
    if (t) {
      const neutral = r.action === 'anfrage_erfasst' ? 'Danke! Ihre Anfrage ist angekommen. Wir melden uns persönlich bei Ihnen.' : 'Danke für Ihre Nachricht. Dazu meldet sich ein Mensch bei Ihnen. Hinterlassen Sie gern Telefonnummer oder E-Mail.';
      await ctx.db.prepare(`INSERT INTO agent_messages (id, thread_id, project_id, direction, body, status, created_at) VALUES (?,?,?,'aus',?,'chat_hinweis',?)`).bind(`msg_${randomToken(8)}`, t.id, t.project_id, neutral, nowIso(ctx)).run();
    }
  }
  return c.redirect(`/chat/${c.req.param('key')}?s=${sid}`, 303);
});

// ---------------- Webhooks für Agenten (E-Mail/Telefon/Unterlagen) ----------------

agents.post('/api/inbound/agent', async (c) => {
  const ctx = ctxOf(c);
  const secret = ctx.env.WEBHOOK_SECRET;
  if (!secret) return c.json({ error: 'Webhook nicht eingerichtet' }, 503);
  const raw = await c.req.text();
  if (!(await verifyHmac(secret, raw, c.req.header('x-signature') ?? null))) return c.json({ error: 'Signatur ungültig' }, 401);
  let b: any;
  try {
    b = JSON.parse(raw);
  } catch {
    return c.json({ error: 'JSON erwartet' }, 400);
  }
  const pr = await ctx.db.prepare(`SELECT id FROM projects WHERE public_key=?`).bind(String(b.project_key ?? '')).first<{ id: string }>();
  if (!pr) return c.json({ error: 'Projekt unbekannt' }, 404);
  const a = (await listAgents(ctx, pr.id)).find((x) => x.type === b.agent);
  if (!a) return c.json({ error: 'Agent in diesem Projekt nicht vorhanden' }, 404);
  if (!b.event_id) return c.json({ error: 'event_id fehlt (für Idempotenz)' }, 400);
  const r = await handleInbound(ctx, pr.id, a.id, {
    channelRef: String(b.thread_ref ?? b.from ?? b.event_id).slice(0, 200),
    from: String(b.from ?? 'unbekannt').slice(0, 200),
    body: String(b.text ?? '').slice(0, 8000),
    externalId: String(b.event_id).slice(0, 200),
    minutes: typeof b.minutes === 'number' ? b.minutes : undefined,
    providerCostCents: typeof b.cost_cents === 'number' ? b.cost_cents : null,
  });
  return c.json({ ok: true, action: r.action, category: r.category });
});

// ---------------- Katalog ----------------

agents.get('/agentenkatalog', async (c) => {
  const ctx = ctxOf(c);
  const svc = (await ctx.db.prepare(`SELECT * FROM services WHERE code LIKE 'agent_%'`).all<any>()).results;
  const all = (await ctx.db.prepare(`SELECT a.*, p.name AS project_name FROM agents a JOIN projects p ON p.id=a.project_id ORDER BY p.name`).all<any>()).results;
  return page(
    c,
    'KI-Agenten',
    'mehr',
    <>
      <Back href="/einstellungen" label="Mehr" />
      <h1>KI-Agenten</h1>
      <p class="small muted">Buchbar je Projekt unter „Leistungen“. Abrechnung: Einrichtung, Grundgebühr, enthaltene Einheiten, Mehrnutzung. Testbetrieb wird nicht berechnet.</p>
      {(Object.entries(AGENT_TYPES) as [AgentType, (typeof AGENT_TYPES)[AgentType]][]).map(([type, def]) => {
        const s = svc.find((x) => x.code === def.service);
        const used = all.filter((a) => a.type === type);
        return (
          <div class="card">
            <b>{def.label}</b>
            <p class="small">{s?.description}</p>
            <p class="small muted">
              {s ? `Einrichtung ${s.setup_cents ? euro(s.setup_cents) : 'Preis fehlt'} · Grundgebühr ${s.monthly_cents ? euro(s.monthly_cents) : 'Preis fehlt'} · enthalten ${s.included_units ?? '–'} ${def.unit} · Mehrnutzung ${s.overage_cents ? euro(s.overage_cents) : 'Preis fehlt'} je Einheit` : ''}
            </p>
            {used.length ? (
              <p class="small">
                Im Einsatz:{' '}
                {used.map((a) => (
                  <a href={`/p/${a.project_id}/agenten/${a.id}`}>
                    {a.project_name} ({STATUS[a.status]?.[0]}){' '}
                  </a>
                ))}
              </p>
            ) : null}
          </div>
        );
      })}
      <p class="small">
        Preise pflegst du unter <a href="/einstellungen">Mehr › Preiskatalog</a>. Fehlende Preise werden nicht erfunden; Angebote ohne Preis lassen sich nicht erstellen.
      </p>
    </>,
  );
});
