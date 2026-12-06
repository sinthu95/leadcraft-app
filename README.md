# S&S Leadcraft · Agentur-App

Private Arbeits-App für S&S Leadcraft: Kunden, Projekte, Briefing, Angebote, Bildtests auf Meta,
Posteingang mit Weiterleitung, Rechnungen. Läuft auf Cloudflare Workers (Hono), D1 und privatem R2.

**Stand:** Demomodus. Es werden keine echten Anzeigen geschaltet, Nachrichten verschickt oder Rechnungen ausgestellt.

## Starten (lokal)

```bash
npm install
npm run db:migrate          # legt die lokale D1-Datenbank an
npm run dev                 # http://localhost:8787
```

Beim ersten Aufruf: `/einrichtung` öffnen und ein Passwort (mindestens 12 Zeichen) festlegen.
Die Demodaten (ImmoCheck NRW und Musterdach GmbH) werden automatisch angelegt.

## Prüfen

```bash
npm run typecheck
npm test                    # Demo-Szenarien und Projekttrennung
```

## Demo durchspielen

Unter **Mehr › Demo** gibt es die Demo-Uhr (Zeit vorstellen), simulierte Anbieterausfälle,
Demo-Fotos und das Zurücksetzen. Auf der Kampagnenseite lassen sich Testtage und Rückmeldungen simulieren.

Weitere Anleitung und Integrationsstatus folgen in `docs/`.
