-- Ersatzspeicher für Dateien, solange R2 im Cloudflare-Konto nicht aktiviert ist (max. ca. 1,5 MB je Datei).
CREATE TABLE file_blobs (
  key TEXT PRIMARY KEY,
  data BLOB NOT NULL,
  content_type TEXT,
  created_at TEXT NOT NULL
);
