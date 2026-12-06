/**
 * Aus Gesprächsnotizen ein prüfbares Briefing machen: Vorschläge (nie automatisch bestätigt),
 * erkannte Leistungen und offene Fragen. Regelbasiert und damit nachvollziehbar.
 */
import type { Ctx } from '../lib/core';
import { audit, id, nowIso } from '../lib/core';
import { setFact } from './facts';

export interface BriefingDraft {
  services: { code: string; evidence: string }[];
  suggestions: { key: string; value: unknown; evidence: string }[];
  openQuestions: string[];
  summary: string;
}

const SERVICE_HINTS: [string, RegExp][] = [
  ['website_premium', /\b(website|webseite|homepage|internetseite|relaunch)\b/i],
  ['landingpage', /\b(landing ?page|zielseite)\b/i],
  ['werbekampagne', /\b(anzeige|anzeigen|werbung|meta|facebook|instagram ads|google ads|kampagne)\b/i],
  ['social_media', /\b(social media|instagram|facebook-seite|beiträge|posts?)\b/i],
  ['tracking', /\b(tracking|messung|conversion|pixel)\b/i],
  ['lead_betreuung', /\b(anfragen|leads?|interessenten)\b/i],
  ['agent_email', /\b(e-?mails? beantworten|postfach|e-?mail-support)\b/i],
  ['agent_telefon', /\b(telefon|anrufe|erreichbarkeit|rufumleitung)\b/i],
  ['agent_chat', /\b(chat|website-chat)\b/i],
  ['agent_termin', /\b(termin|kalender|buchung)\b/i],
  ['agent_unterlagen', /\b(unterlagen|dokumente|grundriss|flächenaufstellung)\b/i],
];

function sentenceWith(text: string, idx: number) {
  const start = Math.max(0, text.lastIndexOf('.', idx) + 1);
  const end = text.indexOf('.', idx);
  return text.slice(start, end === -1 ? undefined : end + 1).trim().slice(0, 200);
}

export function draftFromNotes(notes: string): BriefingDraft {
  const services: BriefingDraft['services'] = [];
  for (const [code, re] of SERVICE_HINTS) {
    const m = re.exec(notes);
    if (m) services.push({ code, evidence: sentenceWith(notes, m.index) });
  }
  const suggestions: BriefingDraft['suggestions'] = [];
  const money = /(\d{1,3}(?:\.\d{3})*|\d+)\s?(?:€|euro)/i.exec(notes);
  if (money) suggestions.push({ key: 'kampagne.budget', value: { options: [`${money[1]} €`], note: 'Aus der Gesprächsnotiz – ein Planungswert ist noch keine Budgetfreigabe.' }, evidence: sentenceWith(notes, money.index) });
  const region = /\b(?:in|im raum|rund um|umkreis(?: von)?)\s+([A-ZÄÖÜ][\wäöüß-]+(?:\s[A-ZÄÖÜ][\wäöüß-]+)?)/.exec(notes);
  if (region) suggestions.push({ key: 'region', value: { options: [region[1]] }, evidence: sentenceWith(notes, region.index) });
  const openQuestions: string[] = [];
  if (!money) openQuestions.push('Welches Budget ist realistisch?');
  if (!region) openQuestions.push('In welchem Gebiet arbeitet der Kunde?');
  if (!/\b(ziel|möchte|will|soll)\b/i.test(notes)) openQuestions.push('Was ist das wichtigste Ziel der Zusammenarbeit?');
  if (!/\b(ansprechpartner|telefon|mail|@)\b/i.test(notes)) openQuestions.push('Wer ist Ansprechpartner und wie ist er erreichbar?');
  if (!/\b(start|ab|bis|monat|laufzeit)\b/i.test(notes)) openQuestions.push('Ab wann und wie lange soll die Zusammenarbeit laufen?');
  openQuestions.push('Welche Aussagen (Erfahrung, Zahlen, Referenzen) darf ich verwenden?');
  const summary = `Erkannt: ${services.length ? services.map((s) => s.code).join(', ') : 'keine Leistungen'}. ${suggestions.length} Vorschläge zur Bestätigung, ${openQuestions.length} offene Fragen.`;
  return { services, suggestions, openQuestions, summary };
}

export async function addNote(ctx: Ctx, pid: string, body: string, kind = 'gespraech') {
  const nid = id('not');
  await ctx.db.prepare(`INSERT INTO notes (id, project_id, kind, body, created_at) VALUES (?,?,?,?,?)`).bind(nid, pid, kind, body.slice(0, 20000), nowIso(ctx)).run();
  await audit(ctx, pid, 'inhaber', 'notiz_erfasst', { id: nid });
  return nid;
}

export async function listNotes(ctx: Ctx, pid: string) {
  return (await ctx.db.prepare(`SELECT * FROM notes WHERE project_id=? ORDER BY created_at DESC`).bind(pid).all<any>()).results;
}

/** Vorschläge als 'vorschlag' speichern – Bestätigung erfolgt ausschließlich durch den Inhaber. */
export async function storeSuggestions(ctx: Ctx, pid: string, d: BriefingDraft) {
  for (const s of d.suggestions) await setFact(ctx, pid, s.key, s.value, 'vorschlag', 'notiz', 'app');
}
