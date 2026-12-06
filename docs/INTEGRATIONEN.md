# Integrationsstatus

Stand: 2026-12-06. Die App läuft im Demomodus: keine echten Anzeigen, Nachrichten, Anrufe oder Rechnungen. Diese Übersicht steht auch in der App unter **Mehr › Integrationen** (dort mit Live-Prüfung, welche Zugangsdaten gesetzt sind).

| Integration | Implementiert | Geprüft | Fehlt für den echten Betrieb |
|---|---|---|---|
| Meta Marketing API (Facebook/Instagram) | Aufrufe für Anlage, Limit setzen + Rücklesen, Ad-Set-Budget, Pausieren (Graph API v27.0). Anzeigen-/Ad-Set-Erstellung mit Bild-Upload und Lead-Formular fehlt noch; Zahlen-Sync (Insights) fehlt noch. | Nur Unit-Tests der Entscheidungs- und Budgetlogik; kein Aufruf gegen Meta. | META_ACCESS_TOKEN (System-User-Token mit ads_management, ads_read, leads_retrieval); Werbekonto-ID mit Partnerzugriff; META_APP_SECRET für Lead-Webhook |
| Google Ads API (Search) | Budgetwächter berücksichtigt Google; ohne bestätigtes Kampagnen-Gesamtbudget bleibt die Automatik gesperrt. API-Aufrufe noch nicht implementiert. | Budgetsperre per Test geprüft. | Google-Ads-Entwicklertoken (Basiszugang), OAuth-Client, Kunden-ID; Prüfung, ob „Campaign total budget“ für Search per API setzbar ist |
| Lexware Office (ehem. lexoffice) Public API | POST /v1/invoices?finalize=true mit Positionen, Steuerart (net/vatfree), Leistungszeitraum; Ratenlimit 2/s beachtet; Status „unklar“ bei Abbruch. | Nicht gegen Lexware getestet. | LEXOFFICE_API_KEY (Tarif XL nötig); Kontakte in Lexware (contactId) je Kunde |
| Telegram-Benachrichtigung | sendMessage über Bot-API. | Nicht live getestet. | TELEGRAM_BOT_TOKEN; TELEGRAM_CHAT_ID |
| E-Mail-Versand (Resend) | Versand mit Idempotency-Key. | Nicht live getestet. | RESEND_API_KEY; verifizierte Absenderdomain (NOTIFY_FROM_EMAIL); NOTIFY_EMAIL |
| Postfach für den E-Mail-Agenten | Verarbeitung, Einordnung, Eskalation, Schleifenschutz und Übernahme sind implementiert; Anbindung an Gmail/Microsoft 365 fehlt. | Logik per Tests geprüft. | Entscheidung: Gmail API oder Microsoft Graph (je nach Kundenpostfach); OAuth-Freigabe des Kunden für einen Ordner |
| Telefonie (KI-Telefonassistenz) | Gesprächslogik, Notiz an dich, Fallback, Kosten- und Minutenerfassung; Anbieter-Anbindung (z. B. Twilio + Sprachmodell) fehlt. | Logik per Tests geprüft. | Anbieterwahl und Konto (deutsche Rufnummer inkl. Identitätsnachweis); Webhook-Secret; Kostenlimit beim Anbieter |
| Website-Empfang (Chat) | Öffentliche Chatseite mit Honeypot und Ratenbegrenzung; Antworten nur aus freigegebenen Standardantworten, sonst neutraler Hinweis und Anfrage an dich. Einbettungs-Skript für fremde Websites fehlt. | Logik über die Agenten-Tests geprüft; Chatseite lokal aufgerufen. | Einbindung auf der Kundenwebsite (Link oder iFrame) |
| Kalender (Terminassistenz) | Buchung nur in freie Zeitfenster, Doppelbuchungssperre per eindeutigem Index, idempotente Buchung, Erinnerungen und Erinnerungsstopp bei Absage; Puffer zwischen Terminen und Google-/Microsoft-Kalender-Anbindung fehlen noch. | Doppelbuchung per Test geprüft. | OAuth-Freigabe für den Kalender des Kunden |
| KI-Texte (Claude API) | Claude Opus 5.5 mit strukturierter Ausgabe; Faktenwächter verwirft Texte mit nicht bestätigten Zahlen/Preisen. | Faktenwächter per Test geprüft; kein Live-Aufruf. | ANTHROPIC_API_KEY |

## Erster echter Test je Integration

### Meta Marketing API (Facebook/Instagram)

- **Wofür:** Kampagne anlegen (pausiert), Kampagnen-Ausgabenlimit (spend_cap) setzen und zurücklesen, Ad-Set-Budgets verschieben, pausieren.
- **Im Demomodus:** Vollständig simuliert inkl. Auslieferung, Kosten und Anfragen.
- **Erster Test:** Im Werbeanzeigenmanager eine Testkampagne pausiert anlegen lassen, spend_cap = 100 € prüfen, nichts aktivieren.
- **Kosten:** API kostenlos; Mediabudget zahlt der Kunde direkt an Meta.

### Google Ads API (Search)

- **Wofür:** Separat aktivierbarer Kanal.
- **Im Demomodus:** Nur als Kanal mit Budget im Wächter; keine Simulation von Auslieferung.
- **Erster Test:** Mit Testkonto (Test-Entwicklertoken) Kampagne mit Gesamtbudget anlegen und Budget zurücklesen.
- **Kosten:** API kostenlos; Mediabudget direkt an Google.

### Lexware Office (ehem. lexoffice) Public API

- **Wofür:** Rechnungen ausstellen (finalisieren), PDF, Zahlungsstatus; XRechnung für Behördenkunden.
- **Im Demomodus:** Ausstellen wird simuliert (Nummer DEMO-…), keine echte Rechnung.
- **Erster Test:** Einen Entwurf ohne finalize an Lexware senden und dort prüfen, dann verwerfen.
- **Kosten:** Public API ab Lexware Office XL ohne Aufpreis.

### Telegram-Benachrichtigung

- **Wofür:** Hinweis „Neue Anfrage – Projekt“ mit Link, ohne Kontaktdaten.
- **Im Demomodus:** Simuliert.
- **Erster Test:** Bot bei @BotFather anlegen, Chat starten, Testanfrage im Formular absenden.
- **Kosten:** Kostenlos.

### E-Mail-Versand (Resend)

- **Wofür:** Benachrichtigungen an dich; später freigegebene Agentenantworten.
- **Im Demomodus:** Simuliert.
- **Erster Test:** Domain verifizieren, Benachrichtigung an dich selbst senden.
- **Kosten:** Kostenloses Kontingent, danach nutzungsabhängig.

### Postfach für den E-Mail-Agenten

- **Wofür:** Eingang lesen, Entwürfe/Antworten im Kundenpostfach.
- **Im Demomodus:** Eingehende Mails werden über die Demo-Konsole eingespielt.
- **Erster Test:** Testpostfach anbinden, nur Entwürfe erzeugen lassen (kein Versand).
- **Kosten:** API kostenlos; ggf. Workspace-/M365-Lizenz des Kunden.

### Telefonie (KI-Telefonassistenz)

- **Wofür:** Rufnummer/Rufumleitung, Gesprächsführung, Rückrufnotiz.
- **Im Demomodus:** Anrufe werden als Gesprächsverlauf simuliert.
- **Erster Test:** Testnummer kaufen, nur „außerhalb der Geschäftszeiten“ aktivieren, selbst anrufen.
- **Kosten:** Nummer und Minutenpreise beim Anbieter; KI-Kosten je Minute.

### Website-Empfang (Chat)

- **Wofür:** Chatfenster auf der Kundenwebsite, beantwortet freigegebene Standardfragen und nimmt Anfragen auf.
- **Im Demomodus:** Eigene Chatseite unter /chat/<Projektkennung>, im Demomodus ohne Kosten.
- **Erster Test:** Chat-Agent im Testbetrieb, Chatseite öffnen, Standardfrage und Preisfrage stellen.
- **Kosten:** Keine Anbieterkosten, solange keine KI-Formulierung genutzt wird.

### Kalender (Terminassistenz)

- **Wofür:** Freie Zeiten lesen, buchen, verschieben, absagen.
- **Im Demomodus:** Interner Demo-Kalender mit Doppelbuchungssperre.
- **Erster Test:** Testkalender anbinden, Termin buchen und wieder absagen.
- **Kosten:** API kostenlos.

### KI-Texte (Claude API)

- **Wofür:** Formulierungen für Anzeigentexte. Agentenantworten nutzen derzeit nur freigegebene Standardantworten und feste Bausteine.
- **Im Demomodus:** Aus; Textbausteine nur aus bestätigten Angaben.
- **Erster Test:** Key setzen, Demomodus aus, Text neu erzeugen und mit Baustein-Text vergleichen.
- **Kosten:** Nutzungsabhängig (wenige Cent je Text).

