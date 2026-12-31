CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('uploaded','extracting','extraction_failed','needs_review','approved','rejected')),
  source TEXT,
  original_json TEXT,
  current_json TEXT,
  uncertain_json TEXT NOT NULL DEFAULT '[]',
  embedded_instructions INTEGER NOT NULL DEFAULT 0,
  checks_json TEXT NOT NULL DEFAULT '[]',
  duplicates_json TEXT NOT NULL DEFAULT '[]',
  vendor_key TEXT NOT NULL DEFAULT '',
  number_key TEXT NOT NULL DEFAULT '',
  failed_checks INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  processing_ms INTEGER,
  failure_reason TEXT,
  document_available INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL,
  op_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX invoices_sha ON invoices (sha256);
CREATE INDEX invoices_vendor ON invoices (vendor_key) WHERE vendor_key <> '';
CREATE INDEX invoices_number ON invoices (number_key) WHERE number_key <> '';
CREATE INDEX invoices_created ON invoices (created_at);

-- Original documents, base64 in chunks because a D1 value is limited to 2 MB.
CREATE TABLE document_chunks (
  invoice_id TEXT NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (invoice_id, seq)
) WITHOUT ROWID;

CREATE TABLE audit_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  invoice_id TEXT NOT NULL,
  type TEXT NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  summary TEXT NOT NULL,
  note TEXT,
  changes_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX audit_invoice ON audit_events (invoice_id, seq);

-- History is append-only. Rows can go only after their invoice has been deleted by the owner.
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit events are immutable'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events
WHEN EXISTS (SELECT 1 FROM invoices WHERE id = OLD.invoice_id)
BEGIN SELECT RAISE(ABORT, 'audit events are immutable'); END;

-- Proof that a deletion happened, without any invoice content.
CREATE TABLE deletions (
  invoice_id TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL,
  deleted_at TEXT NOT NULL
);

-- Daily ceiling on paid AI calls.
CREATE TABLE ai_usage (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL
);
