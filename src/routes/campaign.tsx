/** @jsxImportSource hono/jsx */
import { dateDe, euro, parseEuro, parseJson, UserError } from '../lib/core';
import { addGoogleCampaign, budgetStatus, DEFAULT_RULES, enforceLimits, getCampaigns, launchReview, listCreatives, PLACEMENTS, runOptimization, setCampaignEnabled, setCreativeFocus, setRules, simulateDays, simulateFeedback, updateCreativeText, variantStats } from '../domain/ads';
import { advanceProject, getStep, saveStep } from '../domain/assistant';
import { getProject } from '../domain/projects';
import { factText } from '../domain/facts';
import { Back, Pill } from '../ui/layout';
import { act, ctxOf, done, form, page, router, str } from '../web';
import { ProjectTabs } from './projects';

export const campaign = router();

const AdFeed = (p: { img: string; focus: string; name: string; c: any }) => (
  <div class="phone">
    <div class="ad-head">
      <span class="av"></span>
      <div>
        <b>{p.name}</b>
        <div class="tiny muted">Gesponsert</div>
      </div>
    </div>
    <div class="ad-text">{p.c.primary_text}</div>
    <img class="ad-img" src={p.img} alt="" style={`aspect-ratio:4/5;object-position:${p.focus}`} />
    <div class="ad-cta">
      <div>
        <span class="tiny muted">{(() => { try { return new URL(p.c.landing_url).host; } catch { return ''; } })()}</span>
        <b>{p.c.headline}</b>
      </div>
      <span class="b">{p.c.cta}</span>
    </div>
  </div>
);

const AdStory = (p: { img: string; focus: string; name: string; c: any }) => (
  <div class="phone">
    <div class="story">
      <img src={p.img} alt="" style={`object-position:${p.focus}`} />
      <div class="ov">
        <b>{p.name}</b> · Gesponsert
        <div style="margin-top:6px">{p.c.headline}</div>
        <span class="b">{p.c.cta}</span>
      </div>
    </div>
  </div>
);

campaign.get('/p/:pid/kampagne', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  await advanceProject(ctx, p.id);
  const textStep = await getStep(ctx, p.id, 'kampagne.text');
  const motifStep = await getStep(ctx, p.id, 'kampagne.motive');
  const adsStep = await getStep(ctx, p.id, 'kampagne.anzeigen');
  const copy = parseJson<any>(textStep?.output ?? null, null);
  const motifs = parseJson<any[]>(motifStep?.output ?? null, []);
  const creatives = await listCreatives(ctx, p.id);
  const campaigns = await getCampaigns(ctx, p.id);
  const budget = await budgetStatus(ctx, p.id);
  const meta = campaigns.find((x) => x.channel === 'meta' && x.status !== 'entwurf');
  const stats = meta ? await variantStats(ctx, p.id, meta.id, parseJson<any>(meta.auto_rules, DEFAULT_RULES).lag_days ?? 2) : [];
  const log = (await ctx.db.prepare(`SELECT * FROM optimization_log WHERE project_id=? ORDER BY created_at DESC LIMIT 15`).bind(p.id).all<any>()).results;
  const rules = meta ? { ...DEFAULT_RULES, ...parseJson<any>(meta.auto_rules, {}) } : DEFAULT_RULES;
  return page(
    c,
    'Kampagne',
    'projekte',
    <>
      <Back href={`/p/${p.id}`} label={p.name} />
      <h1>Kampagne</h1>
      <ProjectTabs pid={p.id} on="kampagne" />

      <div class="card" id="text">
        <div class="row" style="justify-content:space-between">
          <h3>1 · Anzeigentext</h3>
          {textStep ? <Pill kind={textStep.status === 'erledigt' ? 'ok' : textStep.status === 'freigabe' ? 'gold' : 'warn'}>{textStep.status}</Pill> : <Pill kind="warn">wartet auf Angaben</Pill>}
        </div>
        {copy ? (
          <form method="post" action={`/p/${p.id}/kampagne/text`} class="stack">
            <label>
              Überschrift <input type="text" name="headline" value={copy.headline} maxlength={60} />
            </label>
            <label>
              Haupttext <textarea name="primary_text">{copy.primary_text}</textarea>
            </label>
            <label>
              Beschreibung <input type="text" name="description" value={copy.description} />
            </label>
            <label>
              Handlungsaufforderung
              <select name="cta">
                {['Jetzt anfragen', 'Rückruf anfordern', 'Angebot anfordern'].map((x) => (
                  <option selected={copy.cta === x}>{x}</option>
                ))}
              </select>
            </label>
            <p class="tiny muted">Grundlage (bestätigt): {copy.basis?.join(', ')} · erstellt mit {copy.generator === 'claude' ? 'Claude + Faktenprüfung' : 'Textbausteinen'}. Für den Bildtest gilt derselbe Text für beide Motive.</p>
            <div class="row">
              <button class="btn ghost small">Text speichern</button>
              {textStep?.status === 'freigabe' ? (
                <button class="btn gold small" formaction={`/p/${p.id}/schritt/kampagne.text/freigeben`}>
                  Text freigeben
                </button>
              ) : null}
            </div>
          </form>
        ) : (
          <p class="muted small">Sobald Leistung, Region und Aussagen bestätigt sind, entsteht hier der Textentwurf.</p>
        )}
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between">
          <h3>2 · Motive</h3>
          {motifs.length ? <Pill kind="ok">ausgewählt</Pill> : <Pill kind="warn">fehlen</Pill>}
        </div>
        {motifs.length ? (
          <div class="grid2">
            {motifs.map((m, i) => (
              <div>
                <img src={`/datei/${p.id}/${m.assetId}`} alt="" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px" />
                <p class="small">
                  <b>Motiv {i ? 'B' : 'A'}</b>: {m.reason}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p class="small">
            Für den Bildtest fehlen zwei freigegebene Motive. <a href={`/p/${p.id}/dateien?bedarf=ads.bilder`}>Jetzt hochladen</a> oder <a href={`/p/${p.id}/kundenanfrage?keys=asset:ads.bilder`}>bei {p.contactName} anfragen</a>.
          </p>
        )}
      </div>

      <div class="card" id="vorschau">
        <div class="row" style="justify-content:space-between">
          <h3>3 · Vorschau Feed &amp; Story</h3>
          {adsStep ? <Pill kind={adsStep.status === 'erledigt' ? 'ok' : 'gold'}>{adsStep.status}</Pill> : null}
        </div>
        {creatives.length ? (
          <>
            {creatives.map((cr) => {
              const crops = parseJson<any>(cr.crops, {});
              const img = `/datei/${p.id}/${cr.asset_id}`;
              return (
                <div style="margin-bottom:18px">
                  <h3>
                    {cr.label} <Pill>{cr.status}</Pill>
                  </h3>
                  <div class="row" style="align-items:flex-start;gap:14px">
                    <div>
                      <div class="tiny muted">{PLACEMENTS.feed.label}</div>
                      <AdFeed img={img} focus={crops.feed?.focus ?? '50% 50%'} name={p.client.name} c={cr} />
                    </div>
                    <div>
                      <div class="tiny muted">{PLACEMENTS.story.label}</div>
                      <AdStory img={img} focus={crops.story?.focus ?? '50% 50%'} name={p.client.name} c={cr} />
                    </div>
                  </div>
                  {cr.status === 'entwurf' ? (
                    <form method="post" action={`/p/${p.id}/kampagne/fokus/${cr.id}`} class="row" style="margin-top:8px">
                      <select name="placement">
                        <option value="feed">Feed</option>
                        <option value="story">Story</option>
                      </select>
                      <select name="focus">
                        {[['50% 50%', 'Mitte'], ['50% 20%', 'oben'], ['50% 80%', 'unten'], ['25% 50%', 'links'], ['75% 50%', 'rechts']].map(([v, l]) => (
                          <option value={v}>Ausschnitt {l}</option>
                        ))}
                      </select>
                      <button class="btn small ghost">Zuschnitt anpassen</button>
                    </form>
                  ) : null}
                  <p class="tiny muted">Zielseite: {cr.landing_url}</p>
                </div>
              );
            })}
            {adsStep?.status === 'freigabe' ? (
              <form method="post" action={`/p/${p.id}/schritt/kampagne.anzeigen/freigeben`}>
                <button class="btn gold">Anzeigen freigeben</button>
              </form>
            ) : null}
          </>
        ) : (
          <p class="muted small">Die Vorschau entsteht automatisch, sobald Text und Motive vorliegen – ohne erneuten Auftrag.</p>
        )}
      </div>

      <div class="card">
        <h3>4 · Start</h3>
        {meta ? (
          <p class="small">
            <Pill kind={meta.status === 'aktiv' ? 'ok' : undefined}>{meta.status}</Pill> {ctx.demo ? <Pill kind="gold">simuliert</Pill> : null} freigegeben {dateDe(meta.approved_at, true)} · Zeitraum {meta.start_date} bis {meta.end_date} (keine automatische Verlängerung)
          </p>
        ) : (
          <a class="btn ghost small" href={`/p/${p.id}/kampagne/start`}>
            Startübersicht ansehen
          </a>
        )}
      </div>

      <div class="card">
        <h3>Budget</h3>
        <div class="kpis">
          <div class="kpi">
            <b>{euro(budget.limitCents)}</b>
            <span>freigegeben (alle Kanäle)</span>
          </div>
          <div class="kpi">
            <b>{euro(budget.spentCents)}</b>
            <span>ausgegeben</span>
          </div>
          <div class="kpi">
            <b>{euro(budget.remainingCents)}</b>
            <span>verbleibend</span>
          </div>
        </div>
        {budget.limitCents ? (
          <div class="bar" style="margin-top:8px">
            <i style={`width:${Math.min(100, Math.round((budget.spentCents / budget.limitCents) * 100))}%`}></i>
          </div>
        ) : null}
        <p class="small" style="margin-top:10px">
          Automatische Optimierung: {budget.autoAllowed ? <Pill kind="ok">erlaubt</Pill> : <Pill kind="warn">gesperrt</Pill>}
        </p>
        {budget.reasons.map((r) => (
          <p class="small muted">• {r}</p>
        ))}
        <table>
          <tbody>
            {budget.perChannel.map((ch) => (
              <tr>
                <td>
                  {ch.channel === 'meta' ? 'Meta' : 'Google'}: {ch.name}
                  <div class="tiny muted">Plattformlimit {ch.cap != null ? euro(ch.cap) : 'nicht gesetzt'} {ch.verified ? '(bestätigt)' : ''}</div>
                </td>
                <td class="num">{euro(ch.spent)}</td>
                <td class="num">{ch.enabled ? <Pill kind="ok">aktiviert</Pill> : <Pill>aus</Pill>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {campaigns
          .filter((x) => x.channel === 'google')
          .map((g) => (
            <form method="post" action={`/p/${p.id}/kampagne/kanal/${g.id}`} class="row">
              <button class="btn small ghost" name="enabled" value={g.enabled ? '0' : '1'}>
                Google Search {g.enabled ? 'deaktivieren' : 'aktivieren'}
              </button>
            </form>
          ))}
        {meta && !campaigns.some((x) => x.channel === 'google') ? (
          <details>
            <summary class="small">Google Search als separaten Kanal hinzufügen</summary>
            <form method="post" action={`/p/${p.id}/kampagne/google`} class="stack">
              <input type="text" name="budget" inputmode="decimal" placeholder="Budget für Google in €" required />
              <p class="tiny muted">Das Budget muss innerhalb des freigegebenen Gesamtbudgets liegen. Ohne auf der Plattform bestätigtes Gesamtbudget bleibt die Automatik für das ganze Projekt gesperrt.</p>
              <button class="btn small">Hinzufügen</button>
            </form>
          </details>
        ) : null}
      </div>

      {meta ? (
        <div class="card">
          <h3>Ergebnisse je Motiv</h3>
          <table>
            <thead>
              <tr>
                <th></th>
                {stats.map((s) => (
                  <th class="num">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ['Budgetanteil', (s: any) => `${Math.round(s.shareBp / 100)} %`],
                ['Ausgaben', (s: any) => euro(s.spend)],
                ['Formulare', (s: any) => String(s.forms)],
                ['Anfragen (ohne Dubletten)', (s: any) => String(s.leads)],
                ['davon bewertet', (s: any) => `${s.qualified + s.unqualified} von ${s.matured}`],
                ['qualifiziert', (s: any) => `${s.qualified} (${s.qualified + s.unqualified ? Math.round((s.qualified / (s.qualified + s.unqualified)) * 100) : 0} %)`],
                ['Kosten je Anfrage', (s: any) => euro(s.cpl)],
                ['Kosten je qualifizierter Anfrage', (s: any) => euro(s.cpql)],
                ['Aufträge / Auftragswert', (s: any) => `${s.won} / ${euro(s.wonValue)}`],
              ].map(([label, fn]: any) => (
                <tr>
                  <td class="small">{label}</td>
                  {stats.map((s) => (
                    <td class="num">{fn(s)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p class="tiny muted">Quoten immer mit absoluten Fallzahlen. Anfragen der letzten {rules.lag_days} Tage zählen für die Bewertung noch nicht (Nachlaufzeit).</p>
          <form method="post" action={`/p/${p.id}/kampagne/optimieren`}>
            <button class="btn small">Jetzt prüfen</button>
          </form>
        </div>
      ) : null}

      {log.length ? (
        <div class="card">
          <h3>Entscheidungen der App</h3>
          {log.map((l) => (
            <div style="border-bottom:1px solid var(--line);padding:8px 0">
              <div class="row">
                <Pill kind={l.decision === 'bevorzugen' ? 'ok' : l.decision === 'gesperrt' ? 'warn' : undefined}>{l.decision === 'beobachten' ? 'Weiter beobachten' : l.decision}</Pill>
                <span class="tiny muted">{dateDe(l.created_at, true)}</span>
              </div>
              <p class="small" style="margin:.3em 0">{l.reason}</p>
              {l.change ? (
                <p class="tiny muted">
                  Vorher: {Object.entries(parseJson<any>(l.before, {})).map(([k, v]) => `${k} ${v} %`).join(', ')} → Nachher: {Object.entries(parseJson<any>(l.change, {})).map(([k, v]) => `${k} ${v} %`).join(', ')}
                </p>
              ) : null}
              <p class="tiny muted">Datenbasis: {l.data_basis}</p>
              {l.result ? <p class="tiny">Ergebnis: {l.result}</p> : null}
            </div>
          ))}
        </div>
      ) : null}

      {meta ? (
        <details>
          <summary>Regeln für automatische Änderungen</summary>
          <form method="post" action={`/p/${p.id}/kampagne/regeln/${meta.id}`} class="stack">
            <div class="grid2">
              <label class="small">
                Mindestausgaben je Motiv (€) <input type="text" name="min_spend" value={String(rules.min_spend_cents / 100)} />
              </label>
              <label class="small">
                Mindestanfragen je Motiv <input type="number" name="min_leads" value={rules.min_leads} />
              </label>
              <label class="small">
                Nachlaufzeit (Tage) <input type="number" name="lag_days" value={rules.lag_days} />
              </label>
              <label class="small">
                Mindestanteil bewerteter Anfragen (%) <input type="number" name="min_feedback" value={Math.round(rules.min_feedback_ratio * 100)} />
              </label>
              <label class="small">
                Mindestvorsprung (%) <input type="number" name="min_adv" value={rules.min_advantage_pct} />
              </label>
              <label class="small">
                Max. Verschiebung je Schritt (Prozentpunkte) <input type="number" name="max_shift" value={rules.max_shift_pp} />
              </label>
              <label class="small">
                Wartezeit bis zur nächsten Entscheidung (Tage) <input type="number" name="cooldown" value={rules.cooldown_days} />
              </label>
              <label class="small">
                Mindestanteil schwächeres Motiv (%) <input type="number" name="min_share" value={rules.min_share_pct} />
              </label>
            </div>
            <label class="opt">
              <input type="checkbox" name="auto_shift" value="1" checked={rules.auto_shift} /> Die App darf Budgetanteile zwischen Motiven selbst verschieben (Gesamtbudget bleibt immer gleich)
            </label>
            <button class="btn small">Regeln speichern</button>
          </form>
        </details>
      ) : null}

      {ctx.demo && meta ? (
        <div class="card" style="border-style:dashed">
          <h3>Demo-Steuerung</h3>
          <p class="small muted">Simuliert Auslieferung und Anfragen. Motiv A bringt günstige Formulare mit vielen unpassenden Kontakten, Motiv B weniger Formulare mit mehr passenden Anfragen.</p>
          <form method="post" action={`/p/${p.id}/kampagne/demo`} class="row">
            <button class="btn small" name="a" value="tage3">
              +3 Tage simulieren
            </button>
            <button class="btn small" name="a" value="tage7">
              +7 Tage simulieren
            </button>
            <button class="btn small ghost" name="a" value="rueckmeldung">
              Rückmeldungen eintragen
            </button>
            <button class="btn small ghost" name="a" value="rueckmeldung_halb">
              Nur halbe Rückmeldungen
            </button>
          </form>
        </div>
      ) : null}
    </>,
  );
});

campaign.post('/p/:pid/kampagne/text', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const f = await form(c);
    const st = await getStep(ctx, pid, 'kampagne.text');
    if (!st) throw new UserError('Es gibt noch keinen Textentwurf.');
    const copy = { ...parseJson<any>(st.output, {}), headline: str(f.headline), primary_text: str(f.primary_text), description: str(f.description), cta: str(f.cta), generator: 'bearbeitet' };
    await saveStep(ctx, pid, 'kampagne.text', st.status === 'erledigt' ? 'erledigt' : 'freigabe', copy);
    await updateCreativeText(ctx, pid, copy);
    return done(c, `/p/${pid}/kampagne#text`, 'Text gespeichert.');
  }),
);

campaign.post('/p/:pid/kampagne/fokus/:cid', async (c) => {
  const f = await form(c);
  await setCreativeFocus(ctxOf(c), c.req.param('pid'), c.req.param('cid'), str(f.placement) as any, str(f.focus));
  return done(c, `/p/${c.req.param('pid')}/kampagne#vorschau`, 'Zuschnitt angepasst.');
});

campaign.get('/p/:pid/kampagne/start', async (c) => {
  const ctx = ctxOf(c);
  const p = await getProject(ctx, c.req.param('pid'));
  if (!p) return c.notFound();
  const r = await launchReview(ctx, p.id);
  const st = await getStep(ctx, p.id, 'kampagne.start');
  const row = (label: string, v: any, fix?: string) => (
    <tr>
      <th>{label}</th>
      <td>{v ?? <span class="muted">fehlt {fix ? <a href={fix}>ergänzen</a> : null}</span>}</td>
    </tr>
  );
  const fq = (k: string) => `/p/${p.id}/frage/${encodeURIComponent(k)}`;
  return page(
    c,
    'Start freigeben',
    'projekte',
    <>
      <Back href={`/p/${p.id}/kampagne`} label="Kampagne" />
      <h1>Bildtest freigeben</h1>
      <div class="card hero">
        <table>
          <tbody>
            {row('Kunde', r.kunde)}
            {row('Werbekonto', r.werbekonto, fq('kampagne.werbekonto'))}
            {row('Anzeigen', r.anzeigen.length ? r.anzeigen.map((a) => `${a.label}: ${a.headline}`).join(' · ') : null, `/p/${p.id}/kampagne#vorschau`)}
            {row('Platzierungen', r.platzierungen.join(', '))}
            {row('Zielgruppe', r.zielgruppe, fq('kampagne.zielgruppe'))}
            {row('Region', r.region, fq('region'))}
            {row('Angebot', r.angebot, fq('kampagne.angebot'))}
            {row('Zielseite', r.zielseite)}
            {row('Messung', r.messung, fq('tracking.status'))}
            {row('Zeitraum', r.zeitraum ? `${dateDe(r.zeitraum.from)} bis ${dateDe(r.zeitraum.to)} – keine automatische Verlängerung` : null, fq('kampagne.zeitraum'))}
            {row('Maximales Budget', r.budget_cents ? `${euro(r.budget_cents)} gesamt (über alle Kanäle), wird als Kampagnen-Ausgabenlimit gesetzt` : null, fq('kampagne.budget'))}
          </tbody>
        </table>
        <p class="small muted">Beide Motive laufen mit gleicher Zielgruppe, gleichem Text, gleichem Angebot und gleicher Zielseite. Nur das Bild unterscheidet sich.</p>
        {ctx.demo ? <p class="small"><Pill kind="gold">Demomodus</Pill> Es wird keine echte Anzeige geschaltet.</p> : null}
        {st?.status === 'freigabe' ? (
          <form method="post" action={`/p/${p.id}/schritt/kampagne.start/freigeben`}>
            <button class="btn gold">Test einmalig freigeben</button>
          </form>
        ) : st?.status === 'erledigt' ? (
          <p>
            <Pill kind="ok">freigegeben</Pill>
          </p>
        ) : (
          <p class="small">Noch nicht alle Angaben bestätigt – die fehlenden Punkte sind oben verlinkt.</p>
        )}
      </div>
    </>,
  );
});

campaign.post('/p/:pid/kampagne/optimieren', (c) =>
  act(c, async () => {
    const d = await runOptimization(ctxOf(c), c.req.param('pid'));
    return done(c, `/p/${c.req.param('pid')}/kampagne`, d[0]?.reason ?? 'Keine aktive Kampagne.');
  }),
);

campaign.post('/p/:pid/kampagne/regeln/:cid', (c) =>
  act(c, async () => {
    const f = await form(c);
    await setRules(ctxOf(c), c.req.param('pid'), c.req.param('cid'), {
      min_spend_cents: parseEuro(str(f.min_spend)) ?? DEFAULT_RULES.min_spend_cents,
      min_leads: Number(str(f.min_leads)) || DEFAULT_RULES.min_leads,
      lag_days: Number(str(f.lag_days)),
      min_feedback_ratio: (Number(str(f.min_feedback)) || 80) / 100,
      min_advantage_pct: Number(str(f.min_adv)) || DEFAULT_RULES.min_advantage_pct,
      max_shift_pp: Math.min(50, Number(str(f.max_shift)) || DEFAULT_RULES.max_shift_pp),
      cooldown_days: Number(str(f.cooldown)) || DEFAULT_RULES.cooldown_days,
      min_share_pct: Number(str(f.min_share)) || DEFAULT_RULES.min_share_pct,
      auto_shift: str(f.auto_shift) === '1',
    });
    return done(c, `/p/${c.req.param('pid')}/kampagne`, 'Regeln gespeichert.');
  }),
);

campaign.post('/p/:pid/kampagne/google', (c) =>
  act(c, async () => {
    const f = await form(c);
    const cents = parseEuro(str(f.budget));
    if (!cents) throw new UserError('Bitte ein Budget angeben.');
    await addGoogleCampaign(ctxOf(c), c.req.param('pid'), cents);
    return done(c, `/p/${c.req.param('pid')}/kampagne`, 'Google Search als Kanal angelegt.');
  }),
);

campaign.post('/p/:pid/kampagne/kanal/:cid', async (c) => {
  const f = await form(c);
  await setCampaignEnabled(ctxOf(c), c.req.param('pid'), c.req.param('cid'), str(f.enabled) === '1');
  return done(c, `/p/${c.req.param('pid')}/kampagne`, 'Kanal geändert.');
});

campaign.post('/p/:pid/kampagne/demo', (c) =>
  act(c, async () => {
    const ctx = ctxOf(c);
    const pid = c.req.param('pid');
    const f = await form(c);
    const a = str(f.a);
    if (a.startsWith('tage')) {
      const days = Number(a.slice(4));
      const { advanceDemoClock } = await import('../domain/demo');
      await advanceDemoClock(ctx, days * 24);
      await simulateDays(ctx, pid, days + 1);
      await enforceLimits(ctx, pid);
      await runOptimization(ctx, pid);
      return done(c, `/p/${pid}/kampagne`, `${days} Tage simuliert und geprüft.`);
    }
    const n = await simulateFeedback(ctx, pid, a === 'rueckmeldung_halb' ? 0.5 : 1);
    await runOptimization(ctx, pid);
    return done(c, `/p/${pid}/kampagne`, `${n} Rückmeldungen eingetragen und Kampagne geprüft.`);
  }),
);

// ---------------- Landingpage (interne Vorschau) ----------------

campaign.get('/lp/:key', async (c) => {
  const ctx = ctxOf(c);
  const pr = await ctx.db.prepare(`SELECT id FROM projects WHERE public_key=?`).bind(c.req.param('key')).first<{ id: string }>();
  if (!pr) return c.notFound();
  const p = (await getProject(ctx, pr.id))!;
  const { getFacts, confirmed } = await import('../domain/facts');
  const f = confirmed(await getFacts(ctx, p.id));
  const b = parseJson<any>(p.client.branding, {});
  const primary = b.primary ?? '#2F4A3A';
  const accent = b.accent ?? '#8A6D3B';
  const art = f['kampagne.gutachtenart'] ? factText(f['kampagne.gutachtenart']) : null;
  const aussagen: string[] = Array.isArray(f['angebot.aussagen']) ? f['angebot.aussagen'] : [];
  const imgs = await ctx.db.prepare(`SELECT id FROM assets WHERE project_id=? AND kind='foto' AND status='freigegeben' AND usage_rights LIKE '%"website":true%' LIMIT 1`).bind(p.id).first<{ id: string }>();
  const handoff = p.handoff_mode === 'nummer_weitergeben' ? `Nach unserer Prüfung erhalten Sie die direkte Telefonnummer von ${p.client.contact_name ?? p.client.name} und können selbst anrufen.` : `Nach unserer Prüfung ruft ${p.client.contact_name ?? p.client.name} Sie persönlich zurück.`;
  return c.html(
    <html lang="de">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>{art ?? 'Anfrage'} – {p.client.name}</title>
        <style
          dangerouslySetInnerHTML={{
            __html: `body{margin:0;font:17px/1.6 Georgia,"Source Serif 4",serif;color:#1d1f1c;background:#F2EFE8}main{max-width:640px;margin:0 auto;padding:20px}h1{font-size:1.7rem;line-height:1.25;color:${primary}}.btn{background:${primary};color:#fff;border:0;border-radius:10px;padding:14px 18px;font:600 1rem system-ui;width:100%}.box{background:#FCFBF7;border:1px solid #E4DED3;border-radius:12px;padding:16px;margin:16px 0}label{display:block;font:600 .9rem system-ui;margin-top:10px}input,select,textarea{width:100%;font:1rem system-ui;padding:11px;border:1px solid #CFC6B6;border-radius:8px;box-sizing:border-box}.trust li{margin:4px 0}.hint{font:.85rem system-ui;color:#555}.bar{background:${accent};height:4px}img{width:100%;border-radius:12px;display:block}.demo{font:.75rem system-ui;background:#fff3cd;padding:6px 10px;text-align:center}`,
          }}
        />
      </head>
      <body>
        {ctx.demo ? <div class="demo">Vorschau im Demomodus – Formular legt eine Demo-Anfrage in deinem Posteingang an.</div> : null}
        <div class="bar"></div>
        <main>
          <p class="hint">{p.client.name}</p>
          <h1>{art ? `${art}${f['region'] ? ' ' + (await import('../domain/textgen')).regionPhrase(factText(f['region'])) : ''}` : '[Leistung noch nicht bestätigt]'}</h1>
          {imgs ? <img src={`/datei/${p.id}/${imgs.id}`} alt="" /> : <div class="box hint">[Platz für ein freigegebenes Originalfoto – Website-Freigabe fehlt noch]</div>}
          {f['kampagne.angebot'] ? <p>{factText(f['kampagne.angebot'])}</p> : null}
          {aussagen.length ? (
            <ul class="trust">
              {aussagen.map((a) => (
                <li>{a}</li>
              ))}
            </ul>
          ) : (
            <p class="hint">[Vertrauenselemente erscheinen, sobald Aussagen bestätigt sind.]</p>
          )}
          <form class="box" method="post" action={`/f/${p.public_key}`}>
            <b>Unverbindliche Anfrage</b>
            <label>
              Worum geht es?
              <select name="concern">
                {art ? <option>{art}</option> : null}
                <option>Andere Frage</option>
              </select>
            </label>
            <label>
              Art des Objekts
              <select name="object_type">
                <option>Einfamilienhaus</option>
                <option>Eigentumswohnung</option>
                <option>Mehrfamilienhaus</option>
                <option>Gewerbe</option>
                <option>Sonstiges</option>
              </select>
            </label>
            <label>
              Ort des Objekts <input name="location" required />
            </label>
            <label>
              Name <input name="name" required />
            </label>
            <label>
              Telefon <input name="phone" type="tel" required />
            </label>
            <label>
              Wann sind Sie am besten erreichbar? <input name="reachability" placeholder="z. B. vormittags" />
            </label>
            <input name="website" style="display:none" tabindex={-1} autocomplete="off" />
            <input type="hidden" name="t" value={String(Date.now())} />
            <p class="hint">{handoff} Ihre Angaben werden nur zur Bearbeitung der Anfrage verwendet.</p>
            <button class="btn">Anfrage senden</button>
          </form>
        </main>
      </body>
    </html>,
  );
});
