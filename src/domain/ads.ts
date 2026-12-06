/**
 * Werbeanzeigen aus Kundenbildern, Freigabe, Budgetwächter, Zahlenabgleich und Optimierung.
 *
 * Budget-Grundsätze:
 *  - Das freigegebene Projektbudget gilt über ALLE aktivierten Kampagnen und Kanäle zusammen.
 *  - Automatische Änderungen verschieben nur Anteile zwischen Motiven; die Summe bleibt gleich.
 *  - Automatik ist nur erlaubt, wenn jede aktivierte Kampagne ein auf der Plattform gesetztes und
 *    zurückgelesenes Ausgabenlimit hat und die Summe dieser Limits das Projektbudget nicht übersteigt.
 *    Verzögerte Kostenberichte allein reichen nicht.
 *  - Keine automatische Laufzeitverlängerung.
 */
import type { Ctx } from '../lib/core';
import { addDays, audit, euro, id, inboxItem, nowIso, parseJson, today, UserError } from '../lib/core';
import { enqueue, processOutbox } from '../lib/outbox';
import { approvedImages, getProject, type Asset } from './projects';
import { confirmed, factText, getFacts } from './facts';
import type { AdCopy } from './textgen';
import { ingestLead, setQualified } from './leads';

// ---------- Motivauswahl ----------

export interface MotifChoice {
  asset: Asset;
  reason: string;
}

const MOTIV_LABEL: Record<string, string> = {
  aussen: 'Außenansicht',
  innen: 'Innenraum',
  detail: 'Detail',
  person: 'Person/Porträt',
  plan: 'Plan/Grafik',
};

/** Zwei möglichst unterschiedliche, freigegebene Motive wählen und die Wahl kurz begründen. */
export function selectMotifs(images: Asset[]): MotifChoice[] {
  if (images.length < 2) return [];
  const info = images.map((a) => {
    const m = parseJson<{ motiv?: string; width?: number; height?: number; unscharf?: boolean }>(a.meta, {});
    const ratio = m.width && m.height ? m.width / m.height : 1;
    const minSide = Math.min(m.width ?? 0, m.height ?? 0);
    return { a, motiv: m.motiv ?? 'unbekannt', ratio, minSide, ok: !m.unscharf };
  });
  const usable = info.filter((x) => x.ok);
  const pool = usable.length >= 2 ? usable : info;
  // Bewertung: Auflösung (Feed braucht ≥ 1080 px), Format-Eignung für Story (Hochformat) und Feed
  const score = (x: (typeof info)[0]) => (x.minSide >= 1080 ? 2 : x.minSide >= 600 ? 1 : 0) + (x.ratio <= 1 ? 1 : 0);
  let best: [typeof pool[0], typeof pool[0]] | null = null;
  let bestScore = -1;
  for (let i = 0; i < pool.length; i++)
    for (let j = i + 1; j < pool.length; j++) {
      const diff = pool[i].motiv !== pool[j].motiv ? 3 : 0;
      const s = score(pool[i]) + score(pool[j]) + diff;
      if (s > bestScore) {
        bestScore = s;
        best = [pool[i], pool[j]];
      }
    }
  const [x, y] = best!;
  const describe = (z: typeof x) =>
    `${MOTIV_LABEL[z.motiv] ?? 'Motiv'}${z.minSide ? `, ${z.ratio < 0.95 ? 'Hochformat' : z.ratio > 1.05 ? 'Querformat' : 'quadratisch'}, ${z.minSide >= 1080 ? 'ausreichend' : 'knappe'} Auflösung` : ''}`;
  const contrast = x.motiv !== y.motiv ? 'Die beiden Bilder wirken deutlich unterschiedlich, damit der Test eine echte Aussage zur Bildwirkung liefert.' : 'Beide Bilder zeigen dieselbe Motivart; der Test misst daher feinere Unterschiede.';
  return [
    { asset: x.a, reason: `${describe(x)}. ${contrast}` },
    { asset: y.a, reason: `${describe(y)}. ${contrast}` },
  ];
}

// ---------- Anzeigen ----------

export const PLACEMENTS = {
  feed: { label: 'Feed (4:5)', w: 1080, h: 1350 },
  story: { label: 'Story/Reels (9:16)', w: 1080, h: 1920 },
} as const;

export async function ensureDraftCampaign(ctx: Ctx, pid: string): Promise<string> {
  const c = await ctx.db.prepare(`SELECT id FROM campaigns WHERE project_id=? AND channel='meta' AND status IN ('entwurf','freigegeben','aktiv','pausiert') ORDER BY created_at LIMIT 1`).bind(pid).first<{ id: string }>();
  if (c) return c.id;
  const cid = id('kmp');
  await ctx.db
    .prepare(`INSERT INTO campaigns (id, project_id, channel, name, objective, status, auto_rules, created_at) VALUES (?,?,'meta',?, 'leads', 'entwurf', ?, ?)`)
    .bind(cid, pid, 'Bildtest Meta (Facebook & Instagram)', JSON.stringify(DEFAULT_RULES), nowIso(ctx))
    .run();
  return cid;
}

/** Zwei Anzeigen mit identischem Text, Angebot und Zielseite – nur das Bild unterscheidet sich. */
export async function buildCreatives(ctx: Ctx, pid: string, copy: AdCopy, motifs: MotifChoice[], landingUrl: string) {
  const campaignId = await ensureDraftCampaign(ctx, pid);
  await ctx.db.prepare(`DELETE FROM creatives WHERE project_id=? AND campaign_id=? AND status='entwurf'`).bind(pid, campaignId).run();
  const labels = ['Motiv A', 'Motiv B'];
  const ids: string[] = [];
  for (let i = 0; i < motifs.length; i++) {
    const meta = parseJson<{ focus?: string }>(motifs[i].asset.meta, {});
    const cid = id('anz');
    ids.push(cid);
    await ctx.db
      .prepare(
        `INSERT INTO creatives (id, project_id, campaign_id, label, asset_id, selection_reason, headline, primary_text, description, cta, landing_url, crops, budget_share_bp, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(cid, pid, campaignId, labels[i], motifs[i].asset.id, motifs[i].reason, copy.headline, copy.primary_text, copy.description, copy.cta, landingUrl, JSON.stringify({ feed: { focus: meta.focus ?? '50% 50%' }, story: { focus: meta.focus ?? '50% 50%' } }), Math.round(10000 / motifs.length), nowIso(ctx))
      .run();
  }
  await audit(ctx, pid, 'app', 'anzeigen_erstellt', { anzahl: motifs.length, kampagne: campaignId });
  return ids;
}

export async function listCreatives(ctx: Ctx, pid: string) {
  return (await ctx.db.prepare(`SELECT c.*, a.title AS asset_title FROM creatives c JOIN assets a ON a.id=c.asset_id WHERE c.project_id=? ORDER BY c.label`).bind(pid).all<any>()).results;
}

export async function updateCreativeText(ctx: Ctx, pid: string, f: { headline: string; primary_text: string; description: string; cta: string }) {
  // Für einen fairen Bildtest gilt der Text für beide Motive gleichermaßen.
  await ctx.db.prepare(`UPDATE creatives SET headline=?, primary_text=?, description=?, cta=? WHERE project_id=? AND status='entwurf'`).bind(f.headline, f.primary_text, f.description, f.cta, pid).run();
  await audit(ctx, pid, 'inhaber', 'anzeigentext_bearbeitet');
}

export async function setCreativeFocus(ctx: Ctx, pid: string, creativeId: string, placement: 'feed' | 'story', focus: string) {
  const c = await ctx.db.prepare(`SELECT crops FROM creatives WHERE id=? AND project_id=?`).bind(creativeId, pid).first<{ crops: string }>();
  if (!c) throw new UserError('Anzeige nicht gefunden.');
  const crops = parseJson<any>(c.crops, {});
  crops[placement] = { focus };
  await ctx.db.prepare(`UPDATE creatives SET crops=? WHERE id=? AND project_id=?`).bind(JSON.stringify(crops), creativeId, pid).run();
}

// ---------- Kampagne, Werbekonto, Freigabe ----------

export async function getCampaigns(ctx: Ctx, pid: string) {
  return (await ctx.db.prepare(`SELECT * FROM campaigns WHERE project_id=? ORDER BY created_at`).bind(pid).all<any>()).results;
}

export async function upsertAdAccount(ctx: Ctx, pid: string, channel: string, externalId: string, paidBy = 'kunde') {
  const ex = await ctx.db.prepare(`SELECT id FROM ad_accounts WHERE project_id=? AND channel=?`).bind(pid, channel).first<{ id: string }>();
  const status = ctx.demo ? 'simuliert' : 'nicht_verbunden';
  if (ex) {
    await ctx.db.prepare(`UPDATE ad_accounts SET external_account_id=?, name=?, paid_by=?, status=? WHERE id=?`).bind(externalId, `${channel === 'meta' ? 'Meta' : 'Google Ads'} ${externalId}`, paidBy, status, ex.id).run();
    return ex.id;
  }
  const aid = id('wko');
  await ctx.db
    .prepare(`INSERT INTO ad_accounts (id, project_id, channel, external_account_id, name, paid_by, status) VALUES (?,?,?,?,?,?,?)`)
    .bind(aid, pid, channel, externalId, `${channel === 'meta' ? 'Meta' : 'Google Ads'} ${externalId}`, paidBy, status)
    .run();
  return aid;
}

export async function launchReview(ctx: Ctx, pid: string) {
  const p = (await getProject(ctx, pid))!;
  const facts = confirmed(await getFacts(ctx, pid));
  const campaignId = await ensureDraftCampaign(ctx, pid);
  const campaign = await ctx.db.prepare(`SELECT * FROM campaigns WHERE id=?`).bind(campaignId).first<any>();
  const creatives = await listCreatives(ctx, pid);
  const budget = facts['kampagne.budget']?.cents ?? null;
  const zeitraum = facts['kampagne.zeitraum'] ?? null;
  const tracking = facts['tracking.status'] ?? null;
  return {
    kunde: p.client.name,
    projekt: p.name,
    werbekonto: facts['kampagne.werbekonto'] ? `Meta ${facts['kampagne.werbekonto']}` : null,
    anzeigen: creatives.map((c) => ({ id: c.id, label: c.label, headline: c.headline })),
    zielgruppe: facts['kampagne.zielgruppe'] ? factText(facts['kampagne.zielgruppe']) : null,
    region: facts['region'] ? factText(facts['region']) : null,
    zielseite: creatives[0]?.landing_url ?? null,
    messung: tracking,
    zeitraum,
    budget_cents: budget,
    angebot: facts['kampagne.angebot'] ? factText(facts['kampagne.angebot']) : facts['kampagne.gutachtenart'] ? factText(facts['kampagne.gutachtenart']) : null,
    platzierungen: ['Facebook Feed', 'Instagram Feed', 'Instagram Story', 'Facebook Story'],
    campaign,
  };
}

export const DEFAULT_RULES = {
  // Mindestdatenmenge je Motiv
  min_spend_cents: 15000,
  min_leads: 8,
  // Anfragen zählen erst nach dieser Nachlaufzeit (Tage), damit Rückmeldungen vorliegen können
  lag_days: 2,
  // Anteil der gereiften Anfragen, für die eine Bewertung (qualifiziert/unpassend) vorliegen muss
  min_feedback_ratio: 0.8,
  // Mindestvorsprung bei Kosten je qualifizierter Anfrage
  min_advantage_pct: 25,
  // Maximale Verschiebung des Budgetanteils je Schritt (Prozentpunkte)
  max_shift_pp: 15,
  // Untergrenze für das schwächere Motiv (Prozent), damit der Test weiter misst
  min_share_pct: 20,
  // Wartezeit bis zur nächsten Entscheidung (Tage)
  cooldown_days: 3,
  // Darf die App selbst verschieben? (sonst nur Vorschlag)
  auto_shift: true,
};
export type Rules = typeof DEFAULT_RULES;

/** Einmalige Freigabe des Tests. Startet (im Demomodus simuliert) und setzt das Plattformlimit. */
export async function approveLaunch(ctx: Ctx, pid: string) {
  const r = await launchReview(ctx, pid);
  const missing: string[] = [];
  if (!r.werbekonto) missing.push('Werbekonto');
  if (r.anzeigen.length < 2) missing.push('zwei fertige Anzeigen');
  if (!r.budget_cents) missing.push('bestätigtes Budget');
  if (!r.zeitraum) missing.push('Zeitraum');
  if (!r.zielseite) missing.push('Zielseite');
  if (missing.length) throw new UserError(`Freigabe nicht möglich, es fehlt: ${missing.join(', ')}.`);
  const campaign = r.campaign;
  if (campaign.status !== 'entwurf') return campaign.id;
  const p = (await getProject(ctx, pid))!;
  const facts = confirmed(await getFacts(ctx, pid));
  const accountId = await upsertAdAccount(ctx, pid, 'meta', String(facts['kampagne.werbekonto']));
  await ctx.db.prepare(`UPDATE projects SET budget_limit_cents=? WHERE id=?`).bind(r.budget_cents, pid).run();
  await ctx.db
    .prepare(`UPDATE campaigns SET status='freigegeben', ad_account_id=?, start_date=?, end_date=?, budget_cents=?, approved_at=?, approval_snapshot=?, targeting=? WHERE id=?`)
    .bind(accountId, r.zeitraum.from, r.zeitraum.to, r.budget_cents, nowIso(ctx), JSON.stringify(r), JSON.stringify({ region: r.region, zielgruppe: r.zielgruppe }), campaign.id)
    .run();
  await ctx.db.prepare(`UPDATE creatives SET status='freigegeben' WHERE campaign_id=? AND project_id=?`).bind(campaign.id, pid).run();
  await audit(ctx, pid, 'inhaber', 'test_freigegeben', { kampagne: campaign.id, budget: euro(r.budget_cents), zeitraum: r.zeitraum });

  // 1) Kampagne anlegen (pausiert) mit Ausgabenlimit, 2) Limit zurücklesen, 3) aktivieren.
  const launch = await enqueue(ctx, {
    projectId: pid,
    key: `ads_launch:${campaign.id}`,
    kind: 'ads_launch',
    payload: { action: 'launch', adAccountId: facts['kampagne.werbekonto'], name: `${p.client.name} – ${campaign.name}`, capCents: r.budget_cents, campaignId: campaign.id },
  });
  const res = await processOutbox(ctx, launch.row.id);
  if (res.status === 'simuliert' || res.status === 'gesendet') {
    const ext = res.provider_ref?.replace(/^meta-campaign:/, '') ?? null;
    await ctx.db
      .prepare(`UPDATE campaigns SET status='aktiv', external_id=?, platform_cap_cents=?, platform_cap_verified_at=?, tracking_verified_at=? WHERE id=?`)
      .bind(ext, r.budget_cents, nowIso(ctx), r.messung === 'Getestet: Testanfrage kam an' ? nowIso(ctx) : null, campaign.id)
      .run();
    await ctx.db.prepare(`UPDATE creatives SET status='aktiv', external_ad_id=COALESCE(external_ad_id, 'demo-ad-' || substr(id, -6)) WHERE campaign_id=?`).bind(campaign.id).run();
    await audit(ctx, pid, 'app', ctx.demo ? 'test_gestartet_simuliert' : 'kampagne_angelegt', { kampagne: campaign.id, limit: euro(r.budget_cents) });
  }
  return campaign.id;
}

// ---------- Budgetwächter ----------

export interface BudgetStatus {
  limitCents: number | null;
  spentCents: number;
  capsSumCents: number;
  remainingCents: number;
  autoAllowed: boolean;
  reasons: string[];
  perChannel: { channel: string; name: string; spent: number; cap: number | null; verified: boolean; enabled: boolean }[];
}

export async function spendByCampaign(ctx: Ctx, pid: string): Promise<Record<string, number>> {
  const rows = await ctx.db
    .prepare(`SELECT c.campaign_id AS id, SUM(s.spend_cents) AS spend FROM ad_stats s JOIN creatives c ON c.id=s.creative_id WHERE s.project_id=? GROUP BY c.campaign_id`)
    .bind(pid)
    .all<{ id: string; spend: number }>();
  return Object.fromEntries(rows.results.map((r) => [r.id, r.spend ?? 0]));
}

export async function budgetStatus(ctx: Ctx, pid: string): Promise<BudgetStatus> {
  const p = (await getProject(ctx, pid))!;
  const campaigns = (await getCampaigns(ctx, pid)).filter((c) => c.status !== 'entwurf');
  const spend = await spendByCampaign(ctx, pid);
  const reasons: string[] = [];
  const perChannel = campaigns.map((c) => ({
    channel: c.channel,
    name: c.name,
    spent: spend[c.id] ?? 0,
    cap: c.platform_cap_cents,
    verified: !!c.platform_cap_verified_at,
    enabled: !!c.enabled && ['freigegeben', 'aktiv', 'pausiert'].includes(c.status),
  }));
  const spent = perChannel.reduce((s, c) => s + c.spent, 0);
  const capsSum = perChannel.filter((c) => c.enabled).reduce((s, c) => s + (c.cap ?? 0), 0);
  if (p.budget_limit_cents == null) reasons.push('Es ist noch kein Gesamtbudget für das Projekt freigegeben.');
  for (const c of perChannel.filter((x) => x.enabled)) {
    if (!c.verified || c.cap == null)
      reasons.push(
        c.channel === 'google'
          ? `Google-Kampagne „${c.name}“ hat kein auf der Plattform bestätigtes Gesamtbudget. Ein Tagesbudget kann dort überschritten werden, daher bleibt die Automatik gesperrt.`
          : `Kampagne „${c.name}“ hat kein bestätigtes Ausgabenlimit auf der Plattform.`,
      );
  }
  if (p.budget_limit_cents != null && capsSum > p.budget_limit_cents)
    reasons.push(`Die Plattformlimits aller Kampagnen (${euro(capsSum)}) liegen über dem freigegebenen Gesamtbudget (${euro(p.budget_limit_cents)}).`);
  if (p.automation_paused) reasons.push('Der Pausenschalter des Projekts ist aktiv.');
  const limit = p.budget_limit_cents;
  return {
    limitCents: limit,
    spentCents: spent,
    capsSumCents: capsSum,
    remainingCents: limit == null ? 0 : Math.max(0, limit - spent),
    autoAllowed: reasons.length === 0,
    reasons,
    perChannel,
  };
}

/** Zusätzlichen Kanal (Google Search) als Entwurf anlegen – separat aktivierbar. */
export async function addGoogleCampaign(ctx: Ctx, pid: string, budgetCents: number) {
  const st = await budgetStatus(ctx, pid);
  if (st.limitCents != null && st.capsSumCents + budgetCents > st.limitCents)
    throw new UserError(`Das würde das freigegebene Gesamtbudget überschreiten (${euro(st.capsSumCents + budgetCents)} > ${euro(st.limitCents)}). Bitte zuerst das Meta-Budget reduzieren oder das Gesamtbudget neu freigeben.`);
  const cid = id('kmp');
  await ctx.db
    .prepare(`INSERT INTO campaigns (id, project_id, channel, name, objective, status, enabled, budget_cents, auto_rules, created_at) VALUES (?,?,'google','Google Search', 'leads', 'freigegeben', 1, ?, ?, ?)`)
    .bind(cid, pid, budgetCents, JSON.stringify(DEFAULT_RULES), nowIso(ctx))
    .run();
  await audit(ctx, pid, 'inhaber', 'kanal_hinzugefuegt', { channel: 'google', budget: euro(budgetCents) });
  return cid;
}

export async function setCampaignEnabled(ctx: Ctx, pid: string, campaignId: string, enabled: boolean) {
  await ctx.db.prepare(`UPDATE campaigns SET enabled=? WHERE id=? AND project_id=?`).bind(enabled ? 1 : 0, campaignId, pid).run();
  await audit(ctx, pid, 'inhaber', enabled ? 'kanal_aktiviert' : 'kanal_deaktiviert', { campaignId });
}

export async function setRules(ctx: Ctx, pid: string, campaignId: string, rules: Partial<Rules>) {
  const c = await ctx.db.prepare(`SELECT auto_rules FROM campaigns WHERE id=? AND project_id=?`).bind(campaignId, pid).first<{ auto_rules: string }>();
  if (!c) throw new UserError('Kampagne nicht gefunden.');
  const merged = { ...DEFAULT_RULES, ...parseJson(c.auto_rules, {}), ...rules };
  await ctx.db.prepare(`UPDATE campaigns SET auto_rules=? WHERE id=?`).bind(JSON.stringify(merged), campaignId).run();
  await audit(ctx, pid, 'inhaber', 'regeln_geaendert', rules);
}

// ---------- Zahlen und Bewertung ----------

export interface VariantStats {
  creativeId: string;
  label: string;
  shareBp: number;
  spend: number;
  impressions: number;
  clicks: number;
  forms: number;
  leads: number;
  matured: number;
  qualified: number;
  unqualified: number;
  pending: number;
  won: number;
  wonValue: number;
  cpl: number | null;
  cpql: number | null;
}

export async function variantStats(ctx: Ctx, pid: string, campaignId: string, lagDays = DEFAULT_RULES.lag_days): Promise<VariantStats[]> {
  const creatives = (await ctx.db.prepare(`SELECT * FROM creatives WHERE campaign_id=? AND project_id=? ORDER BY label`).bind(campaignId, pid).all<any>()).results;
  const cutoff = addDays(ctx.now, -lagDays).toISOString();
  const out: VariantStats[] = [];
  for (const c of creatives) {
    const s = await ctx.db
      .prepare(`SELECT COALESCE(SUM(spend_cents),0) spend, COALESCE(SUM(impressions),0) imp, COALESCE(SUM(clicks),0) clk, COALESCE(SUM(form_leads),0) forms FROM ad_stats WHERE creative_id=? AND project_id=?`)
      .bind(c.id, pid)
      .first<any>();
    const l = await ctx.db
      .prepare(
        `SELECT COUNT(*) n,
           SUM(CASE WHEN received_at <= ? THEN 1 ELSE 0 END) matured,
           SUM(CASE WHEN received_at <= ? AND qualified=1 THEN 1 ELSE 0 END) q,
           SUM(CASE WHEN received_at <= ? AND qualified=0 THEN 1 ELSE 0 END) uq,
           SUM(CASE WHEN status IN ('auftrag_gewonnen','bezahlt') THEN 1 ELSE 0 END) won,
           COALESCE(SUM(CASE WHEN status IN ('auftrag_gewonnen','bezahlt') THEN won_value_cents ELSE 0 END),0) wonv
         FROM leads WHERE creative_id=? AND project_id=? AND duplicate_of IS NULL`,
      )
      .bind(cutoff, cutoff, cutoff, c.id, pid)
      .first<any>();
    const matured = l.matured ?? 0;
    const q = l.q ?? 0;
    out.push({
      creativeId: c.id,
      label: c.label,
      shareBp: c.budget_share_bp,
      spend: s.spend,
      impressions: s.imp,
      clicks: s.clk,
      forms: s.forms,
      leads: l.n ?? 0,
      matured,
      qualified: q,
      unqualified: l.uq ?? 0,
      pending: matured - q - (l.uq ?? 0),
      won: l.won ?? 0,
      wonValue: l.wonv ?? 0,
      cpl: l.n ? Math.round(s.spend / l.n) : null,
      cpql: q ? Math.round(s.spend / q) : null,
    });
  }
  return out;
}

export interface Decision {
  decision: 'beobachten' | 'bevorzugen' | 'gesperrt' | 'pausiert' | 'vorschlag';
  reason: string;
  change?: { from: Record<string, number>; to: Record<string, number> };
  stats: VariantStats[];
}

/** Reine Entscheidungslogik – nachvollziehbar und testbar. */
export function decide(stats: VariantStats[], rules: Rules, ctx: { trackingOk: boolean; budget: BudgetStatus; lastChangeAt: string | null; now: Date }): Decision {
  const pct = (bp: number) => Math.round(bp / 100);
  if (ctx.budget.reasons.some((r) => r.includes('Pausenschalter'))) return { decision: 'pausiert', reason: 'Der Pausenschalter ist aktiv; die App ändert nichts.', stats };
  if (!ctx.trackingOk) return { decision: 'beobachten', reason: 'Die Messung der Anfragen ist nicht bestätigt, deshalb vergleiche ich die Motive noch nicht.', stats };
  if (stats.length < 2) return { decision: 'beobachten', reason: 'Es läuft nur ein Motiv; es gibt nichts zu vergleichen.', stats };
  for (const s of stats) {
    if (s.spend < rules.min_spend_cents)
      return { decision: 'beobachten', reason: `${s.label} hat erst ${euro(s.spend)} ausgegeben (mindestens ${euro(rules.min_spend_cents)} je Motiv nötig).`, stats };
    if (s.matured < rules.min_leads)
      return { decision: 'beobachten', reason: `${s.label} hat erst ${s.matured} auswertbare Anfragen (mindestens ${rules.min_leads}; Anfragen der letzten ${rules.lag_days} Tage zählen noch nicht).`, stats };
    const ratio = s.matured ? (s.qualified + s.unqualified) / s.matured : 0;
    if (ratio < rules.min_feedback_ratio)
      return { decision: 'beobachten', reason: `Für ${s.pending} von ${s.matured} Anfragen zu ${s.label} fehlt noch die Rückmeldung, ob sie qualifiziert waren.`, stats };
  }
  if (ctx.lastChangeAt) {
    const next = addDays(new Date(ctx.lastChangeAt), rules.cooldown_days);
    if (next > ctx.now) return { decision: 'beobachten', reason: `Die letzte Budgetänderung ist zu frisch; nächste Entscheidung frühestens am ${next.toLocaleDateString('de-DE')}.`, stats };
  }
  const withQ = stats.filter((s) => s.qualified > 0);
  if (withQ.length === 0) return { decision: 'beobachten', reason: 'Noch keines der Motive hat eine qualifizierte Anfrage gebracht.', stats };
  // Wenn genug Aufträge bekannt sind: Auftragswert je Werbe-Euro, sonst Kosten je qualifizierter Anfrage.
  const useWon = stats.every((s) => s.won >= 3);
  const metric = (s: VariantStats) => (useWon ? (s.spend ? s.wonValue / s.spend : 0) : s.cpql ?? Number.POSITIVE_INFINITY);
  const sorted = [...stats].sort((a, b) => (useWon ? metric(b) - metric(a) : metric(a) - metric(b)));
  const [best, second] = sorted;
  const advantage = useWon ? (metric(best) - metric(second)) / Math.max(metric(second), 1e-9) : (metric(second) - metric(best)) / Math.max(metric(best), 1);
  const advPct = Math.round(advantage * 100);
  if (advantage * 100 < rules.min_advantage_pct)
    return { decision: 'beobachten', reason: `Der Unterschied zwischen den Motiven beträgt ${Number.isFinite(advPct) ? advPct : '–'} % und liegt unter der Schwelle von ${rules.min_advantage_pct} %.`, stats };
  const maxShift = rules.max_shift_pp * 100;
  const floor = rules.min_share_pct * 100;
  const shift = Math.min(maxShift, Math.max(0, second.shareBp - floor));
  if (shift <= 0) return { decision: 'beobachten', reason: `${best.label} ist bereits maximal bevorzugt; ${second.label} behält ${rules.min_share_pct} % zum Weitermessen.`, stats };
  const from = Object.fromEntries(stats.map((s) => [s.label, pct(s.shareBp)]));
  const to = { ...from, [best.label]: pct(best.shareBp + shift), [second.label]: pct(second.shareBp - shift) };
  const why = useWon
    ? `${best.label} bringt ${euro(Math.round(metric(best) * 100))} Auftragswert je 100 € Werbung gegenüber ${euro(Math.round(metric(second) * 100))}.`
    : `${best.label} kostet ${euro(best.cpql)} je qualifizierter Anfrage (${best.qualified} von ${best.leads}), ${second.label} ${second.cpql == null ? 'hat keine qualifizierte' : `${euro(second.cpql)} (${second.qualified} von ${second.leads})`}.`;
  const fewerForms = best.forms < second.forms ? ` Obwohl ${best.label} weniger Formulare erhält (${best.forms} statt ${second.forms}), passen mehr Anfragen zu den gewünschten Aufträgen.` : '';
  if (!ctx.budget.autoAllowed)
    return { decision: 'gesperrt', reason: `${why}${fewerForms} Automatische Verschiebung ist gesperrt: ${ctx.budget.reasons[0]}`, change: { from, to }, stats };
  return {
    decision: rules.auto_shift ? 'bevorzugen' : 'vorschlag',
    reason: `${why}${fewerForms} Ich verschiebe ${rules.max_shift_pp < shift / 100 ? rules.max_shift_pp : shift / 100} Prozentpunkte des verbleibenden Budgets zu ${best.label}; das Gesamtbudget bleibt unverändert.`,
    change: { from, to },
    stats,
  };
}

/** Optimierungslauf je Kampagne: entscheidet, protokolliert und setzt (simuliert) die neuen Budgets. */
export async function runOptimization(ctx: Ctx, pid: string): Promise<Decision[]> {
  const out: Decision[] = [];
  const campaigns = (await getCampaigns(ctx, pid)).filter((c) => c.status === 'aktiv' && c.enabled && c.channel === 'meta');
  const budget = await budgetStatus(ctx, pid);
  for (const c of campaigns) {
    const rules: Rules = { ...DEFAULT_RULES, ...parseJson(c.auto_rules, {}) };
    const stats = await variantStats(ctx, pid, c.id, rules.lag_days);
    const last = await ctx.db.prepare(`SELECT created_at FROM optimization_log WHERE campaign_id=? AND decision='bevorzugen' ORDER BY created_at DESC LIMIT 1`).bind(c.id).first<{ created_at: string }>();
    const d = decide(stats, rules, { trackingOk: !!c.tracking_verified_at, budget, lastChangeAt: last?.created_at ?? null, now: ctx.now });
    const basis = stats.map((s) => `${s.label}: ${euro(s.spend)} · ${s.forms} Formulare · ${s.leads} Anfragen · ${s.qualified} qualifiziert · ${s.unqualified} unpassend · ${s.pending} offen`).join(' | ');
    // Idempotent: höchstens eine Entscheidung gleicher Art je Kampagne und Tag
    const logId = `opt_${c.id}_${today(ctx)}_${d.decision}`;
    const exists = await ctx.db.prepare(`SELECT id FROM optimization_log WHERE id=?`).bind(logId).first();
    if (exists) {
      out.push(d);
      continue;
    }
    let result: string | null = null;
    if (d.decision === 'bevorzugen' && d.change) {
      const remaining = Math.max(0, (c.platform_cap_cents ?? 0) - stats.reduce((s, x) => s + x.spend, 0));
      for (const s of stats) {
        const newPct = d.change.to[s.label];
        await ctx.db.prepare(`UPDATE creatives SET budget_share_bp=? WHERE id=? AND project_id=?`).bind(newPct * 100, s.creativeId, pid).run();
        const job = await enqueue(ctx, {
          projectId: pid,
          key: `ads_budget:${s.creativeId}:${today(ctx)}`,
          kind: 'ads_budget',
          payload: { action: 'set_adset_budget', externalAdsetId: s.creativeId, lifetimeBudgetCents: Math.floor((remaining * newPct) / 100) },
        });
        await processOutbox(ctx, job.row.id);
      }
      result = `Neue Verteilung des Restbudgets ${euro(remaining)}: ${Object.entries(d.change.to).map(([k, v]) => `${k} ${v} %`).join(', ')}`;
    }
    await ctx.db
      .prepare(`INSERT INTO optimization_log (id, project_id, campaign_id, decision, reason, before, change, data_basis, result, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .bind(logId, pid, c.id, d.decision, d.reason, d.change ? JSON.stringify(d.change.from) : null, d.change ? JSON.stringify(d.change.to) : null, basis, result, nowIso(ctx))
      .run();
    await audit(ctx, pid, 'app', `optimierung_${d.decision}`, d.reason);
    out.push(d);
  }
  return out;
}

/** Budget- und Laufzeitgrenzen durchsetzen: Limit erreicht oder Enddatum vorbei -> pausieren/beenden. */
export async function enforceLimits(ctx: Ctx, pid: string) {
  const campaigns = (await getCampaigns(ctx, pid)).filter((c) => c.status === 'aktiv');
  const spend = await spendByCampaign(ctx, pid);
  const st = await budgetStatus(ctx, pid);
  for (const c of campaigns) {
    const overCap = c.platform_cap_cents != null && (spend[c.id] ?? 0) >= c.platform_cap_cents;
    const overProject = st.limitCents != null && st.spentCents >= st.limitCents;
    const ended = c.end_date && c.end_date < today(ctx);
    if (overCap || overProject || ended) {
      const job = await enqueue(ctx, { projectId: pid, key: `ads_stop:${c.id}`, kind: 'ads_stop', payload: { action: 'pause', externalCampaignId: c.external_id } });
      await processOutbox(ctx, job.row.id);
      await ctx.db.prepare(`UPDATE campaigns SET status='beendet' WHERE id=?`).bind(c.id).run();
      const why = ended ? `Der Testzeitraum endete am ${c.end_date}. Es gibt keine automatische Verlängerung.` : `Das freigegebene Budget von ${euro(c.platform_cap_cents ?? st.limitCents)} ist ausgeschöpft.`;
      await inboxItem(ctx, { projectId: pid, kind: 'hinweis', title: `Kampagne beendet: ${c.name}`, body: why, nextAction: 'Ergebnisse im Projekt ansehen und über einen Folgetest entscheiden.', link: `/p/${pid}/kampagne`, dedupeKey: `ende:${c.id}` });
      await audit(ctx, pid, 'app', 'kampagne_beendet', why);
    }
  }
}

// ---------- Demo-Simulation ----------

/**
 * Simuliert Auslieferung und Anfragen. Szenario "bildtest": Motiv A bringt günstige Formulare,
 * aber viele unpassende Kontakte; Motiv B weniger Formulare, dafür mehr passende Gutachtenanfragen.
 * Die "Wahrheit" je Anfrage liegt in raw.demo_qualifiziert und wird erst über "Rückmeldungen eintragen" sichtbar.
 */
export async function simulateDays(ctx: Ctx, pid: string, days: number) {
  if (!ctx.demo) throw new UserError('Simulation ist nur im Demomodus möglich.');
  const c = (await getCampaigns(ctx, pid)).find((x) => x.status === 'aktiv' && x.channel === 'meta');
  if (!c) throw new UserError('Es läuft keine (simulierte) Kampagne. Bitte zuerst den Test freigeben.');
  const creatives = (await ctx.db.prepare(`SELECT * FROM creatives WHERE campaign_id=? ORDER BY label`).bind(c.id).all<any>()).results;
  const totalDays = Math.max(1, Math.round((new Date(c.end_date).getTime() - new Date(c.start_date).getTime()) / 86400_000) + 1);
  const dailyTotal = Math.floor(c.platform_cap_cents / totalDays);
  const profile: Record<string, { cpl: number; q: number }> = { 'Motiv A': { cpl: 1400, q: 0.2 }, 'Motiv B': { cpl: 2300, q: 0.7 } };
  const seedRand = (s: string) => {
    let h = 2166136261;
    for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) % 10000) / 10000;
  };
  const objects = ['Einfamilienhaus', 'Eigentumswohnung', 'Mehrfamilienhaus', 'Doppelhaushälfte'];
  const firstStart = new Date(c.start_date);
  const existing = await ctx.db.prepare(`SELECT MAX(date) d FROM ad_stats WHERE project_id=?`).bind(pid).first<{ d: string | null }>();
  let day = existing?.d ? addDays(new Date(existing.d), 1) : firstStart;
  for (let i = 0; i < days; i++, day = addDays(day, 1)) {
    const dateStr = day.toISOString().slice(0, 10);
    if (dateStr > c.end_date || dateStr > today(ctx)) break; // nur bis zur aktuellen (Demo-)Uhrzeit
    const spentSoFar = (await spendByCampaign(ctx, pid))[c.id] ?? 0;
    const capLeft = c.platform_cap_cents - spentSoFar;
    if (capLeft <= 0) break; // Plattformlimit: keine Ausgaben darüber
    for (const cr of creatives) {
      const rnd = seedRand(cr.label + dateStr);
      const pr = profile[cr.label] ?? { cpl: 2000, q: 0.5 };
      const spend = Math.min(Math.floor((dailyTotal * cr.budget_share_bp) / 10000), Math.floor(capLeft * (cr.budget_share_bp / 10000)));
      const exp = spend / pr.cpl;
      const forms = Math.floor(exp) + (rnd() < exp - Math.floor(exp) ? 1 : 0);
      await ctx.db
        .prepare(`INSERT INTO ad_stats (creative_id, project_id, date, spend_cents, impressions, clicks, form_leads, synced_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(creative_id, date) DO NOTHING`)
        .bind(cr.id, pid, dateStr, spend, Math.round(spend / 1.1), Math.round(spend / 90), forms, nowIso(ctx))
        .run();
      for (let k = 0; k < forms; k++) {
        const good = rnd() < pr.q;
        await ingestLead(ctx, {
          projectId: pid,
          creativeId: cr.id,
          source: 'anzeige',
          sourceDetail: `Meta Lead-Formular · ${cr.label}`,
          name: `Demo-Interessent ${cr.label.slice(-1)}${dateStr.slice(8)}-${k + 1}`,
          phone: `+49 151 ${String(Math.floor(rnd() * 9e7) + 1e7)}`,
          concern: good ? 'Bewertung für Verkauf / Erbschaft' : 'Nur allgemeine Preisfrage',
          objectType: objects[Math.floor(rnd() * objects.length)],
          location: 'Raum Bochum',
          raw: { demo_qualifiziert: good },
          externalRef: `demo:${cr.id}:${dateStr}:${k}`,
          receivedAt: `${dateStr}T${String(8 + (k % 12)).padStart(2, '0')}:15:00.000Z`,
        });
      }
    }
  }
  await audit(ctx, pid, 'app', 'demo_tage_simuliert', { tage: days });
  await enforceLimits(ctx, pid);
}

/** Demo: Rückmeldungen (qualifiziert/unpassend) für gereifte Anfragen eintragen, wie sie der Inhaber eintragen würde. */
export async function simulateFeedback(ctx: Ctx, pid: string, ratio = 1) {
  if (!ctx.demo) throw new UserError('Nur im Demomodus.');
  const cutoff = addDays(ctx.now, -DEFAULT_RULES.lag_days).toISOString();
  const rows = (await ctx.db.prepare(`SELECT id, raw FROM leads WHERE project_id=? AND qualified IS NULL AND received_at<=? AND raw LIKE '%demo_qualifiziert%'`).bind(pid, cutoff).all<any>()).results;
  const take = Math.floor(rows.length * ratio);
  for (const r of rows.slice(0, take)) await setQualified(ctx, r.id, !!parseJson<any>(r.raw, {}).demo_qualifiziert, 'inhaber');
  return take;
}
