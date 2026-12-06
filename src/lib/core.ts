import { type FileStore, d1Store, r2Store } from './filestore';
/**
 * Kern: Umgebung, Kontext je Anfrage, IDs, Uhr (mit Demo-Zeitsprung), JSON- und Geldhelfer, Protokoll.
 */

export interface Env {
  DB: D1Database;
  FILES?: R2Bucket;
  SETUP_CODE?: string;
  DEMO_MODE?: string;
  APP_URL?: string;
  OPERATOR_PASSWORD_HASH?: string;
  SESSION_SECRET?: string;
  WEBHOOK_SECRET?: string;
  META_ACCESS_TOKEN?: string;
  LEXOFFICE_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  RESEND_API_KEY?: string;
  NOTIFY_EMAIL?: string;
  NOTIFY_FROM_EMAIL?: string;
  ANTHROPIC_API_KEY?: string;
}

export interface Ctx {
  env: Env;
  db: D1Database;
  files: FileStore;
  demo: boolean;
  /** Aktuelle Zeit der App. Im Demomodus um den eingestellten Zeitsprung verschoben. */
  now: Date;
  appUrl: string;
}

export async function makeCtx(env: Env, real = new Date()): Promise<Ctx> {
  const demo = env.DEMO_MODE !== 'false';
  let now = real;
  if (demo) {
    const row = await env.DB.prepare(`SELECT value FROM settings WHERE key='demo_offset_hours'`).first<{ value: string }>();
    const h = row ? Number(row.value) : 0;
    if (h) now = new Date(real.getTime() + h * 3600_000);
  }
  return { env, db: env.DB, files: env.FILES ? r2Store(env.FILES) : d1Store(env.DB), demo, now, appUrl: env.APP_URL ?? 'http://localhost:8787' };
}

export const iso = (d: Date) => d.toISOString();
export const nowIso = (ctx: Ctx) => ctx.now.toISOString();
export const today = (ctx: Ctx) => ctx.now.toISOString().slice(0, 10);
export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86400_000);
export const addHours = (d: Date, h: number) => new Date(d.getTime() + h * 3600_000);
export const monthKey = (d: Date) => d.toISOString().slice(0, 7);

export function id(prefix: string): string {
  const b = crypto.getRandomValues(new Uint8Array(10));
  return prefix + '_' + Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 16);
}

export function randomToken(bytes = 32): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(data: string | ArrayBuffer | Uint8Array): Promise<string> {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, '0')).join('');
}

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export function euro(cents: number | null | undefined): string {
  if (cents == null) return '–';
  return (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
}

/** "1.000,50" / "1000" / "1.000 €" -> Cent. Liefert null bei ungültiger Eingabe. */
export function parseEuro(input: string | null | undefined): number | null {
  if (!input) return null;
  const s = input.replace(/[€\s]/g, '').replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

export function dateDe(isoStr: string | null | undefined, withTime = false): string {
  if (!isoStr) return '–';
  const d = new Date(isoStr);
  const opts: Intl.DateTimeFormatOptions = { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString('de-DE', opts);
}

export async function audit(ctx: Ctx, projectId: string | null, actor: string, action: string, detail?: unknown) {
  await ctx.db
    .prepare(`INSERT INTO audit_log (id, project_id, actor, action, detail, at) VALUES (?,?,?,?,?,?)`)
    .bind(id('log'), projectId, actor, action, detail == null ? null : typeof detail === 'string' ? detail : JSON.stringify(detail), nowIso(ctx))
    .run();
}

export async function inboxItem(
  ctx: Ctx,
  i: { projectId: string | null; kind: 'fehler' | 'pruefung' | 'hinweis' | 'erledigt'; title: string; body: string; nextAction?: string; link?: string; dedupeKey?: string },
) {
  await ctx.db
    .prepare(
      `INSERT INTO inbox_items (id, project_id, kind, title, body, next_action, link, dedupe_key, created_at)
       VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(dedupe_key) DO NOTHING`,
    )
    .bind(id('inb'), i.projectId, i.kind, i.title, i.body, i.nextAction ?? null, i.link ?? null, i.dedupeKey ?? null, nowIso(ctx))
    .run();
}

export async function getSetting(ctx: Ctx, key: string): Promise<string | null> {
  const r = await ctx.db.prepare(`SELECT value FROM settings WHERE key=?`).bind(key).first<{ value: string }>();
  return r?.value ?? null;
}

export async function setSetting(ctx: Ctx, key: string, value: string) {
  await ctx.db.prepare(`INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).bind(key, value).run();
}

export class UserError extends Error {}
