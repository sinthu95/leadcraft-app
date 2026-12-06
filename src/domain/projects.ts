/**
 * Kunden, Projekte, gebuchte Leistungen, Ansprechpartner, Unterlagen und Dateien.
 * Jede Funktion mit Projektbezug verlangt die projectId und filtert danach.
 */
import type { Ctx } from '../lib/core';
import { audit, id, nowIso, parseJson, randomToken, sha256Hex, UserError, addDays } from '../lib/core';
import { imageSize, ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from '../lib/image';
import { SERVICES, serviceByCode } from './catalog';

export interface Client {
  id: string;
  name: string;
  contact_name: string | null;
  kind: 'interessent' | 'kunde';
  status: 'aktiv' | 'pausiert' | 'archiviert';
  email: string | null;
  phone: string | null;
  website: string | null;
  branding: string;
  notes: string | null;
  created_at: string;
}

export interface Project {
  id: string;
  client_id: string;
  name: string;
  phase: 'vertrieb' | 'aktiv' | 'pausiert' | 'beendet' | 'archiviert';
  goal: string | null;
  start_date: string | null;
  end_date: string | null;
  handoff_mode: 'rueckruf' | 'nummer_weitergeben';
  automation_paused: number;
  budget_limit_cents: number | null;
  public_key: string;
  created_at: string;
}

export interface ProjectFull extends Project {
  client: Client;
  services: { service_code: string; status: string; setup_cents: number; monthly_cents: number; included_units: number | null; unit: string | null; overage_cents: number | null }[];
  contactName: string;
}

export async function seedServices(ctx: Ctx) {
  for (const s of SERVICES) {
    await ctx.db
      .prepare(`INSERT INTO services (code, name, category, description, unit) VALUES (?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET name=excluded.name, description=excluded.description`)
      .bind(s.code, s.name, s.category, s.description, s.unit ?? null)
      .run();
  }
}

export async function listServices(ctx: Ctx) {
  return (await ctx.db.prepare(`SELECT * FROM services WHERE active=1 ORDER BY category, name`).all<any>()).results;
}

export async function updateServicePrice(ctx: Ctx, code: string, p: { setup_cents: number; monthly_cents: number; included_units: number | null; overage_cents: number | null }) {
  await ctx.db.prepare(`UPDATE services SET setup_cents=?, monthly_cents=?, included_units=?, overage_cents=? WHERE code=?`).bind(p.setup_cents, p.monthly_cents, p.included_units, p.overage_cents, code).run();
  await audit(ctx, null, 'inhaber', 'preis_geaendert', { code, ...p });
}

export async function createClient(ctx: Ctx, c: { name: string; contact_name?: string; kind?: string; email?: string; phone?: string; website?: string; branding?: object; notes?: string }): Promise<string> {
  if (!c.name?.trim()) throw new UserError('Bitte einen Namen angeben.');
  const cid = id('kun');
  await ctx.db
    .prepare(`INSERT INTO clients (id, name, contact_name, kind, status, email, phone, website, branding, notes, created_at, updated_at) VALUES (?,?,?,?, 'aktiv', ?,?,?,?,?,?,?)`)
    .bind(cid, c.name.trim(), c.contact_name ?? null, c.kind ?? 'interessent', c.email ?? null, c.phone ?? null, c.website ?? null, JSON.stringify(c.branding ?? {}), c.notes ?? null, nowIso(ctx), nowIso(ctx))
    .run();
  await audit(ctx, null, 'inhaber', 'kunde_angelegt', { id: cid, name: c.name });
  return cid;
}

export async function updateClient(ctx: Ctx, cid: string, c: Partial<Pick<Client, 'name' | 'contact_name' | 'email' | 'phone' | 'website' | 'notes' | 'status' | 'kind'>> & { branding?: object }) {
  const cur = await ctx.db.prepare(`SELECT * FROM clients WHERE id=?`).bind(cid).first<Client>();
  if (!cur) throw new UserError('Kunde nicht gefunden.');
  const n = { ...cur, ...c, branding: c.branding ? JSON.stringify(c.branding) : cur.branding };
  await ctx.db
    .prepare(`UPDATE clients SET name=?, contact_name=?, email=?, phone=?, website=?, notes=?, status=?, kind=?, branding=?, updated_at=? WHERE id=?`)
    .bind(n.name, n.contact_name, n.email, n.phone, n.website, n.notes, n.status, n.kind, n.branding, nowIso(ctx), cid)
    .run();
  if (c.status && c.status !== cur.status) {
    // Pausieren/Archivieren eines Kunden pausiert alle Automatik seiner Projekte
    if (c.status !== 'aktiv') await ctx.db.prepare(`UPDATE projects SET automation_paused=1 WHERE client_id=?`).bind(cid).run();
    await audit(ctx, null, 'inhaber', `kunde_${c.status}`, { id: cid });
  }
}

export async function createProject(ctx: Ctx, p: { clientId: string; name: string; phase?: string; goal?: string; services?: string[] }): Promise<string> {
  const pid = id('prj');
  await ctx.db
    .prepare(`INSERT INTO projects (id, client_id, name, phase, goal, public_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`)
    .bind(pid, p.clientId, p.name, p.phase ?? 'vertrieb', p.goal ?? null, 'pk_' + randomToken(9), nowIso(ctx), nowIso(ctx))
    .run();
  for (const s of p.services ?? []) await bookService(ctx, pid, s, 'gebucht');
  await audit(ctx, pid, 'inhaber', 'projekt_angelegt', { name: p.name });
  return pid;
}

export async function getClient(ctx: Ctx, cid: string) {
  return ctx.db.prepare(`SELECT * FROM clients WHERE id=?`).bind(cid).first<Client>();
}

export async function listClients(ctx: Ctx, includeArchived = false) {
  return (await ctx.db.prepare(`SELECT * FROM clients ${includeArchived ? '' : "WHERE status!='archiviert'"} ORDER BY kind DESC, name`).all<Client>()).results;
}

export async function listProjects(ctx: Ctx, opts: { clientId?: string; includeEnded?: boolean } = {}) {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (opts.clientId) {
    where.push('p.client_id=?');
    binds.push(opts.clientId);
  }
  if (!opts.includeEnded) where.push(`p.phase NOT IN ('archiviert')`);
  return (
    await ctx.db
      .prepare(`SELECT p.*, c.name AS client_name, c.contact_name, c.status AS client_status FROM projects p JOIN clients c ON c.id=p.client_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.created_at`)
      .bind(...binds)
      .all<Project & { client_name: string; contact_name: string | null; client_status: string }>()
  ).results;
}

export async function getProject(ctx: Ctx, pid: string): Promise<ProjectFull | null> {
  const p = await ctx.db.prepare(`SELECT * FROM projects WHERE id=?`).bind(pid).first<Project>();
  if (!p) return null;
  const client = (await getClient(ctx, p.client_id))!;
  const services = (await ctx.db.prepare(`SELECT * FROM project_services WHERE project_id=? AND status!='beendet'`).bind(pid).all<any>()).results;
  const contactName = client.contact_name?.split(' ')[0] ?? client.name;
  return { ...p, client, services, contactName };
}

export async function updateProject(ctx: Ctx, pid: string, u: Partial<Pick<Project, 'name' | 'goal' | 'start_date' | 'end_date' | 'handoff_mode' | 'phase'>>) {
  const cur = await ctx.db.prepare(`SELECT * FROM projects WHERE id=?`).bind(pid).first<Project>();
  if (!cur) throw new UserError('Projekt nicht gefunden.');
  const n = { ...cur, ...u };
  await ctx.db
    .prepare(`UPDATE projects SET name=?, goal=?, start_date=?, end_date=?, handoff_mode=?, phase=?, updated_at=? WHERE id=?`)
    .bind(n.name, n.goal, n.start_date, n.end_date, n.handoff_mode, n.phase, nowIso(ctx), pid)
    .run();
  await audit(ctx, pid, 'inhaber', 'projekt_geaendert', u);
}

/** Pausenschalter: stoppt alle automatischen Aktionen des Projekts (Optimierung, Agenten, Versand). */
export async function setAutomationPaused(ctx: Ctx, pid: string, paused: boolean) {
  await ctx.db.prepare(`UPDATE projects SET automation_paused=?, updated_at=? WHERE id=?`).bind(paused ? 1 : 0, nowIso(ctx), pid).run();
  await audit(ctx, pid, 'inhaber', paused ? 'automatik_pausiert' : 'automatik_fortgesetzt');
}

export async function bookService(ctx: Ctx, pid: string, code: string, status = 'gebucht', prices?: { setup_cents?: number; monthly_cents?: number; included_units?: number | null; overage_cents?: number | null }) {
  const s = await ctx.db.prepare(`SELECT * FROM services WHERE code=?`).bind(code).first<any>();
  if (!s) throw new UserError(`Unbekannte Leistung ${code}`);
  await ctx.db
    .prepare(
      `INSERT INTO project_services (id, project_id, service_code, status, setup_cents, monthly_cents, included_units, unit, overage_cents, start_date)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(project_id, service_code) DO UPDATE SET status=excluded.status, setup_cents=excluded.setup_cents, monthly_cents=excluded.monthly_cents,
         included_units=excluded.included_units, overage_cents=excluded.overage_cents`,
    )
    .bind(id('pls'), pid, code, status, prices?.setup_cents ?? s.setup_cents, prices?.monthly_cents ?? s.monthly_cents, prices?.included_units ?? s.included_units, s.unit, prices?.overage_cents ?? s.overage_cents, new Date(ctx.now).toISOString().slice(0, 10))
    .run();
  // Unterlagenanforderungen aus der Leistung ableiten
  if (status === 'gebucht' || status === 'aktiv') {
    for (const d of serviceByCode(code)?.docs ?? []) {
      await ctx.db
        .prepare(`INSERT INTO doc_requests (id, project_id, key, label, kind, required, min_count, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
        .bind(id('unt'), pid, d.key, d.label, d.kind, d.required === false ? 0 : 1, d.minCount ?? 1, nowIso(ctx))
        .run();
    }
  }
  await audit(ctx, pid, 'inhaber', 'leistung_gebucht', { code, status });
}

export async function endService(ctx: Ctx, pid: string, code: string) {
  await ctx.db.prepare(`UPDATE project_services SET status='beendet', end_date=? WHERE project_id=? AND service_code=?`).bind(nowIso(ctx).slice(0, 10), pid, code).run();
}

export async function hasService(ctx: Ctx, pid: string, codes: string[]): Promise<boolean> {
  const r = await ctx.db
    .prepare(`SELECT COUNT(*) AS n FROM project_services WHERE project_id=? AND status IN ('gebucht','test','aktiv') AND service_code IN (${codes.map(() => '?').join(',')})`)
    .bind(pid, ...codes)
    .first<{ n: number }>();
  return (r?.n ?? 0) > 0;
}

// ---------- Dateien ----------

export interface Asset {
  id: string;
  project_id: string;
  kind: string;
  title: string;
  r2_key: string;
  content_type: string;
  size: number;
  sha256: string;
  version: number;
  supersedes: string | null;
  status: string;
  usage_rights: string;
  meta: string;
  uploaded_by: string;
  doc_request_id: string | null;
  created_at: string;
}

export async function storeAsset(
  ctx: Ctx,
  pid: string,
  file: { name: string; type: string; data: ArrayBuffer },
  o: { kind: string; title?: string; uploadedBy: 'inhaber' | 'kunde' | 'agent'; usage?: Record<string, boolean>; status?: string; meta?: Record<string, unknown>; docRequestId?: string | null; supersedes?: string | null },
): Promise<Asset> {
  if (!ALLOWED_UPLOAD_TYPES.has(file.type)) throw new UserError(`Dateityp ${file.type || 'unbekannt'} wird nicht angenommen (erlaubt: JPG, PNG, WebP, SVG, PDF, DOCX, TXT).`);
  const limit = Math.min(MAX_UPLOAD_BYTES, ctx.files.maxBytes);
  if (file.data.byteLength > limit) throw new UserError(`Datei ist größer als ${limit >= 10_000_000 ? '20 MB' : '1,5 MB (Dateispeicher R2 ist noch nicht aktiviert)'}.`);
  const bytes = new Uint8Array(file.data);
  const sha = await sha256Hex(bytes);
  // Doppelte Uploads derselben Datei im selben Projekt erkennen
  const dup = await ctx.db.prepare(`SELECT * FROM assets WHERE project_id=? AND sha256=?`).bind(pid, sha).first<Asset>();
  if (dup) return dup;
  let version = 1;
  if (o.supersedes) {
    const prev = await ctx.db.prepare(`SELECT version FROM assets WHERE id=? AND project_id=?`).bind(o.supersedes, pid).first<{ version: number }>();
    version = (prev?.version ?? 0) + 1;
  }
  const aid = id('dat');
  const key = `projekte/${pid}/${aid}`;
  await ctx.files.put(key, bytes, { httpMetadata: { contentType: file.type }, customMetadata: { project: pid, name: file.name.slice(0, 200) } });
  const size = file.type.startsWith('image/') ? imageSize(bytes, file.type) : null;
  await ctx.db
    .prepare(
      `INSERT INTO assets (id, project_id, kind, title, r2_key, content_type, size, sha256, version, supersedes, status, usage_rights, meta, uploaded_by, doc_request_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(aid, pid, o.kind, (o.title || file.name).slice(0, 200), key, file.type, bytes.byteLength, sha, version, o.supersedes ?? null, o.status ?? 'eingegangen', JSON.stringify(o.usage ?? {}), JSON.stringify({ ...(o.meta ?? {}), ...(size ?? {}) }), o.uploadedBy, o.docRequestId ?? null, nowIso(ctx))
    .run();
  await audit(ctx, pid, o.uploadedBy === 'inhaber' ? 'inhaber' : o.uploadedBy, 'datei_hochgeladen', { id: aid, kind: o.kind, title: o.title || file.name });
  await refreshDocRequests(ctx, pid);
  return (await ctx.db.prepare(`SELECT * FROM assets WHERE id=?`).bind(aid).first<Asset>())!;
}

export async function listAssets(ctx: Ctx, pid: string, kind?: string) {
  return (
    await ctx.db
      .prepare(`SELECT * FROM assets WHERE project_id=? ${kind ? 'AND kind=?' : ''} ORDER BY created_at DESC`)
      .bind(...(kind ? [pid, kind] : [pid]))
      .all<Asset>()
  ).results;
}

export async function getAsset(ctx: Ctx, pid: string, aid: string) {
  return ctx.db.prepare(`SELECT * FROM assets WHERE id=? AND project_id=?`).bind(aid, pid).first<Asset>();
}

export async function setAssetRights(ctx: Ctx, pid: string, aid: string, usage: Record<string, boolean>, status: string, meta?: Record<string, unknown>) {
  const a = await getAsset(ctx, pid, aid);
  if (!a) throw new UserError('Datei nicht gefunden.');
  const m = { ...parseJson<Record<string, unknown>>(a.meta, {}), ...(meta ?? {}) };
  await ctx.db.prepare(`UPDATE assets SET usage_rights=?, status=?, meta=? WHERE id=? AND project_id=?`).bind(JSON.stringify(usage), status, JSON.stringify(m), aid, pid).run();
  await audit(ctx, pid, 'inhaber', 'datei_freigabe_geaendert', { id: aid, usage, status });
  await refreshDocRequests(ctx, pid);
}

/** Bilder, die für eine bestimmte Werbenutzung freigegeben sind */
export async function approvedImages(ctx: Ctx, pid: string, usage: string): Promise<Asset[]> {
  const all = await listAssets(ctx, pid, 'foto');
  return all.filter((a) => a.status === 'freigegeben' && parseJson<Record<string, boolean>>(a.usage_rights, {})[usage] === true);
}

// ---------- Unterlagen-Checkliste ----------

export async function listDocRequests(ctx: Ctx, pid: string) {
  return (await ctx.db.prepare(`SELECT * FROM doc_requests WHERE project_id=? ORDER BY context, created_at`).bind(pid).all<any>()).results;
}

/** Status je Unterlage aus vorhandenen Dateien ableiten (fehlt/eingegangen/freigegeben). */
export async function refreshDocRequests(ctx: Ctx, pid: string) {
  const reqs = await listDocRequests(ctx, pid);
  const assets = await listAssets(ctx, pid);
  for (const r of reqs) {
    if (r.status === 'uebersprungen') continue;
    const matching = assets.filter((a) => (a.doc_request_id ? a.doc_request_id === r.id : a.kind === r.kind && r.context === 'agentur'));
    const approved = matching.filter((a) => a.status === 'freigegeben');
    let status = r.status;
    if (approved.length >= r.min_count) status = 'freigegeben';
    else if (matching.length > 0) status = 'eingegangen';
    else if (r.status !== 'angefragt') status = 'fehlt';
    if (status !== r.status) await ctx.db.prepare(`UPDATE doc_requests SET status=? WHERE id=?`).bind(status, r.id).run();
  }
}

// ---------- Upload-Links ohne Login ----------

export async function createUploadLink(ctx: Ctx, pid: string, docRequestIds: string[], days = 7): Promise<{ url: string; id: string }> {
  const token = randomToken(24);
  const lid = id('upl');
  await ctx.db
    .prepare(`INSERT INTO upload_links (id, token_hash, project_id, doc_request_ids, expires_at, created_at) VALUES (?,?,?,?,?,?)`)
    .bind(lid, await sha256Hex(token), pid, JSON.stringify(docRequestIds), addDays(ctx.now, days).toISOString(), nowIso(ctx))
    .run();
  for (const d of docRequestIds) await ctx.db.prepare(`UPDATE doc_requests SET status='angefragt' WHERE id=? AND project_id=? AND status='fehlt'`).bind(d, pid).run();
  await audit(ctx, pid, 'inhaber', 'upload_link_erstellt', { id: lid, gueltig_tage: days });
  return { url: `${ctx.appUrl}/u/${token}`, id: lid };
}

export async function resolveUploadLink(ctx: Ctx, token: string) {
  const l = await ctx.db.prepare(`SELECT * FROM upload_links WHERE token_hash=?`).bind(await sha256Hex(token)).first<any>();
  if (!l || l.revoked || l.expires_at < nowIso(ctx) || l.used_files >= l.max_files) return null;
  return l as { id: string; project_id: string; doc_request_ids: string; expires_at: string; used_files: number; max_files: number };
}
