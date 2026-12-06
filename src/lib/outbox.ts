/**
 * Externe Aktionen laufen ausschließlich über diese Warteschlange.
 *
 * - idempotency_key ist UNIQUE: dieselbe fachliche Aktion (z. B. "Rechnung für Projekt X, Mai")
 *   kann nur einmal angelegt werden, egal wie oft ein Job läuft.
 * - Ausführung mit Sperre (locked_until): parallele Läufe greifen nicht dieselbe Aktion.
 * - Bricht die Verbindung nach dem Absenden ab, wird der Status "unklar". Vor einem neuen Versuch
 *   fragt der Adapter beim Anbieter nach, ob die Aktion schon existiert (checkExisting).
 * - Im Demomodus wird nichts nach außen gesendet: Status "simuliert".
 */
import type { Ctx } from './core';
import { addHours, id, inboxItem, nowIso, parseJson } from './core';
import { adapterFor } from '../adapters';

export type OutboxStatus = 'bereit' | 'in_arbeit' | 'gesendet' | 'simuliert' | 'fehler' | 'unklar' | 'blockiert';

export interface OutboxRow {
  id: string;
  project_id: string | null;
  idempotency_key: string;
  kind: string;
  payload: string;
  status: OutboxStatus;
  attempts: number;
  provider_ref: string | null;
  error: string | null;
  next_action: string | null;
  created_at: string;
}

export interface AdapterResult {
  ok: boolean;
  providerRef?: string;
  /** true: Anfrage ging evtl. raus, Antwort fehlt -> Status unklar */
  uncertain?: boolean;
  error?: string;
  nextAction?: string;
  simulated?: boolean;
}

export interface Adapter {
  name: string;
  /** Ist die Anbindung mit Zugangsdaten konfiguriert? */
  configured(ctx: Ctx): boolean;
  execute(ctx: Ctx, row: OutboxRow, payload: any): Promise<AdapterResult>;
  /** Bei unklarem Status: existiert die Aktion beim Anbieter schon? */
  checkExisting?(ctx: Ctx, row: OutboxRow, payload: any): Promise<string | null>;
}

export async function enqueue(
  ctx: Ctx,
  a: { projectId: string | null; key: string; kind: string; payload: unknown },
): Promise<{ row: OutboxRow; created: boolean }> {
  const res = await ctx.db
    .prepare(
      `INSERT INTO outbox (id, project_id, idempotency_key, kind, payload, status, created_at, updated_at)
       VALUES (?,?,?,?,?,'bereit',?,?) ON CONFLICT(idempotency_key) DO NOTHING`,
    )
    .bind(id('out'), a.projectId, a.key, a.kind, JSON.stringify(a.payload), nowIso(ctx), nowIso(ctx))
    .run();
  const row = (await ctx.db.prepare(`SELECT * FROM outbox WHERE idempotency_key=?`).bind(a.key).first<OutboxRow>())!;
  return { row, created: (res.meta.changes ?? 0) > 0 };
}

async function demoOutage(ctx: Ctx, adapter: string): Promise<boolean> {
  if (!ctx.demo) return false;
  const r = await ctx.db.prepare(`SELECT value FROM settings WHERE key='demo_outage'`).first<{ value: string }>();
  return !!r && r.value.split(',').includes(adapter);
}

/** Führt eine Aktion aus. Sicher bei Wiederholung und parallelem Aufruf. */
export async function processOutbox(ctx: Ctx, outboxId: string): Promise<OutboxRow> {
  const lockUntil = addHours(ctx.now, 0.1).toISOString();
  const claim = await ctx.db
    .prepare(
      `UPDATE outbox SET status='in_arbeit', locked_until=?, attempts=attempts+1, updated_at=?
       WHERE id=? AND status IN ('bereit','fehler','unklar') AND (locked_until IS NULL OR locked_until < ?)`,
    )
    .bind(lockUntil, nowIso(ctx), outboxId, nowIso(ctx))
    .run();
  const before = (await ctx.db.prepare(`SELECT * FROM outbox WHERE id=?`).bind(outboxId).first<OutboxRow>())!;
  if ((claim.meta.changes ?? 0) === 0) return before; // erledigt oder von anderem Lauf gesperrt

  const payload = parseJson<any>(before.payload, {});
  const adapter = adapterFor(before.kind);
  let result: AdapterResult;

  if (before.project_id) {
    const p = await ctx.db.prepare(`SELECT automation_paused, phase FROM projects WHERE id=?`).bind(before.project_id).first<{ automation_paused: number; phase: string }>();
    const allowedWhilePaused = ['notify', 'ads_pause', 'ads_stop', 'agent_stop'];
    if (p && p.automation_paused && !allowedWhilePaused.includes(before.kind) && !payload.manualApproved) {
      return finish(ctx, before, 'blockiert', { ok: false, error: 'Projekt ist pausiert (Pausenschalter).', nextAction: 'Pausenschalter im Projekt lösen und Aktion erneut ausführen.' });
    }
  }

  try {
    if (await demoOutage(ctx, adapter.name)) {
      result = { ok: false, error: `${adapter.name}: Anbieter nicht erreichbar (simulierter Ausfall, HTTP 503).`, nextAction: 'Die App versucht es beim nächsten Lauf erneut. Nichts wurde doppelt ausgelöst.' };
    } else if (before.status === 'unklar' && adapter.checkExisting && !ctx.demo) {
      const existing = await adapter.checkExisting(ctx, before, payload);
      result = existing ? { ok: true, providerRef: existing } : await adapter.execute(ctx, before, payload);
    } else if (ctx.demo) {
      result = { ok: true, simulated: true, providerRef: `demo-${before.kind}-${before.id.slice(-6)}` };
    } else if (!adapter.configured(ctx)) {
      result = { ok: false, error: `${adapter.name} ist nicht verbunden (Zugangsdaten fehlen).`, nextAction: 'Zugangsdaten unter Einstellungen › Integrationen hinterlegen.' };
    } else {
      result = await adapter.execute(ctx, before, payload);
    }
  } catch (e: any) {
    result = { ok: false, uncertain: true, error: String(e?.message ?? e) };
  }

  const status: OutboxStatus = result.ok ? (result.simulated ? 'simuliert' : 'gesendet') : result.uncertain ? 'unklar' : 'fehler';
  return finish(ctx, before, status, result);
}

async function finish(ctx: Ctx, row: OutboxRow, status: OutboxStatus, r: AdapterResult): Promise<OutboxRow> {
  await ctx.db
    .prepare(`UPDATE outbox SET status=?, provider_ref=COALESCE(?, provider_ref), error=?, next_action=?, locked_until=NULL, updated_at=? WHERE id=?`)
    .bind(status, r.providerRef ?? null, r.error ?? null, r.nextAction ?? null, nowIso(ctx), row.id)
    .run();
  if (status === 'fehler' || status === 'unklar' || status === 'blockiert') {
    await inboxItem(ctx, {
      projectId: row.project_id,
      kind: 'fehler',
      title: status === 'unklar' ? `Versandstatus unklar: ${kindLabel(row.kind)}` : `Fehlgeschlagen: ${kindLabel(row.kind)}`,
      body: r.error ?? 'Unbekannter Fehler',
      nextAction:
        r.nextAction ??
        (status === 'unklar' ? 'Die App prüft vor dem nächsten Versuch beim Anbieter, ob die Aktion schon angekommen ist.' : 'Erneut versuchen oder Zugangsdaten prüfen.'),
      link: '/einstellungen/aktionen',
      dedupeKey: `outbox:${row.id}:${status}:${row.attempts}`,
    });
  }
  return (await ctx.db.prepare(`SELECT * FROM outbox WHERE id=?`).bind(row.id).first<OutboxRow>())!;
}

export function kindLabel(kind: string): string {
  return (
    {
      notify: 'Benachrichtigung',
      email_send: 'E-Mail-Versand',
      ads_launch: 'Kampagnenstart',
      ads_budget: 'Budgetänderung',
      ads_pause: 'Werbung pausieren',
      ads_stop: 'Werbung beenden',
      ads_cap: 'Ausgabenlimit setzen',
      invoice_issue: 'Rechnung ausstellen',
      calendar_book: 'Terminbuchung',
      calendar_cancel: 'Terminabsage',
      sms: 'SMS',
      social_publish: 'Beitrag veröffentlichen',
      agent_stop: 'Agent abschalten',
      call_forward_off: 'Rufumleitung beenden',
    } as Record<string, string>
  )[kind] ?? kind;
}

/** Arbeitet offene Aktionen ab (Cron). Fehler bleiben mit Ursache im Posteingang. */
export async function drainOutbox(ctx: Ctx, limit = 25) {
  const rows = await ctx.db
    .prepare(`SELECT id FROM outbox WHERE status IN ('bereit','fehler','unklar') AND attempts < 6 ORDER BY created_at LIMIT ?`)
    .bind(limit)
    .all<{ id: string }>();
  for (const r of rows.results) await processOutbox(ctx, r.id);
}
