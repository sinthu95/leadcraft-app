/** Einstiegspunkt: Hono-App für Betreiber-Oberfläche, öffentliche Kundenlinks und geplante Läufe. */
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { type Env, makeCtx } from './lib/core';
import { SESSION_COOKIE, validSession } from './lib/auth';
import type { AppEnv } from './web';
import { isSeeded, seedDemo } from './domain/demo';
import { auth } from './routes/auth';
import { pub } from './routes/public';
import { today } from './routes/today';
import { leads } from './routes/leads';
import { projects } from './routes/projects';
import { campaign } from './routes/campaign';
import { billing } from './routes/billing';
import { settings } from './routes/settings';
import { ops } from './routes/operations';
import { agents } from './routes/agents';
import { runScheduled } from './jobs';

const PUBLIC = [/^\/login$/, /^\/einrichtung$/, /^\/u\//, /^\/f\//, /^\/lp\//, /^\/api\/inbound\//, /^\/chat\//, /^\/manifest\.webmanifest$/, /^\/favicon\.ico$/];

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  const ctx = await makeCtx(c.env);
  c.set('ctx', ctx);
  if (ctx.demo && !(await isSeeded(ctx))) await seedDemo(ctx);
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  if (!c.res.headers.get('X-Frame-Options')) c.header('X-Frame-Options', 'DENY');
});

app.use('*', async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (PUBLIC.some((r) => r.test(path))) return next();
  const ok = await validSession(c.get('ctx'), getCookie(c, SESSION_COOKIE));
  if (!ok) {
    if (c.req.method === 'GET') return c.redirect('/login?weiter=' + encodeURIComponent(path), 302);
    return c.text('Nicht angemeldet', 401);
  }
  // Schutz gegen fremde Formulare (CSRF): POST nur von der eigenen Herkunft
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('origin');
    if (origin && origin !== new URL(c.req.url).origin) return c.text('Herkunft nicht erlaubt', 403);
  }
  c.header('Cache-Control', 'no-store');
  return next();
});

app.route('/', auth);
app.route('/', pub);
app.route('/', today);
app.route('/', leads);
app.route('/', projects);
app.route('/', campaign);
app.route('/', billing);
app.route('/', settings);
app.route('/', ops);
app.route('/', agents);

app.notFound((c) => c.text('Seite nicht gefunden', 404));
app.onError((err, c) => {
  console.error(err);
  return c.text(`Interner Fehler: ${err.message}\nDie Aktion wurde nicht ausgeführt. Bitte zurückgehen und erneut versuchen.`, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_ev: ScheduledController, env: Env, ectx: ExecutionContext) {
    ectx.waitUntil(
      (async () => {
        const ctx = await makeCtx(env);
        await runScheduled(ctx);
      })(),
    );
  },
} satisfies ExportedHandler<Env>;

export { app };
