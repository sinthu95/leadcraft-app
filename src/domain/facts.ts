/**
 * Bestätigtes Projektwissen. Nur status='bestaetigt' darf in Texte, Anzeigen oder Rechnungen einfließen.
 * 'vorschlag' sind Hinweise (z. B. aus der Website oder einer Gesprächsnotiz), die der Inhaber bestätigen muss.
 */
import type { Ctx } from '../lib/core';
import { audit, getSetting, nowIso, parseJson, setSetting } from '../lib/core';
import { factDef } from './catalog';

export type FactStatus = 'bestaetigt' | 'vorschlag' | 'uebersprungen';
export interface Fact {
  key: string;
  value: any;
  status: FactStatus;
  source: string;
  updated_at: string;
}

export async function getFacts(ctx: Ctx, projectId: string): Promise<Record<string, Fact>> {
  const rows = await ctx.db.prepare(`SELECT key, value, status, source, updated_at FROM facts WHERE project_id=?`).bind(projectId).all<any>();
  const out: Record<string, Fact> = {};
  for (const r of rows.results) out[r.key] = { ...r, value: parseJson(r.value, null) };
  for (const key of ['agentur.steuerstatus']) {
    const s = await getSetting(ctx, `fact:${key}`);
    if (s) out[key] = parseJson(s, null as any);
  }
  return out;
}

/** Nur bestätigte Werte, für Textgenerierung */
export function confirmed(facts: Record<string, Fact>): Record<string, any> {
  const o: Record<string, any> = {};
  for (const [k, f] of Object.entries(facts)) if (f.status === 'bestaetigt') o[k] = f.value;
  return o;
}

export async function setFact(ctx: Ctx, projectId: string, key: string, value: unknown, status: FactStatus, source: string, actor = 'inhaber') {
  const def = factDef(key);
  if (def?.agency) {
    await setSetting(ctx, `fact:${key}`, JSON.stringify({ key, value, status, source, updated_at: nowIso(ctx) }));
  } else {
    await ctx.db
      .prepare(
        `INSERT INTO facts (project_id, key, value, status, source, updated_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(project_id, key) DO UPDATE SET value=excluded.value, status=excluded.status, source=excluded.source, updated_at=excluded.updated_at`,
      )
      .bind(projectId, key, JSON.stringify(value), status, source, nowIso(ctx))
      .run();
  }
  await audit(ctx, def?.agency ? null : projectId, actor, status === 'uebersprungen' ? 'angabe_uebersprungen' : status === 'vorschlag' ? 'vorschlag_erfasst' : 'angabe_bestaetigt', { key, value });
}

/** Ist die Angabe für den Assistenten erledigt? (bestätigt und ggf. passend, oder optional bewusst übersprungen) */
export function factSatisfied(facts: Record<string, Fact>, key: string): boolean {
  const f = facts[key];
  const def = factDef(key);
  if (!f) return false;
  if (f.status === 'uebersprungen') return !!def?.optional;
  if (f.status !== 'bestaetigt') return false;
  if (f.value == null || f.value === '' || (Array.isArray(f.value) && f.value.length === 0 && !def?.optional)) return false;
  return def?.satisfiedBy ? def.satisfiedBy(f.value) : true;
}

/** Vorschläge (z. B. aus Website/Notiz) für die Optionen einer Frage */
export function suggestionsFor(facts: Record<string, Fact>, key: string): { options: string[]; note?: string } {
  const f = facts[key];
  if (f?.status === 'vorschlag') {
    const v = f.value;
    if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.options)) return { options: v.options, note: v.note };
    if (Array.isArray(v)) return { options: v.map(String) };
    if (v != null) return { options: [String(v)] };
  }
  return { options: [] };
}

export function factText(v: unknown): string {
  if (v == null) return '';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') {
    const o = v as any;
    if (o.from && o.to) return `${o.from} bis ${o.to}`;
    if (typeof o.cents === 'number') return (o.cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
    return JSON.stringify(v);
  }
  return String(v);
}
