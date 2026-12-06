/** @jsxImportSource hono/jsx */
import { dateDe, euro, parseEuro } from '../lib/core';
import { assignLead, confirmHandoff, decideLead, getLead, ingestLead, LEAD_STATUS, leadEvents, listLeads, markShared, prepareHandoff, recordOutcome, SOURCE_LABEL, updateHandoffMessage } from '../domain/leads';
import { listProjects } from '../domain/projects';
import { Back, Pill } from '../ui/layout';
import { act, ctxOf, done, form, page, router, str } from '../web';

export const leads = router();

const statusKind = (s: string) => (s === 'neu' ? 'err' : ['unpassend', 'verloren'].includes(s) ? undefined : ['auftrag_gewonnen', 'bezahlt', 'uebergabe_bestaetigt'].includes(s) ? 'ok' : 'gold');

leads.get('/posteingang', async (c) => {
  const ctx = ctxOf(c);
  const filter = c.req.query('projekt');
  const st = c.req.query('status');
  const projects = await listProjects(ctx);
  const rows = await listLeads(ctx, { projectId: filter === 'unbekannt' ? null : filter || undefined, status: st ? [st] : undefined });
  const pname = new Map(projects.map((p) => [p.id, p.name]));
  const errors = (await ctx.db.prepare(`SELECT * FROM inbox_items WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 20`).all<any>()).results;
  return page(
    c,
    'Posteingang',
    'posteingang',
    <>
      <h1>Posteingang</h1>
      <p class="muted small">Jede Anfrage kommt zuerst zu dir. Weitergeleitet wird nur, was du freigibst.</p>
      <div class="tabs">
        <a href="/posteingang" class={!filter && !st ? 'on' : ''}>Alle</a>
        <a href="/posteingang?status=neu" class={st === 'neu' ? 'on' : ''}>Neu</a>
        {projects.map((p) => (
          <a href={`/posteingang?projekt=${p.id}`} class={filter === p.id ? 'on' : ''}>
            {p.name}
          </a>
        ))}
        <a href="/posteingang?projekt=unbekannt" class={filter === 'unbekannt' ? 'on' : ''}>Quelle unbekannt</a>
      </div>
      <div class="card list">
        {rows.length ? (
          rows.map((l) => (
            <a class="item" href={`/posteingang/${l.id}`}>
              <div class="row" style="justify-content:space-between">
                <b>{l.name ?? 'Ohne Namen'}</b>
                <Pill kind={statusKind(l.status) as any}>{LEAD_STATUS[l.status]}</Pill>
              </div>
              <div class="small">
                {l.object_type ? l.object_type + ' · ' : ''}
                {l.concern ?? '–'}
              </div>
              <div class="tiny muted">
                {dateDe(l.received_at, true)} · {SOURCE_LABEL[l.source] ?? l.source} · {l.project_id ? pname.get(l.project_id) : 'Quelle unbekannt'}
                {l.duplicate_of ? ' · mögliche Dublette' : ''}
              </div>
            </a>
          ))
        ) : (
          <p class="muted">Keine Anfragen.</p>
        )}
      </div>
      <details>
        <summary>Anfrage manuell erfassen (z. B. Telefon)</summary>
        <form method="post" action="/posteingang/neu" class="stack">
          <label>
            Projekt
            <select name="project_id">
              <option value="">Quelle unbekannt</option>
              {projects.map((p) => (
                <option value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label>
            Herkunft
            <select name="source">
              {Object.entries(SOURCE_LABEL).map(([k, v]) => (
                <option value={k} selected={k === 'telefon'}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <div class="grid2">
            <label>
              Name
              <input type="text" name="name" />
            </label>
            <label>
              Telefon
              <input type="tel" name="phone" />
            </label>
            <label>
              E-Mail
              <input type="email" name="email" />
            </label>
            <label>
              Erreichbarkeit
              <input type="text" name="reachability" placeholder="z. B. werktags ab 17 Uhr" />
            </label>
            <label>
              Objekt
              <input type="text" name="object_type" />
            </label>
            <label>
              Ort
              <input type="text" name="location" />
            </label>
          </div>
          <label>
            Anliegen
            <textarea name="concern"></textarea>
          </label>
          <button class="btn">Erfassen</button>
        </form>
      </details>
      {errors.length ? (
        <details open>
          <summary>Meldungen und Fehler ({errors.length})</summary>
          {errors.map((e) => (
            <div style="border-bottom:1px solid var(--line);padding:8px 0">
              <Pill kind={e.kind === 'fehler' ? 'err' : 'warn'}>{e.kind}</Pill> <b>{e.title}</b>
              <div class="small">{e.body}</div>
              {e.next_action ? <div class="small muted">Nächster Schritt: {e.next_action}</div> : null}
              <form method="post" action={`/meldung/${e.id}/erledigt`} class="row" style="margin-top:6px">
                {e.link ? (
                  <a class="btn small ghost" href={e.link}>
                    Öffnen
                  </a>
                ) : null}
                <button class="btn small ghost">Erledigt</button>
              </form>
            </div>
          ))}
        </details>
      ) : null}
    </>,
  );
});

leads.post('/posteingang/neu', (c) =>
  act(c, async () => {
    const f = await form(c);
    const r = await ingestLead(ctxOf(c), {
      projectId: str(f.project_id) || null,
      source: str(f.source) || 'manuell',
      name: str(f.name),
      phone: str(f.phone),
      email: str(f.email),
      concern: str(f.concern),
      objectType: str(f.object_type),
      location: str(f.location),
      reachability: str(f.reachability),
    });
    return done(c, `/posteingang/${r.id}`, r.duplicateOf ? 'Erfasst – mögliche Dublette markiert.' : 'Anfrage erfasst.');
  }),
);

leads.get('/posteingang/:id', async (c) => {
  const ctx = ctxOf(c);
  const l = await getLead(ctx, c.req.param('id'));
  if (!l) return c.notFound();
  const projects = await listProjects(ctx);
  const project = projects.find((p) => p.id === l.project_id);
  const events = await leadEvents(ctx, l.id);
  const handoff = await ctx.db.prepare(`SELECT * FROM handoffs WHERE lead_id=? ORDER BY created_at DESC`).bind(l.id).first<any>();
  const creative = l.creative_id ? await ctx.db.prepare(`SELECT label, headline FROM creatives WHERE id=?`).bind(l.creative_id).first<any>() : null;
  const dup = l.duplicate_of ? await getLead(ctx, l.duplicate_of) : null;
  const shareHref = (h: any) => {
    const text = encodeURIComponent(h.message);
    const digits = h.recipient.replace(/[^\d+]/g, '').replace(/^0(?=\d)/, '+49').replace(/^\+/, '');
    if (h.recipient_channel === 'whatsapp') return `https://wa.me/${digits}?text=${text}`;
    if (h.recipient_channel === 'sms') return `sms:${h.recipient.replace(/\s/g, '')}?&body=${text}`;
    return `mailto:${h.recipient}?subject=${encodeURIComponent('Rückrufbitte')}&body=${text}`;
  };
  return page(
    c,
    'Anfrage',
    'posteingang',
    <>
      <Back href="/posteingang" label="Posteingang" />
      <div class="row" style="justify-content:space-between">
        <h1 style="margin:0">{l.name ?? 'Anfrage ohne Namen'}</h1>
        <Pill kind={statusKind(l.status) as any}>{LEAD_STATUS[l.status]}</Pill>
      </div>
      <p class="muted small">
        {project ? project.name : 'Quelle unbekannt'} · {SOURCE_LABEL[l.source] ?? l.source}
        {l.source_detail ? ` (${l.source_detail})` : ''} · {dateDe(l.received_at, true)}
      </p>
      {dup ? (
        <div class="flash">
          Mögliche Dublette von <a href={`/posteingang/${dup.id}`}>{dup.name ?? 'früherer Anfrage'}</a> vom {dateDe(dup.received_at)} (gleiche Telefonnummer oder E-Mail).
        </div>
      ) : null}
      <div class="card">
        <table>
          <tbody>
            <tr><th>Anliegen</th><td>{l.concern ?? '–'}</td></tr>
            <tr><th>Objekt</th><td>{l.object_type ?? '–'}</td></tr>
            <tr><th>Ort</th><td>{l.location ?? '–'}</td></tr>
            <tr><th>Telefon</th><td>{l.phone ? <a href={`tel:${l.phone}`}>{l.phone}</a> : '–'}</td></tr>
            <tr><th>E-Mail</th><td>{l.email ? <a href={`mailto:${l.email}`}>{l.email}</a> : '–'}</td></tr>
            <tr><th>Erreichbar</th><td>{l.reachability ?? '–'}</td></tr>
            <tr><th>Anzeige</th><td>{creative ? `${creative.label}: ${creative.headline}` : l.source === 'anzeige' ? 'nicht zuordenbar' : '–'}</td></tr>
          </tbody>
        </table>
      </div>

      {!l.project_id ? (
        <form method="post" action={`/posteingang/${l.id}/zuordnen`} class="card stack">
          <label>
            Diese Quelle ist unbekannt. Welchem Projekt gehört die Anfrage?
            <select name="project_id" required>
              {projects.map((p) => (
                <option value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <button class="btn small">Zuordnen</button>
        </form>
      ) : null}

      {['neu', 'qualifiziert', 'rueckfrage', 'unpassend'].includes(l.status) ? (
        <div class="card">
          <h3>Deine Entscheidung</h3>
          <form method="post" action={`/posteingang/${l.id}/entscheidung`} class="stack">
            <div class="grid2">
              <button class="btn ghost" name="d" value="qualifiziert">Qualifiziert</button>
              <button class="btn ghost" name="d" value="rueckfrage">Rückfrage</button>
              <button class="btn ghost" name="d" value="unpassend">Unpassend</button>
              <button class="btn gold" name="d" value="zur_uebergabe">Zur Übergabe freigeben</button>
            </div>
            <input type="text" name="note" placeholder="Notiz (optional)" />
          </form>
        </div>
      ) : null}

      {l.status === 'zur_uebergabe' && !handoff ? (
        <form method="post" action={`/posteingang/${l.id}/uebergabe`} class="card">
          <h3>Übergabe vorbereiten</h3>
          <p class="small muted">
            Modus: {project?.handoff_mode === 'nummer_weitergeben' ? 'Interessent erhält die Nummer des Kunden und ruft selbst an.' : 'Rückrufbitte an den Kunden.'} Du siehst Empfänger und Nachricht vor dem Versand.
          </p>
          <button class="btn gold">Rückrufbitte erstellen</button>
        </form>
      ) : null}

      {handoff ? (
        <div class="card">
          <h3>Übergabe</h3>
          <p class="small">
            Empfänger: <b>{handoff.recipient}</b> ({handoff.recipient_channel}) ·{' '}
            {handoff.status === 'bestaetigt' ? <Pill kind="ok">bestätigt {dateDe(handoff.confirmed_at, true)}</Pill> : handoff.status === 'geteilt_unbestaetigt' ? <Pill kind="warn">Teilen geöffnet – nicht bestätigt</Pill> : <Pill kind="gold">vorbereitet</Pill>}
          </p>
          {handoff.status !== 'bestaetigt' ? (
            <>
              <form method="post" action={`/uebergabe/${handoff.id}/text`} class="stack">
                <textarea name="message" rows={8}>{handoff.message}</textarea>
                <button class="btn small ghost">Text speichern</button>
              </form>
              <form method="post" action={`/uebergabe/${handoff.id}/teilen`} class="row" style="margin-top:10px">
                <input type="hidden" name="href" value={shareHref(handoff)} />
                <button class="btn">Teilen ({handoff.recipient_channel === 'whatsapp' ? 'WhatsApp' : handoff.recipient_channel === 'sms' ? 'SMS' : 'E-Mail'})</button>
              </form>
              <p class="tiny muted">Ein geöffneter Teilen-Dialog ist noch keine Übergabe. Bestätige erst, wenn die Nachricht wirklich gesendet wurde.</p>
              <form method="post" action={`/uebergabe/${handoff.id}/bestaetigen`}>
                <button class="btn gold">Übergabe bestätigen</button>
              </form>
            </>
          ) : (
            <pre class="msg">{handoff.message}</pre>
          )}
        </div>
      ) : null}

      {['uebergabe_bestaetigt', 'gespraech_gefuehrt', 'angebot_erstellt', 'auftrag_gewonnen', 'bezahlt', 'verloren'].includes(l.status) ? (
        <form method="post" action={`/posteingang/${l.id}/ergebnis`} class="card stack" id="ergebnis">
          <h3>Rückmeldung vom Kunden</h3>
          <select name="status">
            {['gespraech_gefuehrt', 'angebot_erstellt', 'auftrag_gewonnen', 'bezahlt', 'verloren'].map((s) => (
              <option value={s} selected={s === l.status}>
                {LEAD_STATUS[s]}
              </option>
            ))}
          </select>
          <div class="grid2">
            <label>
              Auftragswert für den Kunden <span class="muted">(optional)</span>
              <input type="text" inputmode="decimal" name="won" placeholder="z. B. 890" value={l.won_value_cents ? String(l.won_value_cents / 100).replace('.', ',') : ''} />
            </label>
            <label>
              Honorar des Kunden <span class="muted">(optional)</span>
              <input type="text" inputmode="decimal" name="fee" value={l.fee_cents ? String(l.fee_cents / 100).replace('.', ',') : ''} />
            </label>
          </div>
          <input type="text" name="note" placeholder="Notiz" />
          <button class="btn">Speichern</button>
          {l.won_value_cents ? <p class="small muted">Bisher erfasst: {euro(l.won_value_cents)}</p> : null}
        </form>
      ) : null}

      <details open>
        <summary>Verlauf</summary>
        <div class="timeline">
          {events.map((e) => (
            <div>
              <span class="tiny muted">{dateDe(e.at, true)}</span>
              <br />
              {LEAD_STATUS[e.kind] ?? e.kind.replace(/_/g, ' ')}
              {e.detail ? <span class="muted"> · {e.detail}</span> : null}
            </div>
          ))}
        </div>
      </details>
    </>,
  );
});

leads.post('/posteingang/:id/zuordnen', (c) =>
  act(c, async () => {
    const f = await form(c);
    await assignLead(ctxOf(c), c.req.param('id'), str(f.project_id));
    return done(c, `/posteingang/${c.req.param('id')}`, 'Zugeordnet.');
  }),
);

leads.post('/posteingang/:id/entscheidung', (c) =>
  act(c, async () => {
    const f = await form(c);
    const d = str(f.d) as any;
    await decideLead(ctxOf(c), c.req.param('id'), d, str(f.note) || undefined);
    return done(c, `/posteingang/${c.req.param('id')}`, d === 'zur_uebergabe' ? 'Freigegeben. Jetzt die Rückrufbitte vorbereiten.' : 'Entscheidung gespeichert.');
  }),
);

leads.post('/posteingang/:id/uebergabe', (c) =>
  act(c, async () => {
    await prepareHandoff(ctxOf(c), c.req.param('id'));
    return done(c, `/posteingang/${c.req.param('id')}`, 'Nachricht vorbereitet. Bitte prüfen, teilen und danach bestätigen.');
  }),
);

leads.post('/uebergabe/:hid/text', async (c) => {
  const ctx = ctxOf(c);
  const f = await form(c);
  await updateHandoffMessage(ctx, c.req.param('hid'), str(f.message));
  const h = await ctx.db.prepare(`SELECT lead_id FROM handoffs WHERE id=?`).bind(c.req.param('hid')).first<{ lead_id: string }>();
  return done(c, `/posteingang/${h?.lead_id}`, 'Text gespeichert.');
});

leads.post('/uebergabe/:hid/teilen', async (c) => {
  const ctx = ctxOf(c);
  const f = await form(c);
  await markShared(ctx, c.req.param('hid'));
  const href = str(f.href);
  if (!/^(https:\/\/wa\.me\/|sms:|mailto:)/.test(href)) return c.text('Ungültiger Link', 400);
  return c.redirect(href, 303);
});

leads.post('/uebergabe/:hid/bestaetigen', async (c) => {
  const ctx = ctxOf(c);
  await confirmHandoff(ctx, c.req.param('hid'));
  const h = await ctx.db.prepare(`SELECT lead_id FROM handoffs WHERE id=?`).bind(c.req.param('hid')).first<{ lead_id: string }>();
  return done(c, `/posteingang/${h?.lead_id}`, 'Übergabe bestätigt.');
});

leads.post('/posteingang/:id/ergebnis', (c) =>
  act(c, async () => {
    const f = await form(c);
    await recordOutcome(ctxOf(c), c.req.param('id'), { status: str(f.status) as any, wonValueCents: parseEuro(str(f.won)), feeCents: parseEuro(str(f.fee)), note: str(f.note) || undefined });
    return done(c, `/posteingang/${c.req.param('id')}`, 'Ergebnis gespeichert.');
  }),
);
