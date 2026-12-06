/**
 * Geplante Läufe (Cron stündlich, in der Demo nach "Zeit vorstellen").
 * Jeder Schritt ist idempotent; ein Fehler in einem Projekt stoppt die anderen nicht.
 */
import type { Ctx } from './lib/core';
import { addDays, audit, getSetting, inboxItem, nowIso } from './lib/core';
import { drainOutbox } from './lib/outbox';
import { advanceProject } from './domain/assistant';
import { enforceLimits, runOptimization } from './domain/ads';
import { monthlyBillingRun } from './domain/billing';
import { runAgentJobs } from './domain/agents';

export async function runScheduled(ctx: Ctx) {
  const projects = (await ctx.db.prepare(`SELECT id, name, phase AS status FROM projects WHERE phase NOT IN ('archiviert')`).all<{ id: string; name: string; status: string }>()).results;
  for (const p of projects) {
    try {
      await enforceLimits(ctx, p.id);
      if (p.status === 'aktiv') await runOptimization(ctx, p.id);
      await advanceProject(ctx, p.id);
    } catch (e) {
      await inboxItem(ctx, {
        projectId: p.id,
        kind: 'fehler',
        title: `Geplanter Lauf für ${p.name} fehlgeschlagen`,
        body: String((e as Error)?.message ?? e),
        nextAction: 'Projekt öffnen und den letzten Schritt prüfen. Der Lauf wird in einer Stunde wiederholt.',
        link: `/p/${p.id}`,
        dedupeKey: `job_fehler:${p.id}:${nowIso(ctx).slice(0, 13)}`,
      });
    }
  }
  await runAgentJobs(ctx);
  await drainOutbox(ctx);

  // Monatslauf ab dem 1. eines Monats für den Vormonat (idempotent über job_runs)
  const dayOfMonth = Number(new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: 'numeric' }).format(ctx.now));
  if (dayOfMonth <= 5) await monthlyBillingRun(ctx);

  await retention(ctx);
}

/** Aufbewahrung: unpassende Anfragen nach N Monaten anonymisieren, abgelaufene Sitzungen und Links aufräumen. */
export async function retention(ctx: Ctx) {
  const months = Number((await getSetting(ctx, 'retention.unpassend_monate')) ?? '6');
  const cutoff = addDays(ctx.now, -30 * months).toISOString();
  const r = await ctx.db
    .prepare(`UPDATE leads SET name='(gelöscht)', email=NULL, phone=NULL, concern=NULL, raw=NULL, location=NULL, reachability=NULL WHERE status='unpassend' AND updated_at < ? AND name IS NOT '(gelöscht)'`)
    .bind(cutoff)
    .run();
  if (r.meta.changes) await audit(ctx, null, 'app', 'aufbewahrung', `${r.meta.changes} unpassende Anfragen nach ${months} Monaten anonymisiert`);
  await ctx.db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).bind(nowIso(ctx)).run();
  await ctx.db.prepare(`DELETE FROM login_attempts WHERE at < ?`).bind(addDays(ctx.now, -1).toISOString()).run();
  await ctx.db.prepare(`UPDATE upload_links SET revoked=1 WHERE expires_at < ? AND revoked=0`).bind(nowIso(ctx)).run();
}
