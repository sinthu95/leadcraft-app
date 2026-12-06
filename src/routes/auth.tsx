/** @jsxImportSource hono/jsx */
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { CSS } from '../ui/layout';
import { createSession, destroySession, recordFailedAttempt, SESSION_COOKIE, setupPassword, storedHash, tooManyAttempts, verifyPassword } from '../lib/auth';
import { ctxOf, router, str, type C } from '../web';

export const auth = router();

const Shell = (p: { title: string; children?: any }) => (
  <html lang="de">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="robots" content="noindex, nofollow" />
      <title>{p.title} · S&amp;S Leadcraft</title>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
    </head>
    <body style="padding:0">
      <main style="max-width:420px;padding-top:12vh">
        <p class="brand" style="font-size:1.1rem">S&amp;S LEADCRAFT</p>
        {p.children}
      </main>
    </body>
  </html>
);

function cookieOpts(c: C) {
  const secure = new URL(c.req.url).protocol === 'https:';
  return { httpOnly: true, secure, sameSite: 'Strict' as const, path: '/', maxAge: 30 * 86400 };
}

auth.get('/login', async (c) => {
  const ctx = ctxOf(c);
  if (!(await storedHash(ctx))) return c.redirect('/einrichtung');
  const err = c.req.query('err');
  return c.html(
    <Shell title="Anmelden">
      <h1>Anmelden</h1>
      {err ? <div class="flash err">{err}</div> : null}
      <form method="post" action="/login" class="stack card">
        <label>
          Passwort
          <input type="password" name="password" autocomplete="current-password" required autofocus />
        </label>
        <button class="btn gold">Anmelden</button>
      </form>
      <p class="tiny muted">Privater Zugang nur für den Inhaber.</p>
    </Shell>,
  );
});

auth.post('/login', async (c) => {
  const ctx = ctxOf(c);
  const ip = c.req.header('cf-connecting-ip') ?? 'lokal';
  if (await tooManyAttempts(ctx, ip)) return c.redirect('/login?err=' + encodeURIComponent('Zu viele Versuche. Bitte 15 Minuten warten.'), 303);
  const body = await c.req.parseBody();
  const hash = await storedHash(ctx);
  if (!hash || !(await verifyPassword(str(body.password), hash))) {
    await recordFailedAttempt(ctx, ip);
    return c.redirect('/login?err=' + encodeURIComponent('Passwort falsch.'), 303);
  }
  const token = await createSession(ctx, c.req.header('user-agent') ?? null);
  setCookie(c, SESSION_COOKIE, token, cookieOpts(c));
  return c.redirect('/', 303);
});

auth.post('/logout', async (c) => {
  await destroySession(ctxOf(c), getCookie(c, SESSION_COOKIE));
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.redirect('/login', 303);
});

/**
 * Ersteinrichtung: nur solange kein Passwort existiert, und nur lokal oder im Demomodus.
 * Im Livebetrieb wird das Passwort als Secret OPERATOR_PASSWORD_HASH gesetzt (npm run passwort).
 */
function setupAllowed(c: C, code?: string) {
  const host = new URL(c.req.url).hostname;
  if (host === 'localhost' || host === '127.0.0.1') return true;
  // Online: Ersteinrichtung nur mit dem Einrichtungscode, damit niemand vor dir ein Passwort setzt
  const expected = ctxOf(c).env.SETUP_CODE;
  return ctxOf(c).demo && !!expected && code === expected;
}

auth.get('/einrichtung', async (c) => {
  const ctx = ctxOf(c);
  if (await storedHash(ctx)) return c.redirect('/login');
  const code = c.req.query('code') ?? '';
  if (!setupAllowed(c, code)) return c.text('Einrichtung nur mit dem Link, den du von Claude bekommen hast (oder OPERATOR_PASSWORD_HASH als Secret setzen, siehe README).', 403);
  const err = c.req.query('err');
  return c.html(
    <Shell title="Einrichtung">
      <h1>Willkommen</h1>
      <p>Lege dein Passwort für die private App fest. Nur du hast Zugang.</p>
      {err ? <div class="flash err">{err}</div> : null}
      <form method="post" action="/einrichtung" class="stack card">
        <input type="hidden" name="code" value={code} />
        <label>
          Neues Passwort <span class="muted">(mind. 12 Zeichen)</span>
          <input type="password" name="password" autocomplete="new-password" minlength={12} required />
        </label>
        <button class="btn gold">Speichern und anmelden</button>
      </form>
    </Shell>,
  );
});

auth.post('/einrichtung', async (c) => {
  const ctx = ctxOf(c);
  const body = await c.req.parseBody();
  if (!setupAllowed(c, str(body.code))) return c.text('Nicht erlaubt', 403);
  try {
    await setupPassword(ctx, str(body.password));
  } catch (e: any) {
    return c.redirect(`/einrichtung?code=${encodeURIComponent(str(body.code))}&err=` + encodeURIComponent(e.message), 303);
  }
  const token = await createSession(ctx, c.req.header('user-agent') ?? null);
  setCookie(c, SESSION_COOKIE, token, cookieOpts(c));
  return c.redirect('/', 303);
});
