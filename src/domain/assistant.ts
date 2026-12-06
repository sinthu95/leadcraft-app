/**
 * Projektassistent: prüft vor jedem Schritt, welche Angaben bestätigt sind, fragt gezielt nach
 * fehlenden Informationen und setzt Schritte automatisch fort, sobald alles da ist – auch Tage später,
 * weil der Zustand vollständig in D1 liegt.
 *
 * Wichtig: Eine Dateneingabe ersetzt keine Freigabe. Schritte mit Versand-, Budget- oder
 * Lead-Wirkung enden immer in "freigabe" und warten auf eine ausdrückliche Bestätigung.
 */
import type { Ctx } from '../lib/core';
import { addDays, audit, dateDe, id, nowIso, parseJson, today, UserError } from '../lib/core';
import { ASSET_NEEDS, factDef, FACTS } from './catalog';
import { confirmed, factSatisfied, factText, getFacts, type Fact } from './facts';
import { approvedImages, createUploadLink, getProject, hasService, listDocRequests, type ProjectFull } from './projects';
import { generateAdCopy } from './textgen';
import { approveLaunch, buildCreatives, launchReview, listCreatives, selectMotifs } from './ads';
import { draftFromNotes, listNotes, storeSuggestions } from './briefing';
import { createInvoiceDraft, listOffers, taxInfo } from './billing';

export type Need = { fact: string } | { assets: keyof typeof ASSET_NEEDS };

export interface Card {
  kind: 'anfrage' | 'freigabe' | 'frage' | 'aufgabe' | 'wartet' | 'rechnung' | 'fehler' | 'wiedervorlage';
  projectId: string | null;
  projectName?: string;
  clientName?: string;
  title: string;
  question?: string;
  why?: string;
  action: { label: string; href: string };
  secondary?: { label: string; href: string };
  priority: number;
  stepKey?: string;
  needKey?: string;
  meta?: string;
}

interface StepDef {
  key: string;
  title: string;
  applies: (ctx: Ctx, p: ProjectFull) => Promise<boolean>;
  deps: string[];
  needs: Need[];
  /** Erzeugt den Entwurf, sobald alle Angaben vorliegen. */
  produce?: (ctx: Ctx, p: ProjectFull, f: Record<string, Fact>) => Promise<{ status: 'freigabe' | 'erledigt'; output: unknown }>;
  approval?: { question: (p: ProjectFull) => string; label: string; href: (p: ProjectFull) => string };
  /** Sonderlogik (z. B. Angebot), überschreibt die Standardauswertung */
  custom?: (ctx: Ctx, p: ProjectFull, f: Record<string, Fact>, state: StepRow | undefined) => Promise<StepEval>;
}

export interface StepRow {
  project_id: string;
  key: string;
  status: 'offen' | 'wartet_kunde' | 'freigabe' | 'erledigt';
  output: string | null;
  updated_at: string;
  completed_at: string | null;
}

export interface StepEval {
  key: string;
  title: string;
  state: 'erledigt' | 'blockiert' | 'frage' | 'freigabe' | 'wartet_kunde' | 'aufgabe';
  missing: Need[];
  card?: Card;
}

const svc = (...codes: string[]) => (ctx: Ctx, p: ProjectFull) => hasService(ctx, p.id, codes);
const phase = (...ph: string[]) => async (_: Ctx, p: ProjectFull) => ph.includes(p.phase);

export const STEPS: StepDef[] = [
  // ---------------- Vertrieb ----------------
  {
    key: 'vertrieb.briefing',
    title: 'Briefing aus Gesprächsnotiz',
    applies: phase('vertrieb'),
    deps: [],
    needs: [],
    custom: async (ctx, p, _f, st) => {
      const notes = await listNotes(ctx, p.id);
      if (!notes.length)
        return { key: 'vertrieb.briefing', title: 'Briefing', state: 'frage', missing: [], card: { kind: 'frage', projectId: p.id, title: 'Gesprächsnotiz fehlt', question: `Was hat ${p.contactName} im ersten Gespräch erzählt?`, why: 'Aus der Notiz erstellt die App ein prüfbares Briefing, offene Fragen und den Angebotsentwurf.', action: { label: 'Notiz erfassen', href: `/p/${p.id}/briefing#notiz` }, priority: 40 } };
      if (st?.status === 'erledigt') return { key: 'vertrieb.briefing', title: 'Briefing', state: 'erledigt', missing: [] };
      if (!st || st.status === 'offen') {
        const d = draftFromNotes(notes[0].body);
        await storeSuggestions(ctx, p.id, d);
        await saveStep(ctx, p.id, 'vertrieb.briefing', 'freigabe', d);
        await audit(ctx, p.id, 'app', 'briefing_entwurf_erstellt', d.summary);
      }
      return { key: 'vertrieb.briefing', title: 'Briefing', state: 'freigabe', missing: [], card: { kind: 'freigabe', projectId: p.id, title: 'Briefing prüfen', question: `Stimmt das Briefing für ${p.client.name}? Vorschläge aus der Notiz sind erst nach deiner Bestätigung gültig.`, action: { label: 'Briefing prüfen', href: `/p/${p.id}/briefing` }, priority: 30 } };
    },
  },
  {
    key: 'vertrieb.angebot',
    title: 'Angebot',
    applies: phase('vertrieb'),
    deps: ['vertrieb.briefing'],
    needs: [],
    custom: async (ctx, p) => {
      const offers = await listOffers(ctx, p.id);
      const cur = offers.find((o) => o.status !== 'ersetzt' && o.status !== 'abgelehnt');
      const base = { key: 'vertrieb.angebot', title: 'Angebot', missing: [] as Need[] };
      if (!cur) return { ...base, state: 'aufgabe', card: { kind: 'aufgabe', projectId: p.id, title: 'Angebot erstellen', question: `Welche Leistungen zu welchem Preis biete ich ${p.client.name} an?`, why: 'Der Entwurf übernimmt die erkannten Leistungen; Preise trägst du selbst ein.', action: { label: 'Angebot entwerfen', href: `/p/${p.id}/angebot/neu` }, priority: 35 } };
      if (cur.status === 'entwurf') return { ...base, state: 'freigabe', card: { kind: 'freigabe', projectId: p.id, title: `Angebot v${cur.version} prüfen und versenden`, question: 'Passt das Angebot? Danach als PDF ausgeben und versenden.', action: { label: 'Angebot öffnen', href: `/p/${p.id}/angebot/${cur.id}` }, priority: 30 } };
      if (cur.status === 'versendet') return { ...base, state: 'wartet_kunde', card: { kind: 'wartet', projectId: p.id, title: `Angebot v${cur.version} versendet`, question: 'Hat der Kunde angenommen? Erfasse Datum und Weg der Annahme.', action: { label: 'Annahme erfassen', href: `/p/${p.id}/angebot/${cur.id}#annahme` }, priority: 60 } };
      return { ...base, state: 'erledigt' };
    },
  },

  // ---------------- Werbekampagne ----------------
  {
    key: 'kampagne.text',
    title: 'Anzeigentext',
    applies: svc('werbekampagne'),
    deps: [],
    needs: [{ fact: 'kampagne.gutachtenart' }, { fact: 'region' }, { fact: 'angebot.aussagen' }, { fact: 'kampagne.cta' }],
    produce: async (ctx, p, f) => {
      const copy = await generateAdCopy(ctx, confirmed(f), p.client.name);
      return { status: 'freigabe', output: copy };
    },
    approval: { question: (p) => `Der Textentwurf für ${p.client.name} ist fertig. Passt er so?`, label: 'Text prüfen', href: (p) => `/p/${p.id}/kampagne#text` },
  },
  {
    key: 'kampagne.motive',
    title: 'Motivauswahl',
    applies: svc('werbekampagne'),
    deps: [],
    needs: [{ assets: 'ads.bilder' }],
    produce: async (ctx, p) => {
      const imgs = await approvedImages(ctx, p.id, 'meta_ads');
      const choice = selectMotifs(imgs);
      return { status: 'erledigt', output: choice.map((c) => ({ assetId: c.asset.id, reason: c.reason, title: c.asset.title })) };
    },
  },
  {
    key: 'kampagne.anzeigen',
    title: 'Anzeigen und Vorschau',
    applies: svc('werbekampagne'),
    deps: ['kampagne.text', 'kampagne.motive'],
    needs: [{ fact: 'kampagne.zielseite' }],
    produce: async (ctx, p, f) => {
      const text = await getStep(ctx, p.id, 'kampagne.text');
      const motive = await getStep(ctx, p.id, 'kampagne.motive');
      const copy = parseJson<any>(text?.output ?? null, null);
      const chosen = parseJson<{ assetId: string; reason: string }[]>(motive?.output ?? null, []);
      const imgs = await approvedImages(ctx, p.id, 'meta_ads');
      const motifs = chosen.map((c) => ({ asset: imgs.find((a) => a.id === c.assetId)!, reason: c.reason })).filter((m) => m.asset);
      if (motifs.length < 2) throw new UserError('Ausgewählte Motive sind nicht mehr freigegeben.');
      const url = String(confirmed(f)['kampagne.zielseite']);
      const ids = await buildCreatives(ctx, p.id, copy, motifs, url === 'Neue Landingpage aus der App' ? `${ctx.appUrl}/lp/${p.public_key}` : url);
      return { status: 'freigabe', output: { creatives: ids } };
    },
    approval: { question: (p) => `Die Anzeigenvorschau für ${p.client.name} ist fertig (Feed und Story). Freigeben?`, label: 'Vorschau ansehen', href: (p) => `/p/${p.id}/kampagne#vorschau` },
  },
  {
    key: 'kampagne.start',
    title: 'Testfreigabe',
    applies: svc('werbekampagne'),
    deps: ['kampagne.anzeigen'],
    needs: [{ fact: 'kampagne.zielgruppe' }, { fact: 'kampagne.budget' }, { fact: 'kampagne.werbekonto' }, { fact: 'kampagne.zeitraum' }, { fact: 'kampagne.angebot' }, { fact: 'tracking.status' }],
    produce: async (ctx, p) => ({ status: 'freigabe', output: await launchReview(ctx, p.id).then((r) => ({ ...r, campaign: r.campaign.id })) }),
    approval: { question: (p) => `Alles für den Bildtest von ${p.client.name} liegt vor. Einmal prüfen und freigeben?`, label: 'Startübersicht', href: (p) => `/p/${p.id}/kampagne/start` },
  },

  // ---------------- Lead-Betreuung ----------------
  {
    key: 'leads.uebergabe',
    title: 'Weiterleitungsweg',
    applies: svc('lead_betreuung'),
    deps: [],
    needs: [{ fact: 'uebergabe.kontakt' }],
    produce: async () => ({ status: 'erledigt', output: null }),
  },

  // ---------------- Abrechnung ----------------
  {
    key: 'abrechnung.entwurf',
    title: 'Rechnungsentwurf',
    applies: phase('aktiv'),
    deps: [],
    needs: [{ fact: 'konditionen.honorar_monat' }, { fact: 'konditionen.zahlungsziel' }, { fact: 'agentur.steuerstatus' }],
    produce: async (ctx, p, f) => {
      const c = confirmed(f);
      const period = today(ctx).slice(0, 7);
      const iid = await createInvoiceDraft(ctx, p.id, {
        kind: 'wiederkehrend',
        items: [{ text: `Betreuungshonorar ${period}`, qty: 1, unit_cents: c['konditionen.honorar_monat'].cents, source_key: `honorar:${period}` }],
        idemKey: `monat:${p.id}:${period}`,
        periodStart: `${period}-01`,
        periodEnd: new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)), 0)).toISOString().slice(0, 10),
      });
      return { status: 'freigabe', output: { invoice: iid } };
    },
    approval: { question: (p) => `Der Rechnungsentwurf für ${p.client.name} ist erstellt. Prüfen?`, label: 'Entwurf öffnen', href: (p) => `/rechnungen` },
  },
];

// ---------------- Zustand ----------------

export async function getStep(ctx: Ctx, pid: string, key: string) {
  return ctx.db.prepare(`SELECT * FROM steps WHERE project_id=? AND key=?`).bind(pid, key).first<StepRow>();
}

export async function saveStep(ctx: Ctx, pid: string, key: string, status: StepRow['status'], output?: unknown) {
  await ctx.db
    .prepare(
      `INSERT INTO steps (project_id, key, status, output, updated_at, completed_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(project_id, key) DO UPDATE SET status=excluded.status, output=COALESCE(excluded.output, steps.output), updated_at=excluded.updated_at, completed_at=excluded.completed_at`,
    )
    .bind(pid, key, status, output === undefined ? null : JSON.stringify(output), nowIso(ctx), status === 'erledigt' ? nowIso(ctx) : null)
    .run();
}

/** Ein Schritt muss neu erzeugt werden (z. B. nach Korrektur einer Angabe). Abhängige Schritte ebenfalls. */
export async function resetStep(ctx: Ctx, pid: string, key: string) {
  const affected = new Set([key]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of STEPS) if (!affected.has(s.key) && s.deps.some((d) => affected.has(d))) {
      affected.add(s.key);
      grew = true;
    }
  }
  for (const k of affected) {
    const st = await getStep(ctx, pid, k);
    // Bereits freigegebene Kampagnenstarts werden nie zurückgesetzt
    if (k === 'kampagne.start' && st?.status === 'erledigt') continue;
    await ctx.db.prepare(`DELETE FROM steps WHERE project_id=? AND key=?`).bind(pid, k).run();
  }
}

function needKey(n: Need) {
  return 'fact' in n ? n.fact : `asset:${n.assets}`;
}

async function needSatisfied(ctx: Ctx, p: ProjectFull, f: Record<string, Fact>, n: Need) {
  if ('fact' in n) return factSatisfied(f, n.fact);
  const def = ASSET_NEEDS[n.assets];
  const imgs = await approvedImages(ctx, p.id, def.usage ?? 'meta_ads');
  return imgs.length >= def.min;
}

async function openRequestCovering(ctx: Ctx, pid: string, key: string) {
  const rows = (await ctx.db.prepare(`SELECT * FROM client_requests WHERE project_id=? AND status='offen'`).bind(pid).all<any>()).results;
  return rows.find((r) => parseJson<{ key: string }[]>(r.items, []).some((i) => i.key === key)) ?? null;
}

/** Wertet alle Schritte eines Projekts aus und erzeugt fällige Entwürfe. */
export async function advanceProject(ctx: Ctx, pid: string): Promise<StepEval[]> {
  const p = await getProject(ctx, pid);
  if (!p || ['archiviert', 'beendet'].includes(p.phase)) return [];
  const f = await getFacts(ctx, pid);
  const rows = (await ctx.db.prepare(`SELECT * FROM steps WHERE project_id=?`).bind(pid).all<StepRow>()).results;
  const state = new Map(rows.map((r) => [r.key, r]));
  const evals: StepEval[] = [];
  const doneKeys = () => new Set([...state.values()].filter((r) => r.status === 'erledigt').map((r) => r.key));

  for (const s of STEPS) {
    if (!(await s.applies(ctx, p))) continue;
    const st = state.get(s.key);
    if (s.custom) {
      if (s.deps.some((d) => !doneKeys().has(d))) {
        evals.push({ key: s.key, title: s.title, state: 'blockiert', missing: [] });
        continue;
      }
      const e = await s.custom(ctx, p, f, st);
      const fresh = await getStep(ctx, pid, s.key);
      if (fresh) state.set(s.key, fresh);
      evals.push(e);
      continue;
    }
    if (st?.status === 'erledigt') {
      evals.push({ key: s.key, title: s.title, state: 'erledigt', missing: [] });
      continue;
    }
    if (s.deps.some((d) => !doneKeys().has(d))) {
      evals.push({ key: s.key, title: s.title, state: 'blockiert', missing: [] });
      continue;
    }
    const missing: Need[] = [];
    for (const n of s.needs) if (!(await needSatisfied(ctx, p, f, n))) missing.push(n);

    if (missing.length) {
      // Wartet der Schritt nur auf Dinge, die beim Kunden angefragt sind?
      const pending: Awaited<ReturnType<typeof openRequestCovering>>[] = [];
      for (const n of missing) pending.push(await openRequestCovering(ctx, pid, needKey(n)));
      const allRequested = pending.every(Boolean);
      if (st?.status !== (allRequested ? 'wartet_kunde' : 'offen')) await saveStep(ctx, pid, s.key, allRequested ? 'wartet_kunde' : 'offen');
      const first = missing.find((_, i) => !pending[i]) ?? missing[0];
      evals.push({ key: s.key, title: s.title, state: allRequested ? 'wartet_kunde' : 'frage', missing, card: allRequested ? waitingCard(p, s, pending[0]) : questionCard(p, s, first, f) });
      continue;
    }

    // Alles vorhanden: Entwurf erzeugen (nur einmal), dann Freigabe oder erledigt
    if (!st || st.status === 'offen' || st.status === 'wartet_kunde') {
      try {
        const r = await s.produce!(ctx, p, f);
        await saveStep(ctx, pid, s.key, r.status, r.output);
        await audit(ctx, pid, 'app', 'schritt_ausgefuehrt', { step: s.key, title: s.title, status: r.status });
        await closeAnsweredRequests(ctx, pid);
        state.set(s.key, (await getStep(ctx, pid, s.key))!);
      } catch (e: any) {
        evals.push({ key: s.key, title: s.title, state: 'aufgabe', missing: [], card: { kind: 'fehler', projectId: pid, projectName: p.name, clientName: p.client.name, title: `${s.title}: ${e.message}`, action: { label: 'Projekt öffnen', href: `/p/${pid}` }, priority: 20 } });
        continue;
      }
    }
    const cur = state.get(s.key)!;
    if (cur.status === 'freigabe' && s.approval)
      evals.push({ key: s.key, title: s.title, state: 'freigabe', missing: [], card: { kind: 'freigabe', projectId: pid, projectName: p.name, clientName: p.client.name, title: s.title, question: s.approval.question(p), action: { label: s.approval.label, href: s.approval.href(p) }, priority: s.key === 'kampagne.start' ? 15 : 25, stepKey: s.key } });
    else evals.push({ key: s.key, title: s.title, state: cur.status === 'erledigt' ? 'erledigt' : 'freigabe', missing: [] });
  }
  return evals;
}

function questionCard(p: ProjectFull, s: StepDef, n: Need, f: Record<string, Fact>): Card {
  const ctxNames = { clientName: p.client.name, contactName: p.contactName };
  if ('fact' in n) {
    const d = factDef(n.fact)!;
    const sugg = f[n.fact]?.status === 'vorschlag';
    return {
      kind: 'frage',
      projectId: p.id,
      projectName: p.name,
      clientName: p.client.name,
      title: s.title,
      question: d.question(ctxNames),
      why: d.why + (sugg ? ' Es liegt ein Vorschlag vor, der noch bestätigt werden muss.' : ''),
      action: { label: 'Antworten', href: `/p/${p.id}/frage/${encodeURIComponent(n.fact)}` },
      priority: 50,
      stepKey: s.key,
      needKey: n.fact,
    };
  }
  const d = ASSET_NEEDS[n.assets];
  return {
    kind: 'frage',
    projectId: p.id,
    projectName: p.name,
    clientName: p.client.name,
    title: s.title,
    question: d.question(ctxNames),
    why: d.why,
    action: { label: 'Jetzt hochladen', href: `/p/${p.id}/dateien?bedarf=${n.assets}` },
    secondary: { label: `Bei ${p.contactName} anfragen`, href: `/p/${p.id}/kundenanfrage?keys=asset:${n.assets}` },
    priority: 45,
    stepKey: s.key,
    needKey: `asset:${n.assets}`,
  };
}

function waitingCard(p: ProjectFull, s: StepDef, req: any): Card {
  return {
    kind: 'wartet',
    projectId: p.id,
    projectName: p.name,
    clientName: p.client.name,
    title: `${s.title}: wartet auf ${p.contactName}`,
    question: `Angefragt am ${dateDe(req.created_at)}, Wiedervorlage ${dateDe(req.follow_up_at)}. Sobald die Antwort da ist, geht es an genau dieser Stelle weiter.`,
    action: { label: 'Antwort eintragen', href: `/p/${p.id}/kundenanfrage/${req.id}` },
    priority: 70,
    stepKey: s.key,
  };
}

/** Freigabe eines Schritts durch den Inhaber */
export async function approveStep(ctx: Ctx, pid: string, key: string) {
  const st = await getStep(ctx, pid, key);
  if (!st || st.status !== 'freigabe') throw new UserError('Dieser Schritt wartet nicht auf eine Freigabe.');
  if (key === 'kampagne.start') await approveLaunch(ctx, pid);
  if (key === 'kampagne.anzeigen') {
    const creatives = await listCreatives(ctx, pid);
    if (creatives.length < 2) throw new UserError('Es fehlen Anzeigen.');
  }
  await saveStep(ctx, pid, key, 'erledigt');
  await audit(ctx, pid, 'inhaber', 'schritt_freigegeben', { step: key });
  await advanceProject(ctx, pid);
}

// ---------------- Kundenanfragen mit Wiedervorlage ----------------

/** Fertige, bearbeitbare Nachricht, die nur die offenen Punkte enthält. */
export async function draftClientRequest(ctx: Ctx, pid: string, keys?: string[]) {
  const p = (await getProject(ctx, pid))!;
  const evals = await advanceProject(ctx, pid);
  const f = await getFacts(ctx, pid);
  const open = new Map<string, string>();
  for (const e of evals)
    for (const n of e.missing) {
      const k = needKey(n);
      if (keys && keys.length && !keys.includes(k)) continue;
      if ('fact' in n) {
        const d = factDef(n.fact);
        if (d?.clientAsk && !d.agency) open.set(k, d.clientAsk + (f[n.fact]?.status === 'vorschlag' ? ` (Mein Stand: ${suggestionText(f[n.fact].value)} – bitte bestätigen oder korrigieren.)` : ''));
      } else open.set(k, `${ASSET_NEEDS[n.assets].label}: Bitte über den Upload-Link hochladen und kurz bestätigen, dass ich die Bilder für Werbung verwenden darf.`);
    }
  const items = [...open.entries()].map(([key, label]) => ({ key, label }));
  const lines = items.map((i, n) => `${n + 1}. ${i.label}`);
  const message = items.length
    ? `Hallo ${p.contactName},\n\nfür die nächsten Schritte fehlen mir noch ${items.length === 1 ? 'eine Angabe' : `${items.length} Angaben`}:\n\n${lines.join('\n')}\n\n{{UPLOAD_LINK}}Danke dir!\nSinthusan`
    : '';
  return { items, message, needsUpload: items.some((i) => i.key.startsWith('asset:')) };
}

function suggestionText(v: any) {
  if (v && Array.isArray(v.options)) return v.options.join(' / ');
  return factText(v);
}

export async function createClientRequest(ctx: Ctx, pid: string, r: { items: { key: string; label: string }[]; message: string; channel: string; followUpDays: number }) {
  if (!r.items.length) throw new UserError('Es gibt keine offenen Punkte für den Kunden.');
  let uploadLinkId: string | null = null;
  let message = r.message;
  if (r.items.some((i) => i.key.startsWith('asset:')) || message.includes('{{UPLOAD_LINK}}')) {
    const docs = await listDocRequests(ctx, pid);
    const ids = docs.filter((d) => d.status === 'fehlt' || d.status === 'angefragt' || d.status === 'eingegangen').filter((d) => d.kind === 'foto').map((d) => d.id);
    const link = await createUploadLink(ctx, pid, ids, 14);
    uploadLinkId = link.id;
    message = message.replace('{{UPLOAD_LINK}}', `Hier kannst du die Dateien ohne Anmeldung hochladen (14 Tage gültig):\n${link.url}\n\n`);
  } else message = message.replace('{{UPLOAD_LINK}}', '');
  const rid = id('kan');
  await ctx.db
    .prepare(`INSERT INTO client_requests (id, project_id, items, message, channel, status, follow_up_at, upload_link_id, created_at) VALUES (?,?,?,?,?, 'offen', ?,?,?)`)
    .bind(rid, pid, JSON.stringify(r.items), message, r.channel, addDays(ctx.now, r.followUpDays).toISOString(), uploadLinkId, nowIso(ctx))
    .run();
  await audit(ctx, pid, 'inhaber', 'beim_kunden_angefragt', { id: rid, punkte: r.items.map((i) => i.key) });
  await advanceProject(ctx, pid);
  return { id: rid, message };
}

export async function getClientRequest(ctx: Ctx, pid: string, rid: string) {
  return ctx.db.prepare(`SELECT * FROM client_requests WHERE id=? AND project_id=?`).bind(rid, pid).first<any>();
}

/** Anfragen schließen, deren Punkte inzwischen alle vorliegen. */
export async function closeAnsweredRequests(ctx: Ctx, pid: string) {
  const p = (await getProject(ctx, pid))!;
  const f = await getFacts(ctx, pid);
  const rows = (await ctx.db.prepare(`SELECT * FROM client_requests WHERE project_id=? AND status='offen'`).bind(pid).all<any>()).results;
  for (const r of rows) {
    const items = parseJson<{ key: string }[]>(r.items, []);
    let all = true;
    for (const i of items) {
      const n: Need = i.key.startsWith('asset:') ? { assets: i.key.slice(6) as any } : { fact: i.key };
      if (!(await needSatisfied(ctx, p, f, n))) all = false;
    }
    if (all) {
      await ctx.db.prepare(`UPDATE client_requests SET status='erledigt', answered_at=? WHERE id=?`).bind(nowIso(ctx), r.id).run();
      await audit(ctx, pid, 'app', 'kundenanfrage_erledigt', { id: r.id });
    }
  }
}

export async function cancelClientRequest(ctx: Ctx, pid: string, rid: string) {
  await ctx.db.prepare(`UPDATE client_requests SET status='abgebrochen' WHERE id=? AND project_id=?`).bind(rid, pid).run();
  await advanceProject(ctx, pid);
}

/** Fällige Wiedervorlagen */
export async function dueFollowUps(ctx: Ctx) {
  return (await ctx.db.prepare(`SELECT r.*, p.name AS project_name, c.name AS client_name, c.contact_name FROM client_requests r JOIN projects p ON p.id=r.project_id JOIN clients c ON c.id=p.client_id WHERE r.status='offen' AND r.follow_up_at <= ?`).bind(nowIso(ctx)).all<any>()).results;
}

export async function snoozeFollowUp(ctx: Ctx, pid: string, rid: string, days: number) {
  await ctx.db.prepare(`UPDATE client_requests SET follow_up_at=? WHERE id=? AND project_id=?`).bind(addDays(ctx.now, days).toISOString(), rid, pid).run();
}

export { FACTS };
export { taxInfo };
