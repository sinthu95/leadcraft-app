/** Startseite "Heute": Was ist neu, was muss ich entscheiden, was fehlt, was hat die App erledigt? */
import type { Ctx } from '../lib/core';
import { addDays, dateDe, euro, getSetting, nowIso, setSetting } from '../lib/core';
import { advanceProject, dueFollowUps, type Card } from './assistant';
import { dueInvoices } from './billing';
import { listLeads, SOURCE_LABEL } from './leads';
import { listProjects } from './projects';

export interface TodayView {
  top: Card | null;
  cards: Card[];
  waiting: Card[];
  news: { at: string; text: string; link?: string }[];
  doneByApp: { at: string; text: string; project?: string }[];
  counts: { leadsNew: number; approvals: number; questions: number; invoicesDue: number };
}

const ACTION_TEXT: Record<string, string> = {
  anfrage_eingegangen: 'Neue Anfrage eingegangen',
  vorschlag_erfasst: 'Vorschlag zur Bestätigung vorbereitet',
  schritt_ausgefuehrt: 'Arbeitsschritt erledigt',
  briefing_entwurf_erstellt: 'Briefing-Entwurf aus Notiz erstellt',
  anzeigen_erstellt: 'Anzeigen mit Vorschau erstellt',
  rechnungsentwurf_erstellt: 'Rechnungsentwurf vorbereitet',
  kundenanfrage_erledigt: 'Kundenanfrage abgeschlossen',
  optimierung_beobachten: 'Kampagne geprüft: weiter beobachten',
  optimierung_bevorzugen: 'Budget zum besseren Motiv verschoben',
  optimierung_gesperrt: 'Optimierung geprüft (Automatik gesperrt)',
  test_gestartet_simuliert: 'Bildtest gestartet (simuliert)',
  kampagne_beendet: 'Kampagne beendet',
  datei_hochgeladen: 'Datei eingegangen',
  agent_entwurf: 'Agent hat Antwort vorbereitet',
  agent_auto_antwort: 'Agent hat Standardfrage beantwortet',
  agent_eskalation: 'Agent hat Vorgang an dich übergeben',
  rueckrufnotiz_erstellt: 'Rückrufnotiz erstellt',
  termin_gebucht: 'Termin gebucht',
  erinnerung_gestoppt: 'Überholte Erinnerung gestoppt',
  monatsbericht_erstellt: 'Monatsbericht erstellt',
};

export async function buildToday(ctx: Ctx): Promise<TodayView> {
  const cards: Card[] = [];
  const waiting: Card[] = [];
  const projects = await listProjects(ctx);
  const pname = new Map(projects.map((p) => [p.id, p.name]));
  const cname = new Map(projects.map((p) => [p.id, p.client_name]));

  // 1. Neue Anfragen – gehen immer zuerst an mich
  const newLeads = await listLeads(ctx, { status: ['neu'] });
  for (const l of newLeads.slice(0, 20))
    cards.push({
      kind: 'anfrage',
      projectId: l.project_id,
      projectName: l.project_id ? pname.get(l.project_id) : 'Quelle unbekannt',
      clientName: l.project_id ? cname.get(l.project_id) : undefined,
      title: `Neue Anfrage (${SOURCE_LABEL[l.source] ?? l.source})${l.duplicate_of ? ' · mögliche Dublette' : ''}`,
      question: `${l.object_type ? l.object_type + ': ' : ''}${(l.concern ?? 'Anliegen nicht angegeben').slice(0, 200).replace(/[.!?\s]+$/, '')}. Qualifiziert, Rückfrage, unpassend oder zur Übergabe freigeben?`,
      action: { label: 'Prüfen', href: `/posteingang/${l.id}` },
      priority: l.project_id ? 10 : 11,
    });

  // 2. Begonnene Übergaben, die noch nicht bestätigt sind
  const open = await ctx.db.prepare(`SELECT h.*, l.name AS lead_name FROM handoffs h JOIN leads l ON l.id=h.lead_id WHERE h.status!='bestaetigt'`).all<any>();
  for (const h of open.results)
    cards.push({ kind: 'freigabe', projectId: h.project_id, projectName: pname.get(h.project_id), clientName: cname.get(h.project_id), title: 'Übergabe noch nicht bestätigt', question: `Ist die Nachricht an ${h.recipient} wirklich rausgegangen? Erst dann gilt die Anfrage${h.lead_name ? ` von ${h.lead_name}` : ''} als übergeben.`, action: { label: 'Übergabe prüfen', href: `/posteingang/${h.lead_id}` }, priority: 16 });

  // 3. Fehler mit Ursache und nächster Aktion
  const errs = await ctx.db.prepare(`SELECT * FROM inbox_items WHERE resolved_at IS NULL AND kind IN ('fehler','pruefung') ORDER BY created_at DESC LIMIT 10`).all<any>();
  for (const e of errs.results)
    cards.push({ kind: 'fehler', projectId: e.project_id, projectName: e.project_id ? pname.get(e.project_id) : undefined, title: e.title, question: `${e.body}${e.next_action ? ' Nächster Schritt: ' + e.next_action : ''}`, action: { label: 'Ansehen', href: e.link ?? '/posteingang' }, secondary: { label: 'Erledigt', href: `/meldung/${e.id}/erledigt` }, priority: e.kind === 'fehler' ? 12 : 22 });

  // 4. Agenten-Vorgänge zur Prüfung
  const esc = await ctx.db
    .prepare(
      `SELECT t.id AS thread_id, t.project_id, t.category, COUNT(*) n,
         (SELECT body FROM agent_messages i WHERE i.thread_id=t.id AND i.direction='ein' ORDER BY i.created_at DESC LIMIT 1) AS inbound
       FROM agent_messages m JOIN agent_threads t ON t.id=m.thread_id
       WHERE m.status='zur_pruefung' AND t.is_test=0 GROUP BY t.id ORDER BY MIN(m.created_at)`,
    )
    .all<any>();
  const CAT: Record<string, string> = { preisanfrage: 'Preisfrage ohne bestätigten Preis – Rückfrage an dich', neue_anfrage: 'Antwortentwurf auf neue Anfrage prüfen', termin: 'Terminvorschlag prüfen', unterlagen: 'Unterlagen eingegangen – Antwort prüfen', standardfrage: 'Standardantwort prüfen' };
  for (const m of esc.results)
    cards.push({ kind: 'freigabe', projectId: m.project_id, projectName: pname.get(m.project_id), clientName: cname.get(m.project_id), title: CAT[m.category] ?? 'Agent braucht deine Entscheidung', question: `„${String(m.inbound ?? '').slice(0, 180)}“`, action: { label: 'Vorgang öffnen', href: `/agenten/vorgang/${m.thread_id}` }, priority: m.category === 'preisanfrage' ? 13 : 14 });

  // 5. Projektschritte (Fragen, Freigaben, Aufgaben)
  for (const p of projects.filter((x) => !['archiviert', 'beendet'].includes(x.phase) && x.client_status !== 'archiviert')) {
    const evals = await advanceProject(ctx, p.id);
    for (const e of evals) {
      if (!e.card) continue;
      const c = { ...e.card, projectName: p.name, clientName: p.client_name };
      if (e.state === 'wartet_kunde' || c.kind === 'wartet') waiting.push(c);
      else cards.push(c);
    }
  }

  // 6. Wiedervorlagen
  for (const r of await dueFollowUps(ctx))
    cards.push({ kind: 'wiedervorlage', projectId: r.project_id, projectName: r.project_name, clientName: r.client_name, title: `Wiedervorlage: Antwort von ${r.contact_name ?? r.client_name} fehlt`, question: `Seit ${dateDe(r.created_at)} angefragt. Nachfassen, Antwort eintragen oder verschieben?`, action: { label: 'Öffnen', href: `/p/${r.project_id}/kundenanfrage/${r.id}` }, priority: 33 });

  // 7. Fällige Rechnungen
  const due = await dueInvoices(ctx);
  for (const i of due)
    cards.push({ kind: 'rechnung', projectId: i.project_id, projectName: i.project_name, title: `Rechnung ${i.number} fällig`, question: `${euro(i.gross_cents)} fällig seit ${dateDe(i.due_date)}. Zahlung eingegangen oder Erinnerung senden?`, action: { label: 'Rechnung öffnen', href: `/rechnungen/${i.id}` }, priority: 32 });

  // 8. Rückmeldungen nach Übergaben einholen
  const stale = await ctx.db.prepare(`SELECT * FROM leads WHERE status='uebergabe_bestaetigt' AND updated_at < ?`).bind(addDays(ctx.now, -3).toISOString()).all<any>();
  for (const l of stale.results)
    cards.push({ kind: 'aufgabe', projectId: l.project_id, projectName: pname.get(l.project_id), clientName: cname.get(l.project_id), title: 'Rückmeldung zur Übergabe fehlt', question: `Wie ist das Gespräch${l.name ? ' mit ' + l.name : ''} gelaufen? Status und Honorar kannst du direkt erfassen.`, action: { label: 'Ergebnis erfassen', href: `/posteingang/${l.id}#ergebnis` }, priority: 55 });

  cards.sort((a, b) => a.priority - b.priority);

  // Neu seit letztem Besuch / von der App erledigt
  const lastVisit = (await getSetting(ctx, 'last_visit')) ?? addDays(ctx.now, -1).toISOString();
  const news = (await ctx.db.prepare(`SELECT * FROM audit_log WHERE at > ? AND actor IN ('kunde','app','system') AND action IN ('anfrage_eingegangen','datei_hochgeladen','kundenanfrage_erledigt','agent_eskalation','kampagne_beendet') ORDER BY at DESC LIMIT 15`).bind(lastVisit).all<any>()).results.map((r) => ({
    at: r.at,
    text: `${ACTION_TEXT[r.action] ?? r.action}${r.project_id ? ' · ' + (pname.get(r.project_id) ?? '') : ''}`,
  }));
  const rawDone = (await ctx.db.prepare(`SELECT * FROM audit_log WHERE at > ? AND (actor LIKE 'app%' OR actor LIKE 'agent:%') ORDER BY at DESC LIMIT 60`).bind(addDays(ctx.now, -1).toISOString()).all<any>()).results;
  // Gleichartige Einträge je Projekt zusammenfassen ("3× Vorschlag erfasst")
  const grouped = new Map<string, { at: string; text: string; project?: string; n: number }>();
  for (const r of rawDone) {
    const k = `${r.action}|${r.project_id ?? ''}`;
    const g = grouped.get(k);
    if (g) g.n++;
    else grouped.set(k, { at: r.at, text: ACTION_TEXT[r.action] ?? r.action.replace(/_/g, ' '), project: r.project_id ? pname.get(r.project_id) : undefined, n: 1 });
  }
  const doneByApp = [...grouped.values()].slice(0, 12).map((g) => ({ at: g.at, text: g.n > 1 ? `${g.n}× ${g.text}` : g.text, project: g.project }));
  await setSetting(ctx, 'last_visit', nowIso(ctx));

  return {
    top: cards[0] ?? null,
    cards: cards.slice(1),
    waiting,
    news,
    doneByApp,
    counts: {
      leadsNew: newLeads.length,
      approvals: cards.filter((c) => c.kind === 'freigabe').length,
      questions: cards.filter((c) => c.kind === 'frage').length,
      invoicesDue: due.length,
    },
  };
}
