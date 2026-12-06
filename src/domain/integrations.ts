/** Ehrlicher Integrationsstatus: simuliert, implementiert, getestet, live. */
import type { Ctx } from '../lib/core';

export interface IntegrationInfo {
  key: string;
  name: string;
  purpose: string;
  demo: string;
  implemented: string;
  tested: string;
  missing: (ctx: Ctx) => string[];
  firstTest: string;
  cost: string;
}

export const INTEGRATIONS: IntegrationInfo[] = [
  {
    key: 'meta',
    name: 'Meta Marketing API (Facebook/Instagram)',
    purpose: 'Kampagne anlegen (pausiert), Kampagnen-Ausgabenlimit (spend_cap) setzen und zurücklesen, Ad-Set-Budgets verschieben, pausieren.',
    demo: 'Vollständig simuliert inkl. Auslieferung, Kosten und Anfragen.',
    implemented: 'Aufrufe für Anlage, Limit setzen + Rücklesen, Ad-Set-Budget, Pausieren (Graph API v27.0). Anzeigen-/Ad-Set-Erstellung mit Bild-Upload und Lead-Formular fehlt noch; Zahlen-Sync (Insights) fehlt noch.',
    tested: 'Nur Unit-Tests der Entscheidungs- und Budgetlogik; kein Aufruf gegen Meta.',
    missing: (ctx) => (ctx.env.META_ACCESS_TOKEN ? [] : ['META_ACCESS_TOKEN (System-User-Token mit ads_management, ads_read, leads_retrieval)', 'Werbekonto-ID mit Partnerzugriff', 'META_APP_SECRET für Lead-Webhook']),
    firstTest: 'Im Werbeanzeigenmanager eine Testkampagne pausiert anlegen lassen, spend_cap = 100 € prüfen, nichts aktivieren.',
    cost: 'API kostenlos; Mediabudget zahlt der Kunde direkt an Meta.',
  },
  {
    key: 'google',
    name: 'Google Ads API (Search)',
    purpose: 'Separat aktivierbarer Kanal.',
    demo: 'Nur als Kanal mit Budget im Wächter; keine Simulation von Auslieferung.',
    implemented: 'Budgetwächter berücksichtigt Google; ohne bestätigtes Kampagnen-Gesamtbudget bleibt die Automatik gesperrt. API-Aufrufe noch nicht implementiert.',
    tested: 'Budgetsperre per Test geprüft.',
    missing: () => ['Google-Ads-Entwicklertoken (Basiszugang), OAuth-Client, Kunden-ID', 'Prüfung, ob „Campaign total budget“ für Search per API setzbar ist'],
    firstTest: 'Mit Testkonto (Test-Entwicklertoken) Kampagne mit Gesamtbudget anlegen und Budget zurücklesen.',
    cost: 'API kostenlos; Mediabudget direkt an Google.',
  },
  {
    key: 'lexware',
    name: 'Lexware Office (ehem. lexoffice) Public API',
    purpose: 'Rechnungen ausstellen (finalisieren), PDF, Zahlungsstatus; XRechnung für Behördenkunden.',
    demo: 'Ausstellen wird simuliert (Nummer DEMO-…), keine echte Rechnung.',
    implemented: 'POST /v1/invoices?finalize=true mit Positionen, Steuerart (net/vatfree), Leistungszeitraum; Ratenlimit 2/s beachtet; Status „unklar“ bei Abbruch.',
    tested: 'Nicht gegen Lexware getestet.',
    missing: (ctx) => (ctx.env.LEXOFFICE_API_KEY ? [] : ['LEXOFFICE_API_KEY (Tarif XL nötig)', 'Kontakte in Lexware (contactId) je Kunde']),
    firstTest: 'Einen Entwurf ohne finalize an Lexware senden und dort prüfen, dann verwerfen.',
    cost: 'Public API ab Lexware Office XL ohne Aufpreis.',
  },
  {
    key: 'telegram',
    name: 'Telegram-Benachrichtigung',
    purpose: 'Hinweis „Neue Anfrage – Projekt“ mit Link, ohne Kontaktdaten.',
    demo: 'Simuliert.',
    implemented: 'sendMessage über Bot-API.',
    tested: 'Nicht live getestet.',
    missing: (ctx) => (ctx.env.TELEGRAM_BOT_TOKEN && ctx.env.TELEGRAM_CHAT_ID ? [] : ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']),
    firstTest: 'Bot bei @BotFather anlegen, Chat starten, Testanfrage im Formular absenden.',
    cost: 'Kostenlos.',
  },
  {
    key: 'resend',
    name: 'E-Mail-Versand (Resend)',
    purpose: 'Benachrichtigungen an dich; später freigegebene Agentenantworten.',
    demo: 'Simuliert.',
    implemented: 'Versand mit Idempotency-Key.',
    tested: 'Nicht live getestet.',
    missing: (ctx) => (ctx.env.RESEND_API_KEY ? [] : ['RESEND_API_KEY', 'verifizierte Absenderdomain (NOTIFY_FROM_EMAIL)', 'NOTIFY_EMAIL']),
    firstTest: 'Domain verifizieren, Benachrichtigung an dich selbst senden.',
    cost: 'Kostenloses Kontingent, danach nutzungsabhängig.',
  },
  {
    key: 'mailbox',
    name: 'Postfach für den E-Mail-Agenten',
    purpose: 'Eingang lesen, Entwürfe/Antworten im Kundenpostfach.',
    demo: 'Eingehende Mails werden über die Demo-Konsole eingespielt.',
    implemented: 'Verarbeitung, Einordnung, Eskalation, Schleifenschutz und Übernahme sind implementiert; Anbindung an Gmail/Microsoft 365 fehlt.',
    tested: 'Logik per Tests geprüft.',
    missing: () => ['Entscheidung: Gmail API oder Microsoft Graph (je nach Kundenpostfach)', 'OAuth-Freigabe des Kunden für einen Ordner'],
    firstTest: 'Testpostfach anbinden, nur Entwürfe erzeugen lassen (kein Versand).',
    cost: 'API kostenlos; ggf. Workspace-/M365-Lizenz des Kunden.',
  },
  {
    key: 'telefonie',
    name: 'Telefonie (KI-Telefonassistenz)',
    purpose: 'Rufnummer/Rufumleitung, Gesprächsführung, Rückrufnotiz.',
    demo: 'Anrufe werden als Gesprächsverlauf simuliert.',
    implemented: 'Gesprächslogik, Notiz an dich, Fallback, Kosten- und Minutenerfassung; Anbieter-Anbindung (z. B. Twilio + Sprachmodell) fehlt.',
    tested: 'Logik per Tests geprüft.',
    missing: () => ['Anbieterwahl und Konto (deutsche Rufnummer inkl. Identitätsnachweis)', 'Webhook-Secret', 'Kostenlimit beim Anbieter'],
    firstTest: 'Testnummer kaufen, nur „außerhalb der Geschäftszeiten“ aktivieren, selbst anrufen.',
    cost: 'Nummer und Minutenpreise beim Anbieter; KI-Kosten je Minute.',
  },
  {
    key: 'chat',
    name: 'Website-Empfang (Chat)',
    purpose: 'Chatfenster auf der Kundenwebsite, beantwortet freigegebene Standardfragen und nimmt Anfragen auf.',
    demo: 'Eigene Chatseite unter /chat/<Projektkennung>, im Demomodus ohne Kosten.',
    implemented: 'Öffentliche Chatseite mit Honeypot und Ratenbegrenzung; Antworten nur aus freigegebenen Standardantworten, sonst neutraler Hinweis und Anfrage an dich. Einbettungs-Skript für fremde Websites fehlt.',
    tested: 'Logik über die Agenten-Tests geprüft; Chatseite lokal aufgerufen.',
    missing: () => ['Einbindung auf der Kundenwebsite (Link oder iFrame)'],
    firstTest: 'Chat-Agent im Testbetrieb, Chatseite öffnen, Standardfrage und Preisfrage stellen.',
    cost: 'Keine Anbieterkosten, solange keine KI-Formulierung genutzt wird.',
  },
  {
    key: 'kalender',
    name: 'Kalender (Terminassistenz)',
    purpose: 'Freie Zeiten lesen, buchen, verschieben, absagen.',
    demo: 'Interner Demo-Kalender mit Doppelbuchungssperre.',
    implemented: 'Buchung nur in freie Zeitfenster, Doppelbuchungssperre per eindeutigem Index, idempotente Buchung, Erinnerungen und Erinnerungsstopp bei Absage; Puffer zwischen Terminen und Google-/Microsoft-Kalender-Anbindung fehlen noch.',
    tested: 'Doppelbuchung per Test geprüft.',
    missing: () => ['OAuth-Freigabe für den Kalender des Kunden'],
    firstTest: 'Testkalender anbinden, Termin buchen und wieder absagen.',
    cost: 'API kostenlos.',
  },
  {
    key: 'ki',
    name: 'KI-Texte (Claude API)',
    purpose: 'Formulierungen für Anzeigentexte. Agentenantworten nutzen derzeit nur freigegebene Standardantworten und feste Bausteine.',
    demo: 'Aus; Textbausteine nur aus bestätigten Angaben.',
    implemented: 'Claude Opus 5.5 mit strukturierter Ausgabe; Faktenwächter verwirft Texte mit nicht bestätigten Zahlen/Preisen.',
    tested: 'Faktenwächter per Test geprüft; kein Live-Aufruf.',
    missing: (ctx) => (ctx.env.ANTHROPIC_API_KEY ? [] : ['ANTHROPIC_API_KEY']),
    firstTest: 'Key setzen, Demomodus aus, Text neu erzeugen und mit Baustein-Text vergleichen.',
    cost: 'Nutzungsabhängig (wenige Cent je Text).',
  },
];
