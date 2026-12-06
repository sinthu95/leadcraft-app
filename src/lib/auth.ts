/**
 * Betreiberzugang: genau ein Benutzer (Inhaber). Passwort als PBKDF2-Hash,
 * Sitzung als zufälliges Token in einem HttpOnly-Cookie; in D1 liegt nur der Hash.
 * Fehlversuche je IP werden begrenzt.
 */
import type { Ctx } from './core';
import { addDays, getSetting, nowIso, randomToken, sha256Hex, setSetting } from './core';

const ITER = 100_000;
export const SESSION_COOKIE = 'lc_session';
const SESSION_DAYS = 30;
const MAX_ATTEMPTS = 8; // je 15 Minuten und IP

function b64(buf: ArrayBuffer | Uint8Array) {
  const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return btoa(String.fromCharCode(...a));
}
function unb64(s: string) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function pbkdf2(password: string, salt: Uint8Array, iter: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt, ITER);
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(bits)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, iterS, saltS, hashS] = stored.split('$');
  if (alg !== 'pbkdf2') return false;
  const bits = new Uint8Array(await pbkdf2(password, unb64(saltS), Number(iterS)));
  const expected = unb64(hashS);
  if (bits.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < bits.length; i++) diff |= bits[i] ^ expected[i];
  return diff === 0;
}

/** Gespeicherter Hash: Secret hat Vorrang vor der Ersteinrichtung in D1. */
export async function storedHash(ctx: Ctx): Promise<string | null> {
  return ctx.env.OPERATOR_PASSWORD_HASH || (await getSetting(ctx, 'operator_password_hash'));
}

/** Ersteinrichtung ist nur erlaubt, solange noch kein Passwort existiert. */
export async function setupPassword(ctx: Ctx, password: string) {
  if (await storedHash(ctx)) throw new Error('Passwort ist bereits eingerichtet.');
  if (password.length < 12) throw new Error('Bitte mindestens 12 Zeichen verwenden.');
  await setSetting(ctx, 'operator_password_hash', await hashPassword(password));
}

export async function tooManyAttempts(ctx: Ctx, ip: string): Promise<boolean> {
  const since = new Date(ctx.now.getTime() - 15 * 60_000).toISOString();
  const r = await ctx.db.prepare(`SELECT COUNT(*) AS n FROM login_attempts WHERE ip=? AND at>?`).bind(ip, since).first<{ n: number }>();
  return (r?.n ?? 0) >= MAX_ATTEMPTS;
}

export async function recordFailedAttempt(ctx: Ctx, ip: string) {
  await ctx.db.prepare(`INSERT INTO login_attempts (ip, at) VALUES (?,?)`).bind(ip, nowIso(ctx)).run();
}

export async function createSession(ctx: Ctx, userAgent: string | null): Promise<string> {
  const token = randomToken(32);
  await ctx.db
    .prepare(`INSERT INTO sessions (id_hash, created_at, expires_at, user_agent) VALUES (?,?,?,?)`)
    .bind(await sha256Hex(token), nowIso(ctx), addDays(new Date(), SESSION_DAYS).toISOString(), userAgent?.slice(0, 200) ?? null)
    .run();
  return token;
}

export async function validSession(ctx: Ctx, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  // Ablauf gegen echte Zeit, nicht gegen die Demo-Uhr
  const r = await ctx.db
    .prepare(`SELECT expires_at FROM sessions WHERE id_hash=?`)
    .bind(await sha256Hex(token))
    .first<{ expires_at: string }>();
  return !!r && r.expires_at > new Date().toISOString();
}

export async function destroySession(ctx: Ctx, token: string | undefined) {
  if (!token) return;
  await ctx.db.prepare(`DELETE FROM sessions WHERE id_hash=?`).bind(await sha256Hex(token)).run();
}

/** HMAC-Prüfung für Webhooks (Formular, Telefonie, Mail-Eingang). */
export async function verifyHmac(secret: string, body: string, signatureHex: string | null): Promise<boolean> {
  if (!signatureHex) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const sig = signatureHex.match(/.{2}/g)?.map((h) => parseInt(h, 16));
  if (!sig) return false;
  return crypto.subtle.verify('HMAC', key, new Uint8Array(sig), new TextEncoder().encode(body));
}

export async function signHmac(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(s), (x) => x.toString(16).padStart(2, '0')).join('');
}
