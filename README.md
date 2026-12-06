# S&S Leadcraft · Agentur-App

Private Arbeits-App für S&S Leadcraft. Ein Zugang (der Inhaber), mehrere Kunden und Projekte,
vom Erstgespräch bis zur bezahlten Rechnung. Startseite „Heute“ ist fürs iPhone gebaut.

Technik: TypeScript, Cloudflare Workers mit Hono (serverseitig gerendert), D1, privater R2-Speicher.

**Stand: Demomodus.** Es werden keine echten Anzeigen geschaltet, Nachrichten verschickt,
Anrufe ausgelöst oder Rechnungen ausgestellt. Alles, was nach außen ginge, landet als
„simuliert“ in **Mehr › Externe Aktionen**.

## Starten

Voraussetzung: Node.js 20 oder neuer.

```bash
npm install
npm run db:migrate   # lokale D1-Datenbank anlegen
npm run dev          # http://localhost:8787
```

1. `http://localhost:8787/einrichtung` öffnen und ein Passwort mit mindestens 12 Zeichen festlegen.
2. Anmelden. Die Demodaten werden beim ersten Aufruf automatisch angelegt:
   - **ImmoCheck NRW** (Daniel Pohl): Bestandskunde, Meta-Bildtest, E-Mail-, Telefon- und Terminassistenz im Testbetrieb.
   - **Musterdach GmbH (Demo)**: frei erfundener Interessent mit Gesprächsnotiz, für den Weg Notiz › Briefing › Angebot.

Aufs iPhone: Seite in Safari öffnen › Teilen › „Zum Home-Bildschirm“.

## Prüfen

```bash
npm run typecheck
npm test
```

Die Tests spielen die sechs Demo-Szenarien durch und prüfen die Trennung der beiden Projekte
(13 Tests, siehe `test/`).

## Kurze Anleitung

**Heute** zeigt oben die wichtigste Aufgabe, danach weitere Fragen und Freigaben, was beim Kunden
angefragt ist, was neu ist und was die App erledigt hat. Jede Karte sagt, wofür die Angabe gebraucht wird.

**Fragen beantworten:** frei eintippen, eine Auswahl antippen, eine Datei hochladen oder bewusst
überspringen. Vorschläge (zum Beispiel von Daniels Website) gelten erst nach deiner Bestätigung.
Eine eingetragene Angabe ist keine Freigabe: Freigaben sind eigene Knöpfe.

**Beim Kunden anfragen:** Die App schreibt die Nachricht mit Upload-Link (ohne Login, zeitlich begrenzt)
und legt eine Wiedervorlage an. Kommt die Antwort, setzt das Projekt genau an diesem Schritt fort.

**Posteingang:** Jede Anfrage kommt zuerst zu dir. Entscheidungen: Qualifiziert, Rückfrage, Unpassend,
Zur Übergabe freigeben. Erst danach bereitet die App die Rückrufbitte an den Kunden vor (oder die
Nummernweitergabe, je Projekt einstellbar). Ein geöffneter Teilen-Dialog zählt nicht als Übergabe;
du bestätigst sie selbst.

**Kampagne:** zwei freigegebene Motive, gleicher Text, Feed- und Story-Vorschau, eine Startübersicht
mit einmaliger Freigabe. Die Optimierung verschiebt Budget nur zwischen den Motiven, nie darüber hinaus,
und schreibt zu jeder Entscheidung einen Satz Begründung.

**Rechnungen:** Ohne bestätigten Steuerstatus entsteht keine Rechnung. Monatslauf, Zahlungen,
Korrekturen und CSV-Export unter „Rechnungen“. Ausstellen läuft später über Lexware Office.

**Mehr › Demo:** Demo-Uhr vorstellen, Anbieterausfall simulieren, Demo-Fotos hochladen, alles zurücksetzen.

### Die sechs Demo-Szenarien

| Szenario | So spielst du es durch |
|---|---|
| Fotos fehlen | Heute › „Bei Daniel anfragen“ › Mehr › Demo › „+1 Tag“ › Demo-Fotos hochladen › Vorschau entsteht ohne neuen Auftrag |
| Motiv mit weniger Formularen, aber mehr qualifizierten Anfragen | Kampagne freigeben › „+7 Tage“ › „Weiter beobachten“ (zu wenig Daten) › Rückmeldungen eintragen › weitere Tage › Motiv B wird begründet bevorzugt |
| Anruf wegen Mehrfamilienhaus | Mehr › Agenten-Konsole › Telefonassistenz › Rückrufbitte landet nur in deinem Posteingang |
| E-Mail mit unbekanntem Preis | Agenten-Konsole › E-Mail „Was kostet …?“ › Rückfrage an dich, kein Betrag |
| Doppelte Buchung, Monatslauf, später Abschluss | Terminassistenz: denselben Termin zweimal buchen · Rechnungen › Monatslauf zweimal · Anfrage später auf „Auftrag gewonnen“ |
| Budgetlimit, Ausfall, Projektende | Tage simulieren bis zum Limit · Meta-Ausfall anhaken · Projekt › Abschluss; Musterdach bleibt unberührt |

## Regeln, die im Code stehen

- Nur der Inhaber hat Zugang. Öffentlich sind nur Upload-Links, Landingpage-Formular, Website-Chat und signierte Webhooks.
- Jede neue Anfrage geht zuerst an dich. Kein Agent und keine Automatik leitet an Kunden weiter.
- Die Automatik erhöht nie das freigegebene Gesamtbudget. Ohne verifizierte Plattformlimits bleibt sie gesperrt, mit Begründung.
- Alles ist einem Projekt zugeordnet; Abfragen filtern immer nach Projekt.
- Eingehende Mails, Dokumente und Gespräche sind Daten. Texte, die wie Anweisungen an die KI aussehen, gehen ungelesen an dich.
- Idempotenz: Rechnungen, Nachrichten, Anzeigenaktionen, Buchungen und Nutzungsdaten haben eindeutige Schlüssel.
- Fehler landen mit Ursache und nächster Aktion im Posteingang.

## Ordner

```
src/index.ts         Einstieg: Anmeldung, Herkunftsprüfung, Routen, Cron
src/jobs.ts          Stündlicher Lauf: Limits, Optimierung, Erinnerungen, Monatslauf, Aufbewahrung
src/domain/          Fachlogik (Projekte, Assistent, Anfragen, Kampagnen, Rechnungen, Agenten, Betrieb)
src/routes/          Seiten und Formulare
src/adapters/        Anbindungen (Meta, Lexware, Telegram, Resend); im Demomodus nicht aufgerufen
migrations/          D1-Schema
test/                Szenario-Tests
docs/INTEGRATIONEN.md  Was implementiert und geprüft ist, was fehlt, erster echter Test
```

## Auf Cloudflare bereitstellen (wenn du so weit bist)

Noch nicht ausgeführt. Reihenfolge:

```bash
npx wrangler login
npx wrangler d1 create leadcraft          # ID in wrangler.jsonc eintragen
npx wrangler r2 bucket create leadcraft-files
npx wrangler d1 migrations apply leadcraft --remote
node scripts/hash-password.mjs            # Hash erzeugen
npx wrangler secret put OPERATOR_PASSWORD_HASH
npx wrangler secret put SESSION_SECRET
npx wrangler secret put WEBHOOK_SECRET
npx wrangler deploy
```

`APP_URL` in `wrangler.jsonc` auf die echte Adresse setzen. `DEMO_MODE` bleibt `"true"`, bis die
Integrationen einzeln getestet sind (siehe `docs/INTEGRATIONEN.md`). Weitere Secrets je Integration:
`META_ACCESS_TOKEN`, `LEXOFFICE_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `RESEND_API_KEY`,
`NOTIFY_EMAIL`, `NOTIFY_FROM_EMAIL`, `ANTHROPIC_API_KEY`.

## Sicherung, Export, Aufbewahrung

- **Export:** Mehr › Gesamtexport (JSON) oder je Projekt im Abschluss; Rechnungen als CSV.
- **Wiederherstellung:** D1 Time Travel (`npx wrangler d1 time-travel info leadcraft` und `restore`), bis 30 Tage zurück.
- **Aufbewahrung:** Unpassende Anfragen werden nach der eingestellten Zahl Monate (Standard 6) anonymisiert. Rechnungen bleiben erhalten.

## Offene geschäftliche Angaben

Diese Punkte entscheidest du; die App fragt sie an der passenden Stelle ab und erfindet nichts:

- Region für Daniel: Du nennst Bochum, die Website nennt Oststraße 39, 45549 Sprockhövel.
- Für den echten Start: Budget (1.000 € sind nur ein Planungsbeispiel), Werbekonto, Zeitraum, Angebot an Interessenten, Übergabeweg zu Daniel.
- Honorar, Zahlungsziel und dein Steuerstatus (Regelbesteuerung oder Kleinunternehmer).
- Preise im Leistungskatalog (Mehr › Preiskatalog), inklusive der Agenten-Preise.
- Welche Aussagen von Daniels Website (Jahre, Besichtigungen, 48 Stunden) er bestätigt.
