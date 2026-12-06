/** @jsxImportSource hono/jsx */
/** Gemeinsame Web-Helfer: Kontext, Seitenrahmen, Rückmeldungen, Formularlesen. */
import type { Context } from 'hono';
import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { type Ctx, type Env, dateDe, UserError } from './lib/core';
import { Layout } from './ui/layout';

export type AppEnv = { Bindings: Env; Variables: { ctx: Ctx } };
export type C = Context<AppEnv>;
export const router = () => new Hono<AppEnv>();

export function ctxOf(c: C): Ctx {
  return c.get('ctx');
}

export async function page(c: C, title: string, active: string, body: Child) {
  const ctx = ctxOf(c);
  const ok = c.req.query('ok');
  const err = c.req.query('err');
  const n = await ctx.db.prepare(`SELECT COUNT(*) n FROM leads WHERE status='neu'`).first<{ n: number }>();
  return c.html(
    <Layout title={title} active={active} demo={ctx.demo} demoTime={dateDe(ctx.now.toISOString(), true)} flash={err ? { kind: 'err', text: err } : ok ? { text: ok } : null} badge={n?.n ?? 0}>
      {body}
    </Layout>,
  );
}

export function back(c: C, fallback = '/') {
  const ref = c.req.header('referer');
  try {
    if (ref) {
      const u = new URL(ref);
      if (u.host === new URL(c.req.url).host) return u.pathname + u.search.replace(/([?&])(ok|err)=[^&]*/g, '$1').replace(/[?&]+$/, '');
    }
  } catch {
    /* ignorieren */
  }
  return fallback;
}

export function withMsg(path: string, kind: 'ok' | 'err', msg: string) {
  const [base, hash] = path.split('#');
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}${kind}=${encodeURIComponent(msg)}${hash ? '#' + hash : ''}`;
}

export function done(c: C, path: string, msg: string) {
  return c.redirect(withMsg(path, 'ok', msg), 303);
}

/** Fachliche Fehler als Hinweis anzeigen, technische Fehler weiterreichen. */
export async function act(c: C, fn: () => Promise<Response>, fallback?: string): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof UserError) return c.redirect(withMsg(back(c, fallback ?? '/'), 'err', e.message), 303);
    throw e;
  }
}

export async function form(c: C): Promise<Record<string, string | string[] | File>> {
  const fd = await c.req.formData();
  const out: Record<string, any> = {};
  for (const [k, v] of fd.entries()) {
    if (k.endsWith('[]')) (out[k.slice(0, -2)] ??= []).push(v);
    else out[k] = v;
  }
  return out;
}

export const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
export const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x: string) => x.trim()) : typeof v === 'string' && v.trim() ? [v.trim()] : []);
