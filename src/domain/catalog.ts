/**
 * Leistungskatalog, Wissensfragen (Fakten) und Unterlagen-Vorlagen.
 *
 * Preise im Katalog sind bewusst 0 (= "nicht hinterlegt"): Der Inhaber trägt seine Preise selbst ein.
 * Die App erfindet keine Preise. Solange ein Preis fehlt, fragt der Assistent danach.
 */

export interface ServiceDef {
  code: string;
  name: string;
  category: 'web' | 'content' | 'ads' | 'tracking' | 'leads' | 'agent';
  description: string;
  unit?: string;
  /** Unterlagen, die bei Buchung angefordert werden */
  docs: { key: string; label: string; kind: string; minCount?: number; required?: boolean }[];
}

export const SERVICES: ServiceDef[] = [
  {
    code: 'website_premium', name: 'Premium-Website', category: 'web',
    description: 'Konzeption, Gestaltung und Umsetzung einer mehrseitigen Website mit Vorschau vor Livegang.',
    docs: [
      { key: 'logo', label: 'Logo (Vektor oder PNG)', kind: 'logo' },
      { key: 'fotos_website', label: 'Originalfotos für die Website', kind: 'foto', minCount: 3 },
      { key: 'leistungstexte', label: 'Leistungsbeschreibungen', kind: 'leistungsbeschreibung' },
      { key: 'impressum_angaben', label: 'Angaben für Impressum (Rechtsform, USt-IdNr.)', kind: 'unterlage' },
    ],
  },
  {
    code: 'landingpage', name: 'Landingpage', category: 'web',
    description: 'Zielseite für eine Kampagne mit Leistungsbeschreibung, Vertrauenselementen und Anfrageformular.',
    docs: [{ key: 'logo', label: 'Logo (Vektor oder PNG)', kind: 'logo' }],
  },
  {
    code: 'social_media', name: 'Social-Media-Betreuung', category: 'content',
    description: 'Redaktionskalender, Beitragstexte, Medien und Veröffentlichung nach Freigabe.', unit: 'Beiträge',
    docs: [{ key: 'social_zugang', label: 'Zugang/Rolle für Facebook- und Instagram-Seite', kind: 'unterlage' }],
  },
  {
    code: 'content', name: 'Content-Erstellung', category: 'content',
    description: 'Texte, Bildbearbeitung und Grafiken auf Basis bestätigter Aussagen.', unit: 'Stück', docs: [],
  },
  {
    code: 'werbekampagne', name: 'Werbekampagnen (Meta/Google)', category: 'ads',
    description: 'Planung, Anzeigenerstellung, Test und Optimierung innerhalb des freigegebenen Budgets.',
    docs: [
      { key: 'ads_bilder', label: 'Originalfotos mit Werbefreigabe (mind. 2)', kind: 'foto', minCount: 2 },
      { key: 'logo', label: 'Logo (Vektor oder PNG)', kind: 'logo' },
      { key: 'werbekonto_zugang', label: 'Partnerzugriff auf das Werbekonto', kind: 'unterlage' },
    ],
  },
  {
    code: 'tracking', name: 'Tracking & Messung', category: 'tracking',
    description: 'Einrichtung und Prüfung von Formular- und Anfrage-Messung (Conversions API/Leads).', docs: [],
  },
  {
    code: 'lead_betreuung', name: 'Lead-Betreuung', category: 'leads',
    description: 'Prüfung jeder Anfrage durch die Agentur und persönliche Weiterleitung an den Kunden.', unit: 'Anfragen', docs: [],
  },
  {
    code: 'agent_email', name: 'KI-Agent E-Mail-Support', category: 'agent', unit: 'Nachrichten',
    description: 'Sortiert Anfragen, erstellt Antworten im Kundenton, versendet nur freigegebene Standardantworten.',
    docs: [{ key: 'faq_quellen', label: 'Bestätigte Antworten auf Standardfragen', kind: 'leistungsbeschreibung' }],
  },
  {
    code: 'agent_telefon', name: 'KI-Agent Telefonassistenz', category: 'agent', unit: 'Minuten',
    description: 'Nimmt Anrufe an, klärt das Anliegen und erstellt eine Rückrufnotiz für die Agentur.', docs: [],
  },
  {
    code: 'agent_chat', name: 'KI-Agent Website-Empfang', category: 'agent', unit: 'Gespräche',
    description: 'Beantwortet bestätigte Fragen auf der Website und übergibt Interessenten mit Kontext.', docs: [],
  },
  {
    code: 'agent_termin', name: 'KI-Agent Terminassistenz', category: 'agent', unit: 'Termine',
    description: 'Bietet freie Zeiten aus einem autorisierten Kalender an, bucht, verschiebt und erinnert.', docs: [],
  },
  {
    code: 'agent_unterlagen', name: 'KI-Agent Unterlagenassistenz', category: 'agent', unit: 'Vorgänge',
    description: 'Fordert Unterlagen für bestätigte Aufträge per geschütztem Upload-Link an und ordnet sie zu.', docs: [],
  },
];

export const serviceByCode = (c: string) => SERVICES.find((s) => s.code === c);

export type FactType = 'text' | 'textarea' | 'choice' | 'multi' | 'money' | 'date' | 'daterange' | 'number' | 'url' | 'phone';

export interface FactDef {
  key: string;
  label: string;
  /** Konkrete Frage an den Inhaber */
  question: (p: { clientName: string; contactName: string }) => string;
  /** Wofür die App die Angabe braucht (ein Satz) */
  why: string;
  type: FactType;
  options?: string[];
  allowOther?: boolean;
  optional?: boolean;
  /** Formulierung für die Kundennachricht; fehlt sie, kann die Angabe nicht beim Kunden angefragt werden */
  clientAsk?: string;
  /** Vorschläge kommen projektbezogen aus facts (status='vorschlag'), nie als bestätigte Werte */
  /** Gilt die Angabe erst bei bestimmten Werten als erfüllt? (z. B. Messung getestet) */
  satisfiedBy?: (value: unknown) => boolean;
  /** Agenturweite Angabe (in settings), nicht projektbezogen */
  agency?: boolean;
}

export const FACTS: FactDef[] = [
  {
    key: 'kampagne.gutachtenart', label: 'Beworbene Leistung',
    question: (p) => `Welche Art von Gutachten soll ${p.contactName} mit der ersten Anzeige gewinnen?`,
    why: 'Daraus entstehen Anzeigentext, Formularfragen und die Bewertung, welche Anfragen „qualifiziert“ sind.',
    type: 'choice', allowOther: true,
    clientAsk: 'Welche Leistung möchtest du mit der ersten Anzeige vorrangig gewinnen?',
  },
  {
    key: 'kampagne.zielgruppe', label: 'Zielgruppe',
    question: (p) => `Wer soll bei ${p.clientName} anfragen?`,
    why: 'Bestimmt Ansprache im Text und die Ausrichtung der Anzeige.',
    type: 'multi', allowOther: true,
    clientAsk: 'Welche Kunden möchtest du über die Anzeige vor allem erreichen?',
  },
  {
    key: 'region', label: 'Einsatzgebiet der Anzeige',
    question: () => 'In welchem Gebiet soll die Anzeige ausgespielt werden?',
    why: 'Für die Ausrichtung und den Anzeigentext.',
    type: 'choice', allowOther: true,
    clientAsk: 'In welchem Umkreis möchtest du Aufträge annehmen?',
  },
  {
    key: 'angebot.aussagen', label: 'Freigegebene Aussagen über den Kunden',
    question: (p) => `Welche dieser Aussagen über ${p.contactName} sind bestätigt und dürfen in die Anzeige?`,
    why: 'Die Anzeige verwendet ausschließlich bestätigte Aussagen. Ohne Auswahl enthält sie keine Aussagen über Erfahrung, Zahlen oder Fristen.',
    type: 'multi', optional: true, allowOther: true,
    clientAsk: 'Welche dieser Aussagen dürfen wir in der Werbung verwenden (bitte bestätigen oder korrigieren)?',
  },
  {
    key: 'kampagne.cta', label: 'Handlungsaufforderung',
    question: () => 'Was soll Interessenten nach dem Klick tun?',
    why: 'Legt Button-Text der Anzeige und Formularart fest.',
    type: 'choice', options: ['Rückruf anfordern', 'Angebot anfordern', 'Jetzt anfragen'],
  },
  {
    key: 'kampagne.zielseite', label: 'Zielseite',
    question: () => 'Auf welche Seite sollen die Anzeigen führen?',
    why: 'Anzeige, Formular und Messung müssen auf dieselbe Seite zeigen.',
    type: 'choice', allowOther: true,
    options: ['Neue Landingpage aus der App'],
  },
  {
    key: 'uebergabe.kontakt', label: 'Kontakt für Weiterleitungen',
    question: (p) => `An welche Nummer oder Adresse leite ich freigegebene Anfragen an ${p.contactName} weiter?`,
    why: 'Für die Rückrufbitte nach deiner Prüfung. Format z. B. „WhatsApp: 0162 …“, „SMS: …“ oder „E-Mail: …“.',
    type: 'text', allowOther: true,
    clientAsk: 'Über welchen Weg (WhatsApp, SMS oder E-Mail) möchtest du freigegebene Anfragen von mir bekommen?',
  },
  {
    key: 'kampagne.budget', label: 'Bestätigtes Gesamtbudget',
    question: () => 'Welches Gesamtbudget ist für den Test bestätigt (über alle Kanäle)?',
    why: 'Harte Obergrenze für alle Kampagnen des Projekts. 1.000 € war nur ein Planungsbeispiel.',
    type: 'money', clientAsk: 'Welches Werbebudget gibst du für den ersten Testzeitraum frei?',
  },
  {
    key: 'kampagne.werbekonto', label: 'Werbekonto (Meta)',
    question: (p) => `Über welches Meta-Werbekonto läuft die Kampagne von ${p.clientName}?`,
    why: 'Kosten laufen direkt über dieses Konto; Ausgabenlimit und Zahlen werden dort gesetzt und gelesen.',
    type: 'text', clientAsk: 'Bitte teile mir die ID deines Meta-Werbekontos mit (oder gib mir Partnerzugriff).',
  },
  {
    key: 'kampagne.zeitraum', label: 'Testzeitraum',
    question: () => 'Von wann bis wann soll der Test laufen?',
    why: 'Keine automatische Verlängerung: Am Enddatum stoppt die Kampagne.',
    type: 'daterange',
  },
  {
    key: 'kampagne.angebot', label: 'Beworbenes Angebot',
    question: () => 'Welches konkrete Angebot steht in der Anzeige (z. B. „unverbindliche Ersteinschätzung am Telefon“)?',
    why: 'Wird im Text verwendet; ohne Bestätigung keine Leistungsversprechen.',
    type: 'text', clientAsk: 'Was genau bietest du Interessenten an, die über die Anzeige kommen (z. B. kostenloses Erstgespräch)?',
  },
  {
    key: 'tracking.status', label: 'Messung der Anfragen',
    question: () => 'Ist die Messung der Formularanfragen auf der Zielseite eingerichtet und getestet?',
    why: 'Ohne Messung kann die App Motive nicht fair vergleichen und bleibt bei „Weiter beobachten“.',
    type: 'choice', options: ['Getestet: Testanfrage kam an', 'Noch nicht eingerichtet'],
    satisfiedBy: (v) => v === 'Getestet: Testanfrage kam an',
  },
  {
    key: 'konditionen.honorar_monat', label: 'Monatliches Betreuungshonorar (netto)',
    question: (p) => `Welches monatliche Honorar ist mit ${p.contactName} vereinbart?`,
    why: 'Für den Rechnungsentwurf. Das Mediabudget zahlt der Kunde direkt an die Plattform und erscheint separat.',
    type: 'money',
  },
  {
    key: 'konditionen.zahlungsziel', label: 'Zahlungsziel',
    question: () => 'Welches Zahlungsziel gilt für Rechnungen?',
    why: 'Für Fälligkeit und Zahlungserinnerung.',
    type: 'choice', options: ['7 Tage', '14 Tage', '30 Tage'],
  },
  {
    key: 'agentur.steuerstatus', label: 'Dein Steuerstatus', agency: true,
    question: () => 'Wie ist dein tatsächlicher Steuerstatus für Rechnungen?',
    why: 'Bestimmt Umsatzsteuer und Pflichttext auf jeder Rechnung. Bitte mit Steuerberatung abgleichen.',
    type: 'choice',
    options: ['Regelbesteuerung (19 % USt)', 'Kleinunternehmer nach § 19 UStG (ohne USt)'],
  },
];

export const factDef = (key: string) => FACTS.find((f) => f.key === key);

/** Asset-Anforderungen, die der Assistent prüft */
export const ASSET_NEEDS: Record<string, { label: string; kind: string; min: number; usage?: 'meta_ads' | 'website' | 'social'; question: (p: { contactName: string }) => string; why: string }> = {
  'ads.bilder': {
    label: 'Freigegebene Motive für den Bildtest',
    kind: 'foto',
    min: 2,
    usage: 'meta_ads',
    question: (p) => `Für den Bildtest fehlen zwei freigegebene Motive. Jetzt hochladen oder bei ${p.contactName} anfragen?`,
    why: 'Der Test vergleicht zwei Originalfotos bei sonst gleichen Bedingungen. Nur Bilder mit Werbefreigabe werden verwendet.',
  },
};
