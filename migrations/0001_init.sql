-- S&S Leadcraft – Agentur-App: Grundschema
-- Geldbeträge immer in Cent (INTEGER). Zeitpunkte als ISO-8601-Text (UTC).
-- Jede projektbezogene Tabelle trägt project_id; Abfragen der Domäne filtern immer danach.

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);

CREATE TABLE login_attempts (
  ip TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX idx_login_attempts ON login_attempts(ip, at);

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,              -- Firmenname
  contact_name TEXT,
  kind TEXT NOT NULL DEFAULT 'interessent', -- interessent | kunde
  status TEXT NOT NULL DEFAULT 'aktiv',     -- aktiv | pausiert | archiviert
  email TEXT,
  phone TEXT,
  website TEXT,
  branding TEXT NOT NULL DEFAULT '{}',      -- JSON: farben, schrift, logo_asset_id
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  name TEXT NOT NULL,
  phase TEXT NOT NULL DEFAULT 'vertrieb',   -- vertrieb | aktiv | pausiert | beendet | archiviert
  goal TEXT,
  start_date TEXT,
  end_date TEXT,
  handoff_mode TEXT NOT NULL DEFAULT 'rueckruf', -- rueckruf | nummer_weitergeben
  automation_paused INTEGER NOT NULL DEFAULT 0,  -- Pausenschalter für alle automatischen Aktionen
  budget_limit_cents INTEGER,                    -- freigegebenes Gesamtbudget über alle Kanäle
  public_key TEXT NOT NULL UNIQUE,               -- Kennung für Formulare/Chat (nicht geheim, nur Zuordnung)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_projects_client ON projects(client_id);

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  name TEXT NOT NULL,
  role TEXT,
  email TEXT,
  phone TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0
);

-- Leistungskatalog
CREATE TABLE services (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,            -- web | content | ads | tracking | leads | agent
  description TEXT NOT NULL,
  setup_cents INTEGER NOT NULL DEFAULT 0,
  monthly_cents INTEGER NOT NULL DEFAULT 0,
  included_units INTEGER,
  unit TEXT,
  overage_cents INTEGER,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE project_services (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  service_code TEXT NOT NULL REFERENCES services(code),
  status TEXT NOT NULL DEFAULT 'gebucht',  -- angeboten | gebucht | test | aktiv | pausiert | beendet
  setup_cents INTEGER NOT NULL DEFAULT 0,
  monthly_cents INTEGER NOT NULL DEFAULT 0,
  included_units INTEGER,
  unit TEXT,
  overage_cents INTEGER,
  start_date TEXT,
  end_date TEXT,
  UNIQUE(project_id, service_code)
);

-- Bestätigtes Wissen je Projekt (Briefing). Nur status='bestaetigt' darf in Texte einfließen.
CREATE TABLE facts (
  project_id TEXT NOT NULL REFERENCES projects(id),
  key TEXT NOT NULL,
  value TEXT,                         -- JSON
  status TEXT NOT NULL,               -- bestaetigt | vorschlag | uebersprungen
  source TEXT NOT NULL,               -- inhaber | notiz | kunde_upload | website
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, key)
);

-- Arbeitsschritte des Projektassistenten (persistenter Zustand, überlebt Neustarts)
CREATE TABLE steps (
  project_id TEXT NOT NULL REFERENCES projects(id),
  key TEXT NOT NULL,
  status TEXT NOT NULL,               -- offen | wartet_kunde | freigabe | erledigt
  output TEXT,                        -- JSON-Verweis auf erzeugte Entwürfe
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (project_id, key)
);

-- Anfragen an den Kunden mit Wiedervorlage
CREATE TABLE client_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  items TEXT NOT NULL,                -- JSON [{type:'fact'|'asset', key, label}]
  message TEXT NOT NULL,
  channel TEXT NOT NULL,              -- email | whatsapp | manuell
  status TEXT NOT NULL DEFAULT 'offen', -- offen | beantwortet | erledigt | abgebrochen
  follow_up_at TEXT NOT NULL,
  upload_link_id TEXT,
  created_at TEXT NOT NULL,
  answered_at TEXT
);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL,                 -- gespraech | intern
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Dateien (privater R2-Speicher) mit Version und Freigaben
CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL,                 -- foto | logo | leistungsbeschreibung | freigabe | vertrag | beleg | unterlage | sonstiges
  title TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  supersedes TEXT,
  status TEXT NOT NULL DEFAULT 'eingegangen', -- eingegangen | geprueft | freigegeben | abgelehnt | unklar
  usage_rights TEXT NOT NULL DEFAULT '{}',    -- JSON {meta_ads:true, google_ads:false, website:true, social:true}
  meta TEXT NOT NULL DEFAULT '{}',            -- JSON: motiv, objektmerkmale, fokus
  uploaded_by TEXT NOT NULL,                  -- inhaber | kunde | agent
  doc_request_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_assets_project ON assets(project_id, kind);

-- Unterlagenanforderungen (Checkliste) je Projekt
CREATE TABLE doc_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1,
  min_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'fehlt',   -- fehlt | angefragt | eingegangen | freigegeben | uebersprungen
  context TEXT NOT NULL DEFAULT 'agentur', -- agentur | auftrag:<lead_id>
  created_at TEXT NOT NULL,
  UNIQUE(project_id, key, context)
);

CREATE TABLE upload_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL REFERENCES projects(id),
  doc_request_ids TEXT NOT NULL,      -- JSON
  expires_at TEXT NOT NULL,
  max_files INTEGER NOT NULL DEFAULT 20,
  used_files INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- Angebote (versioniert) und Annahme
CREATE TABLE offers (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'entwurf',  -- entwurf | versendet | angenommen | abgelehnt | ersetzt
  title TEXT NOT NULL,
  intro TEXT NOT NULL,
  items TEXT NOT NULL,                     -- JSON [{service_code,name,description,setup_cents,monthly_cents,months}]
  term_months INTEGER,
  valid_until TEXT,
  accepted_at TEXT,
  accepted_via TEXT,                       -- email | unterschrift | muendlich | portal
  accepted_note TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(project_id, version)
);

-- Rechnungen. external_* nur bei echter Ausstellung über die Rechnungslösung.
CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL,                      -- einmalig | wiederkehrend | schluss | korrektur
  status TEXT NOT NULL DEFAULT 'entwurf',  -- entwurf | ausgestellt | teilbezahlt | bezahlt | storniert
  number TEXT,
  period_start TEXT,
  period_end TEXT,
  items TEXT NOT NULL,                     -- JSON [{text, qty, unit_cents, source_key}]
  net_cents INTEGER NOT NULL,
  tax_rate_bp INTEGER NOT NULL,            -- Basispunkte: 1900 = 19 %
  tax_cents INTEGER NOT NULL,
  gross_cents INTEGER NOT NULL,
  tax_note TEXT,
  due_date TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  external_provider TEXT,
  external_id TEXT,
  corrects_invoice_id TEXT,
  issued_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  amount_cents INTEGER NOT NULL,
  paid_at TEXT NOT NULL,
  method TEXT,
  external_ref TEXT UNIQUE
);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  category TEXT NOT NULL,                  -- anbieter | werkzeug | fremdleistung | sonstiges
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  date TEXT NOT NULL,
  asset_id TEXT,
  source_key TEXT UNIQUE                   -- z. B. Anbietergebühr je Nutzungsdatensatz
);

CREATE TABLE time_entries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  minutes INTEGER NOT NULL,
  description TEXT NOT NULL,
  date TEXT NOT NULL
);

-- Werbung
CREATE TABLE ad_accounts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  channel TEXT NOT NULL,                   -- meta | google
  external_account_id TEXT,
  name TEXT NOT NULL,
  paid_by TEXT NOT NULL DEFAULT 'kunde',   -- kunde | agentur
  account_spend_cap_cents INTEGER,         -- verifizierte Kontoausgabengrenze (Plattform)
  cap_verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'nicht_verbunden' -- nicht_verbunden | simuliert | verbunden | fehler
);

CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  ad_account_id TEXT REFERENCES ad_accounts(id),
  channel TEXT NOT NULL,
  name TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'entwurf',  -- entwurf | freigegeben | aktiv | pausiert | beendet
  enabled INTEGER NOT NULL DEFAULT 1,      -- Kanal im Projekt aktiviert
  start_date TEXT,
  end_date TEXT,
  budget_cents INTEGER NOT NULL DEFAULT 0, -- geplantes Gesamtbudget dieser Kampagne
  platform_cap_cents INTEGER,              -- auf Plattform gesetzte harte Grenze (Kampagnen-Ausgabenlimit)
  platform_cap_verified_at TEXT,
  targeting TEXT NOT NULL DEFAULT '{}',
  tracking_verified_at TEXT,
  external_id TEXT,
  approved_at TEXT,
  approval_snapshot TEXT,
  auto_rules TEXT NOT NULL DEFAULT '{}',   -- erlaubte automatische Änderungen
  created_at TEXT NOT NULL
);

CREATE TABLE creatives (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  campaign_id TEXT REFERENCES campaigns(id),
  label TEXT NOT NULL,                     -- Motiv A / Motiv B
  asset_id TEXT NOT NULL REFERENCES assets(id),
  selection_reason TEXT NOT NULL,
  headline TEXT NOT NULL,
  primary_text TEXT NOT NULL,
  description TEXT,
  cta TEXT NOT NULL,
  landing_url TEXT NOT NULL,
  crops TEXT NOT NULL,                     -- JSON {feed:{ratio,focus}, story:{...}}
  status TEXT NOT NULL DEFAULT 'entwurf',  -- entwurf | freigegeben | aktiv | pausiert
  budget_share_bp INTEGER NOT NULL DEFAULT 5000,
  external_ad_id TEXT,
  external_adset_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE ad_stats (
  creative_id TEXT NOT NULL REFERENCES creatives(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  date TEXT NOT NULL,
  spend_cents INTEGER NOT NULL,
  impressions INTEGER NOT NULL,
  clicks INTEGER NOT NULL,
  form_leads INTEGER NOT NULL,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (creative_id, date)
);

CREATE TABLE optimization_log (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  campaign_id TEXT,
  decision TEXT NOT NULL,                  -- beobachten | bevorzugen | gesperrt | pausiert
  reason TEXT NOT NULL,
  before TEXT,
  change TEXT,
  data_basis TEXT NOT NULL,
  result TEXT,
  created_at TEXT NOT NULL
);

-- Interessenten / Posteingang
CREATE TABLE leads (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id),  -- NULL = Quelle unbekannt
  source TEXT NOT NULL,                     -- formular | anzeige | email | chat | telefon | manuell
  source_detail TEXT,
  creative_id TEXT,
  name TEXT,
  email TEXT,
  phone TEXT,
  concern TEXT,
  object_type TEXT,
  location TEXT,
  reachability TEXT,
  raw TEXT,
  status TEXT NOT NULL DEFAULT 'neu',       -- neu | qualifiziert | rueckfrage | unpassend | zur_uebergabe | nachricht_vorbereitet | uebergabe_bestaetigt | gespraech_gefuehrt | angebot_erstellt | auftrag_gewonnen | bezahlt | verloren
  qualified INTEGER,                        -- 1/0/NULL (noch keine Bewertung)
  duplicate_of TEXT,
  won_value_cents INTEGER,
  fee_cents INTEGER,
  external_ref TEXT UNIQUE,                 -- Idempotenz für eingehende Webhooks
  received_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_leads_project ON leads(project_id, status);

CREATE TABLE lead_events (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads(id),
  project_id TEXT,
  kind TEXT NOT NULL,
  detail TEXT,
  at TEXT NOT NULL
);

CREATE TABLE handoffs (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  mode TEXT NOT NULL,                       -- rueckruf | nummer_weitergeben
  recipient TEXT NOT NULL,
  recipient_channel TEXT NOT NULL,          -- whatsapp | sms | email
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'vorbereitet', -- vorbereitet | geteilt_unbestaetigt | bestaetigt
  confirmed_at TEXT,
  created_at TEXT NOT NULL
);

-- Externe Aktionen: einziger Weg nach draußen. idempotency_key verhindert Doppelungen.
CREATE TABLE outbox (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,                       -- notify | email_send | ads_launch | ads_budget | invoice_issue | calendar_book | sms | ...
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'bereit',    -- bereit | in_arbeit | gesendet | simuliert | fehler | unklar | blockiert
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  provider_ref TEXT,
  error TEXT,
  next_action TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Systemmeldungen und Fehler im Posteingang
CREATE TABLE inbox_items (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  kind TEXT NOT NULL,                       -- fehler | pruefung | hinweis | erledigt
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  next_action TEXT,
  link TEXT,
  dedupe_key TEXT UNIQUE,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  actor TEXT NOT NULL,                      -- inhaber | app | agent:<id> | kunde | system
  action TEXT NOT NULL,
  detail TEXT,
  at TEXT NOT NULL
);
CREATE INDEX idx_audit_project ON audit_log(project_id, at);

-- Geplante Läufe: (job, period) eindeutig => wiederholter Monatslauf erzeugt nichts doppelt
CREATE TABLE job_runs (
  job TEXT NOT NULL,
  period TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  result TEXT,
  PRIMARY KEY (job, period, project_id)
);

-- Content / Social Media
CREATE TABLE content_posts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  platform TEXT NOT NULL,                   -- instagram | facebook | linkedin | google_business
  topic TEXT NOT NULL,
  body TEXT NOT NULL,
  asset_id TEXT,
  scheduled_for TEXT,
  status TEXT NOT NULL DEFAULT 'idee',      -- idee | entwurf | freigegeben | geplant | manuell_bereit | veroeffentlicht
  publish_mode TEXT NOT NULL DEFAULT 'manuell', -- api | manuell
  published_ref TEXT,
  created_at TEXT NOT NULL
);

-- KI-Agenten
CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  type TEXT NOT NULL,                       -- email | telefon | chat | termin | unterlagen
  status TEXT NOT NULL DEFAULT 'einrichtung', -- einrichtung | test | aktiv | pausiert | beendet
  config_version INTEGER NOT NULL DEFAULT 0,
  monthly_cost_limit_cents INTEGER,
  human_contact TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(project_id, type)
);

CREATE TABLE agent_config_versions (
  agent_id TEXT NOT NULL REFERENCES agents(id),
  version INTEGER NOT NULL,
  config TEXT NOT NULL,                     -- JSON: Regeln, Begrüßung, Zeiten, Wissen
  note TEXT,
  created_at TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (agent_id, version)
);

CREATE TABLE agent_threads (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  channel_ref TEXT NOT NULL,                -- E-Mail-Thread-ID, Anrufkennung, Chat-Sitzung
  counterpart TEXT,
  human_takeover INTEGER NOT NULL DEFAULT 0,
  category TEXT,
  status TEXT NOT NULL DEFAULT 'offen',
  last_auto_reply_at TEXT,
  auto_reply_count INTEGER NOT NULL DEFAULT 0,
  lead_id TEXT,
  is_test INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(agent_id, channel_ref)
);

CREATE TABLE agent_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES agent_threads(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  direction TEXT NOT NULL,                  -- ein | aus | entwurf | intern
  body TEXT NOT NULL,
  external_id TEXT,
  status TEXT,                              -- entwurf | zur_pruefung | gesendet | simuliert | verworfen
  created_at TEXT NOT NULL,
  UNIQUE(thread_id, external_id)
);

CREATE TABLE usage_records (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  source_event_id TEXT NOT NULL,
  metric TEXT NOT NULL,                     -- telefon_minuten | nachrichten | rueckrufbitten | termine | chats | dokumente
  quantity REAL NOT NULL,
  provider_cost_cents INTEGER,              -- NULL = Messwert fehlt -> Prüfung
  period TEXT NOT NULL,                     -- YYYY-MM
  billed_invoice_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(agent_id, source_event_id, metric)
);

CREATE TABLE calendar_slots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'frei'         -- frei | abwesend
);

CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  lead_id TEXT,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'gebucht',   -- gebucht | verschoben | abgesagt
  idempotency_key TEXT NOT NULL UNIQUE,
  reminder_job_key TEXT,
  created_at TEXT NOT NULL
);
-- Doppelbuchung technisch ausgeschlossen: pro Projekt nur eine aktive Buchung je Startzeit
CREATE UNIQUE INDEX idx_bookings_active ON bookings(project_id, start_at) WHERE status = 'gebucht';

CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  ref_type TEXT NOT NULL,                   -- booking | doc_request
  ref_id TEXT NOT NULL,
  due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'geplant',   -- geplant | gesendet | gestoppt
  UNIQUE(ref_type, ref_id, due_at)
);

CREATE TABLE closeout (
  project_id TEXT NOT NULL REFERENCES projects(id),
  item TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'offen',
  done_at TEXT,
  PRIMARY KEY (project_id, item)
);
