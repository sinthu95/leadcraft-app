/**
 * Demodaten und Demo-Steuerung. Zwei getrennte Projekte:
 *  1. ImmoCheck NRW (Daniel Pohl) – Bestandskunde, Bildtest auf Meta.
 *  2. Musterdach GmbH – frei erfundener Interessent (Dachdecker) für den Vertriebsablauf.
 * Alle Demo-Bilder sind gezeichnete Platzhalter und als solche beschriftet.
 */
import type { Ctx } from '../lib/core';
import { audit, getSetting, setSetting } from '../lib/core';
import { setFact } from './facts';
import { addNote } from './briefing';
import { bookService, createClient, createProject, seedServices, storeAsset } from './projects';
import { createAgent, currentConfig, publishAndActivate, runTests, saveConfig, setCostLimit, addSlots } from './agents';

export async function advanceDemoClock(ctx: Ctx, hours: number) {
  const cur = Number((await getSetting(ctx, 'demo_offset_hours')) ?? '0');
  await setSetting(ctx, 'demo_offset_hours', String(cur + hours));
  ctx.now = new Date(ctx.now.getTime() + hours * 3600_000);
}

export async function isSeeded(ctx: Ctx) {
  return !!(await getSetting(ctx, 'seeded'));
}

const TABLES = [
  'usage_records', 'agent_messages', 'agent_threads', 'agent_config_versions', 'agents', 'reminders', 'bookings', 'calendar_slots',
  'closeout', 'content_posts', 'job_runs', 'audit_log', 'inbox_items', 'outbox', 'handoffs', 'lead_events', 'leads', 'optimization_log',
  'ad_stats', 'creatives', 'campaigns', 'ad_accounts', 'time_entries', 'expenses', 'payments', 'invoices', 'offers', 'upload_links',
  'doc_requests', 'assets', 'notes', 'client_requests', 'steps', 'facts', 'project_services', 'contacts', 'projects', 'clients',
];

/** Setzt alle Fachdaten zurück (Passwort und Sitzungen bleiben). Nur im Demomodus. */
export async function resetDemo(ctx: Ctx) {
  if (!ctx.demo) throw new Error('Nur im Demomodus.');
  for (const t of TABLES) await ctx.db.prepare(`DELETE FROM ${t}`).run();
  await ctx.db.prepare(`DELETE FROM settings WHERE key NOT IN ('operator_password_hash')`).run();
  const listed = await ctx.files.list({ prefix: 'projekte/' });
  for (const o of listed.objects) await ctx.files.delete(o.key);
  ctx.now = new Date();
  await seedDemo(ctx);
}

export function demoSvg(kind: 'mfh' | 'efh' | 'innen' | 'treppe' | 'plan' | 'detail', w: number, h: number): string {
  const sky = '#DCE6EC';
  const label = `<rect x="0" y="${h - 64}" width="${w}" height="64" fill="rgba(0,0,0,.55)"/><text x="24" y="${h - 26}" font-family="Arial" font-size="26" fill="#fff">DEMO-MOTIV · gezeichneter Platzhalter, kein echtes Foto</text>`;
  let body = '';
  if (kind === 'mfh') {
    body = `<rect width="${w}" height="${h}" fill="${sky}"/><rect x="${w * 0.14}" y="${h * 0.22}" width="${w * 0.72}" height="${h * 0.62}" fill="#C9B79C"/><polygon points="${w * 0.1},${h * 0.23} ${w * 0.5},${h * 0.1} ${w * 0.9},${h * 0.23}" fill="#7A4E3A"/>` +
      Array.from({ length: 4 }, (_, r) => Array.from({ length: 4 }, (_, c) => `<rect x="${w * 0.2 + c * w * 0.16}" y="${h * 0.28 + r * h * 0.13}" width="${w * 0.09}" height="${h * 0.08}" fill="#F4F1EA" stroke="#5B5145" stroke-width="4"/>`).join('')).join('') +
      `<rect x="${w * 0.45}" y="${h * 0.72}" width="${w * 0.1}" height="${h * 0.12}" fill="#4A3B2F"/><rect y="${h * 0.84}" width="${w}" height="${h * 0.16}" fill="#8FA27C"/>`;
  } else if (kind === 'efh') {
    body = `<rect width="${w}" height="${h}" fill="${sky}"/><rect y="${h * 0.7}" width="${w}" height="${h * 0.3}" fill="#9DB28A"/><rect x="${w * 0.25}" y="${h * 0.4}" width="${w * 0.5}" height="${h * 0.32}" fill="#EFE6D6"/><polygon points="${w * 0.2},${h * 0.42} ${w * 0.5},${h * 0.18} ${w * 0.8},${h * 0.42}" fill="#8C3B2E"/><rect x="${w * 0.32}" y="${h * 0.48}" width="${w * 0.1}" height="${h * 0.09}" fill="#fff" stroke="#555" stroke-width="4"/><rect x="${w * 0.58}" y="${h * 0.48}" width="${w * 0.1}" height="${h * 0.09}" fill="#fff" stroke="#555" stroke-width="4"/><rect x="${w * 0.46}" y="${h * 0.58}" width="${w * 0.08}" height="${h * 0.14}" fill="#5B4636"/>`;
  } else if (kind === 'innen') {
    body = `<rect width="${w}" height="${h}" fill="#EDE6DA"/><rect y="${h * 0.66}" width="${w}" height="${h * 0.34}" fill="#B89B74"/><rect x="${w * 0.58}" y="${h * 0.14}" width="${w * 0.3}" height="${h * 0.38}" fill="#DDEBF2" stroke="#fff" stroke-width="14"/><rect x="${w * 0.1}" y="${h * 0.52}" width="${w * 0.42}" height="${h * 0.16}" rx="20" fill="#6E7F73"/><rect x="${w * 0.62}" y="${h * 0.6}" width="${w * 0.22}" height="${h * 0.06}" fill="#3E3A35"/>`;
  } else if (kind === 'treppe') {
    body = `<rect width="${w}" height="${h}" fill="#E9E4DC"/>` + Array.from({ length: 9 }, (_, i) => `<rect x="${w * 0.1 + i * w * 0.08}" y="${h * 0.85 - i * h * 0.08}" width="${w * 0.9}" height="${h * 0.08}" fill="${i % 2 ? '#CFC5B5' : '#D9D0C1'}"/>`).join('') + `<line x1="${w * 0.12}" y1="${h * 0.75}" x2="${w * 0.8}" y2="${h * 0.12}" stroke="#3C3C3C" stroke-width="10"/>`;
  } else if (kind === 'plan') {
    body = `<rect width="${w}" height="${h}" fill="#FCFBF7"/><g stroke="#2C4C7A" stroke-width="6" fill="none"><rect x="${w * 0.12}" y="${h * 0.14}" width="${w * 0.76}" height="${h * 0.62}"/><line x1="${w * 0.5}" y1="${h * 0.14}" x2="${w * 0.5}" y2="${h * 0.5}"/><line x1="${w * 0.12}" y1="${h * 0.5}" x2="${w * 0.88}" y2="${h * 0.5}"/></g><text x="${w * 0.2}" y="${h * 0.34}" font-family="Arial" font-size="34" fill="#2C4C7A">Wohnen 28,4 m²</text><text x="${w * 0.56}" y="${h * 0.34}" font-family="Arial" font-size="34" fill="#2C4C7A">Küche 11,2 m²</text>`;
  } else {
    body = `<rect width="${w}" height="${h}" fill="#D8CDB8"/>` + Array.from({ length: 12 }, (_, r) => Array.from({ length: 6 }, (_, c) => `<rect x="${c * (w / 6) + (r % 2) * (w / 12)}" y="${r * (h / 12)}" width="${w / 6 - 8}" height="${h / 12 - 8}" fill="#B5543C"/>`).join('')).join('');
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}${label}</svg>`;
}

export const DEMO_PHOTOS: { file: string; kind: Parameters<typeof demoSvg>[0]; w: number; h: number; motiv: string; title: string }[] = [
  { file: 'mehrfamilienhaus-fassade.svg', kind: 'mfh', w: 1080, h: 1350, motiv: 'aussen', title: 'Mehrfamilienhaus, Straßenansicht' },
  { file: 'einfamilienhaus.svg', kind: 'efh', w: 1600, h: 1200, motiv: 'aussen', title: 'Einfamilienhaus mit Garten' },
  { file: 'wohnzimmer.svg', kind: 'innen', w: 1350, h: 1080, motiv: 'innen', title: 'Wohnzimmer, Tageslicht' },
  { file: 'treppenhaus.svg', kind: 'treppe', w: 1080, h: 1920, motiv: 'detail', title: 'Treppenhaus' },
  { file: 'grundriss.svg', kind: 'plan', w: 1200, h: 1200, motiv: 'plan', title: 'Grundrissskizze' },
  { file: 'dachziegel.svg', kind: 'detail', w: 800, h: 800, motiv: 'detail', title: 'Dachziegel Detail' },
];

/** Lädt die sechs Demo-Bilder als Inhaber hoch (mit Meta-Werbefreigabe). */
export async function uploadDemoPhotos(ctx: Ctx, pid: string, opts: { uploadedBy?: 'inhaber' | 'kunde' } = {}) {
  for (const ph of DEMO_PHOTOS) {
    const svg = demoSvg(ph.kind, ph.w, ph.h);
    await storeAsset(ctx, pid, { name: ph.file, type: 'image/svg+xml', data: new TextEncoder().encode(svg).buffer as ArrayBuffer }, { kind: 'foto', title: ph.title, uploadedBy: opts.uploadedBy ?? 'inhaber', usage: { meta_ads: true, website: true, social: true }, status: 'freigegeben', meta: { motiv: ph.motiv, demo: true } });
  }
}

export async function seedDemo(ctx: Ctx) {
  if (await isSeeded(ctx)) return;
  await seedServices(ctx);
  await setSetting(ctx, 'agentur.name', 'S&S Leadcraft');

  // ---- Projekt 1: Daniel Pohl, ImmoCheck NRW (Bestandskunde) ----
  const daniel = await createClient(ctx, {
    name: 'ImmoCheck NRW',
    contact_name: 'Daniel Pohl',
    kind: 'kunde',
    phone: '0162 8889777',
    email: 'info@immocheck-nrw.de',
    website: 'https://immocheck-nrw.de',
    branding: { primary: '#2F4A3A', accent: '#8A6D3B', font: 'Source Serif 4', preview: 'https://immocheck-nrw-vorschau.pages.dev' },
    notes: 'Bestandskunde. Angaben aus der bestehenden Website (immocheck-nrw.de) sind nur Vorschläge, bis Daniel sie bestätigt.',
  });
  const p1 = await createProject(ctx, { clientId: daniel, name: 'ImmoCheck NRW · Anfragen über Meta', phase: 'aktiv', goal: 'Qualifizierte Anfragen für die Gutachtenarten, die Daniel anbieten und gewinnen möchte.', services: ['werbekampagne', 'tracking', 'lead_betreuung', 'landingpage'] });
  await ctx.db.prepare(`INSERT INTO contacts (id, project_id, name, role, email, phone, is_primary) VALUES (?,?,?,?,?,?,1)`).bind(crypto.randomUUID(), p1, 'Daniel Pohl', 'Inhaber', 'info@immocheck-nrw.de', '0162 8889777').run();
  // Nur Vorschläge – stammen von der bestehenden Website (Stand 25.08.2026), nicht bestätigt
  await setFact(ctx, p1, 'kampagne.gutachtenart', { options: ['Marktwertermittlung', 'Wohnflächenberechnung', 'Grundrisszeichnung', 'Objektbesichtigung nach § 24 BelWertV', 'Schnittzeichnungen & Ansichten'], note: 'Leistungen laut bestehender Website.' }, 'vorschlag', 'website', 'app');
  await setFact(ctx, p1, 'region', { options: ['Bochum + 25 km', 'Sprockhövel + 30 km', 'Ruhrgebiet', 'Ganz NRW'], note: 'Du hast Bochum genannt; die Website nennt Oststraße 39, 45549 Sprockhövel als Sitz. Bitte klären.' }, 'vorschlag', 'website', 'app');
  await setFact(ctx, p1, 'angebot.aussagen', { options: ['Seit 2008 tätig', 'Über 30.000 Objektbesichtigungen', 'Grundrisszeichnung in 48 Stunden', 'Tätig für Banken, Sparkassen und Kreditinstitute'], note: 'Von der bestehenden Website, laut Website-Projekt vor Livegang von Daniel zu bestätigen.' }, 'vorschlag', 'website', 'app');
  await setFact(ctx, p1, 'kampagne.zielgruppe', { options: ['Private Eigentümer', 'Erbengemeinschaften', 'Kaufinteressenten', 'Makler & Hausverwaltungen'] }, 'vorschlag', 'website', 'app');
  await setFact(ctx, p1, 'kampagne.zielseite', { options: ['https://immocheck-nrw-vorschau.pages.dev/marktwertermittlung', 'https://immocheck-nrw-vorschau.pages.dev/wohnflaechenberechnung'], note: 'Vorschau-Seiten des neuen Website-Entwurfs.' }, 'vorschlag', 'website', 'app');
  await setFact(ctx, p1, 'uebergabe.kontakt', { options: ['WhatsApp: 0162 8889777', 'SMS: 0162 8889777', 'E-Mail: info@immocheck-nrw.de'], note: 'Nummern von der Website – bitte mit Daniel klären, welcher Weg gilt.' }, 'vorschlag', 'website', 'app');
  await setFact(ctx, p1, 'kampagne.budget', { options: ['1.000 €'], note: '1.000 € für den ersten Monat sind ein Planungsbeispiel, keine Freigabe.' }, 'vorschlag', 'inhaber', 'app');

  // KI-Agenten im Testbetrieb (nicht berechnet), damit die Demo-Szenarien laufen. Werte sind als Demo markiert.
  await seedDemoAgents(ctx, p1);

  // ---- Projekt 2: Musterdach GmbH (frei erfundener Interessent) ----
  const muster = await createClient(ctx, { name: 'Musterdach GmbH (Demo)', contact_name: 'Petra Muster', kind: 'interessent', email: 'petra@musterdach.example', phone: '0201 000000', notes: 'Frei erfundener Demo-Interessent.' });
  const p2 = await createProject(ctx, { clientId: muster, name: 'Musterdach · Neukundengewinnung', phase: 'vertrieb' });
  await addNote(
    ctx,
    p2,
    'Erstgespräch am Telefon mit Petra Muster. Dachdeckerbetrieb, 12 Mitarbeiter, arbeitet im Raum Essen. Möchte mehr Anfragen für Dachsanierungen statt kleiner Reparaturen. Die alte Website ist veraltet, ein Relaunch wäre gewünscht. Interesse an Anzeigen auf Facebook und Instagram, Budget etwa 800 € im Monat. Anrufe gehen oft verloren, weil alle auf der Baustelle sind – Telefonassistenz klingt spannend.',
  );

  await setSetting(ctx, 'seeded', new Date().toISOString());
  await audit(ctx, null, 'system', 'demo_daten_angelegt');
}

async function seedDemoAgents(ctx: Ctx, pid: string) {
  for (const type of ['email', 'telefon', 'termin'] as const) {
    await bookService(ctx, pid, `agent_${type}`, 'test');
    const aid = await createAgent(ctx, pid, type);
    const cfg = (await currentConfig(ctx, aid))!.config;
    cfg.hours = 'Mo–Fr 9–17 Uhr (Demo-Wert, mit Daniel klären)';
    cfg.faq = [
      {
        id: 'unterlagen',
        q: 'welche unterlagen, unterlagen mitbringen, dokumente',
        a: 'Hilfreich sind Grundbuchauszug, Flurkarte, Baupläne, Wohnflächenberechnung und Energieausweis. Fehlt etwas, klären wir das gemeinsam. (Demo-Text)',
        approved: true,
      },
    ];
    cfg.autoSend = type === 'email';
    await saveConfig(ctx, pid, aid, cfg, 'Demo-Einrichtung');
    await runTests(ctx, pid, aid);
    await setCostLimit(ctx, pid, aid, 5000);
    await publishAndActivate(ctx, pid, aid, 'test');
  }
  // Freie Termine ab übermorgen, 10 Uhr
  const d = new Date(ctx.now.getTime() + 2 * 86400_000);
  d.setUTCHours(9, 0, 0, 0);
  await addSlots(ctx, pid, d.toISOString(), 10, 60);
}
