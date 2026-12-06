import { env } from 'cloudflare:test';
import { type Ctx, addDays, makeCtx, setSetting, today } from '../src/lib/core';
import { resetDemo, seedDemo } from '../src/domain/demo';
import { setFact } from '../src/domain/facts';
import { advanceProject, approveStep } from '../src/domain/assistant';

export async function fresh(): Promise<{ ctx: Ctx; daniel: string; muster: string }> {
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('demo_offset_hours','0') ON CONFLICT(key) DO UPDATE SET value='0'`).run();
  const ctx = await makeCtx(env, new Date('2026-12-07T09:00:00Z'));
  await resetDemo(ctx);
  if (!(await env.DB.prepare(`SELECT 1 FROM projects`).first())) await seedDemo(ctx);
  const rows = (await env.DB.prepare(`SELECT id, name FROM projects ORDER BY name`).all<{ id: string; name: string }>()).results;
  return { ctx, daniel: rows.find((r) => r.name.startsWith('ImmoCheck'))!.id, muster: rows.find((r) => r.name.startsWith('Musterdach'))!.id };
}

/** Uhr vorstellen, ohne den Demo-Zähler zu nutzen (Tests steuern die Zeit selbst). */
export function later(ctx: Ctx, hours: number) {
  ctx.now = new Date(ctx.now.getTime() + hours * 3600_000);
}

export async function confirmCampaignBasics(ctx: Ctx, pid: string) {
  const s = (k: string, v: unknown) => setFact(ctx, pid, k, v, 'bestaetigt', 'test');
  await s('kampagne.gutachtenart', 'Verkehrswertgutachten');
  await s('region', 'Bochum und Umgebung');
  await s('angebot.aussagen', 'Zertifizierter Sachverständiger');
  await s('kampagne.cta', 'Rückruf anfordern');
  await s('kampagne.zielseite', 'https://immocheck-nrw-vorschau.pages.dev/');
}

export async function confirmLaunchFacts(ctx: Ctx, pid: string, budgetCents = 100000, days = 28) {
  const s = (k: string, v: unknown) => setFact(ctx, pid, k, v, 'bestaetigt', 'test');
  await s('kampagne.zielgruppe', 'Eigentümer 35–70 im Raum Bochum');
  await s('kampagne.budget', { cents: budgetCents });
  await s('kampagne.werbekonto', 'act_1234567890');
  await s('kampagne.zeitraum', { from: today(ctx), to: addDays(ctx.now, days - 1).toISOString().slice(0, 10) });
  await s('kampagne.angebot', 'Kostenloses Erstgespräch');
  await s('tracking.status', 'Getestet: Testanfrage kam an');
}

/** Führt Daniels Projekt bis zum laufenden (simulierten) Bildtest. */
export async function launchDanielTest(ctx: Ctx, pid: string, budgetCents = 100000, days = 28) {
  const { uploadDemoPhotos } = await import('../src/domain/demo');
  await confirmCampaignBasics(ctx, pid);
  await uploadDemoPhotos(ctx, pid);
  await advanceProject(ctx, pid);
  await approveStep(ctx, pid, 'kampagne.text');
  await advanceProject(ctx, pid);
  await approveStep(ctx, pid, 'kampagne.anzeigen');
  await confirmLaunchFacts(ctx, pid, budgetCents, days);
  await advanceProject(ctx, pid);
  await approveStep(ctx, pid, 'kampagne.start');
}

export { setSetting };
