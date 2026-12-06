/** @jsxImportSource hono/jsx */
import { dateDe, nowIso } from '../lib/core';
import { buildToday } from '../domain/today';
import { TaskCard } from '../ui/layout';
import { ctxOf, done, page, router } from '../web';

export const today = router();

today.get('/', async (c) => {
  const ctx = ctxOf(c);
  const t = await buildToday(ctx);
  const greet = (() => {
    const h = Number(ctx.now.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false }));
    return h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend';
  })();
  return page(
    c,
    'Heute',
    'heute',
    <>
      <h1>{greet}, Sinthusan</h1>
      <div class="kpis" style="margin-bottom:14px">
        <a class="kpi" href="/posteingang" style="text-decoration:none;color:inherit">
          <b>{t.counts.leadsNew}</b>
          <span>neue Anfragen</span>
        </a>
        <div class="kpi">
          <b>{t.counts.approvals}</b>
          <span>Freigaben offen</span>
        </div>
        <div class="kpi">
          <b>{t.counts.questions}</b>
          <span>Angaben fehlen</span>
        </div>
        <a class="kpi" href="/rechnungen" style="text-decoration:none;color:inherit">
          <b>{t.counts.invoicesDue}</b>
          <span>Rechnungen fällig</span>
        </a>
      </div>

      {t.top ? (
        <>
          <p class="eyebrow muted small" style="margin:0 0 6px">Wichtigste Aufgabe jetzt</p>
          <TaskCard c={t.top} hero />
        </>
      ) : (
        <div class="card hero">
          <h2>Alles erledigt.</h2>
          <p class="muted">Keine offenen Entscheidungen. Neue Anfragen erscheinen hier zuerst.</p>
        </div>
      )}

      {t.cards.length ? (
        <>
          <h2 style="margin-top:22px">Danach</h2>
          {t.cards.slice(0, 12).map((x) => (
            <TaskCard c={x} />
          ))}
          {t.cards.length > 12 ? <p class="muted small">… und {t.cards.length - 12} weitere.</p> : null}
        </>
      ) : null}

      {t.waiting.length ? (
        <details open>
          <summary>Wartet auf Kunden ({t.waiting.length})</summary>
          {t.waiting.map((w) => (
            <p class="small">
              <b>{w.clientName}</b>: {w.title}
              <br />
              <span class="muted">{w.question}</span>{' '}
              <a href={w.action.href}>{w.action.label}</a>
            </p>
          ))}
        </details>
      ) : null}

      <details open={t.news.length > 0}>
        <summary>Neu seit deinem letzten Besuch ({t.news.length})</summary>
        {t.news.length ? (
          <div class="timeline">
            {t.news.map((n) => (
              <div>
                <span class="muted tiny">{dateDe(n.at, true)}</span>
                <br />
                {n.text}
              </div>
            ))}
          </div>
        ) : (
          <p class="muted small">Nichts Neues.</p>
        )}
      </details>

      <details>
        <summary>Was die App für dich erledigt hat (24 h)</summary>
        {t.doneByApp.length ? (
          <div class="timeline">
            {t.doneByApp.map((n) => (
              <div>
                <span class="muted tiny">{dateDe(n.at, true)}</span>
                <br />
                {n.text}
                {n.project ? <span class="muted"> · {n.project}</span> : null}
              </div>
            ))}
          </div>
        ) : (
          <p class="muted small">Noch nichts.</p>
        )}
      </details>
    </>,
  );
});

today.post('/meldung/:id/erledigt', async (c) => {
  const ctx = ctxOf(c);
  await ctx.db.prepare(`UPDATE inbox_items SET resolved_at=? WHERE id=?`).bind(nowIso(ctx), c.req.param('id')).run();
  return done(c, '/', 'Meldung als erledigt markiert.');
});
