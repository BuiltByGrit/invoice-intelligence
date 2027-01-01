import { normalizeInvoiceNumber, normalizeVendor } from '../shared/duplicates';
import type { AuditEvent, InvoiceData, InvoiceRecord, Metrics } from '../shared/types';
import { countStatus } from '../shared/validation';
import { WorkflowError, type Change } from '../shared/workflow';
import { base64ToBytes, bytesToBase64 } from './base64';

interface Row {
  id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  sha256: string;
  status: InvoiceRecord['status'];
  source: string | null;
  original_json: string | null;
  current_json: string | null;
  uncertain_json: string;
  embedded_instructions: number;
  checks_json: string;
  duplicates_json: string;
  processing_ms: number | null;
  failure_reason: string | null;
  document_available: number;
  revision: number;
  created_at: string;
  updated_at: string;
  decided_at: string | null;
}
interface AuditRow {
  id: string;
  invoice_id: string;
  type: AuditEvent['type'];
  actor: AuditEvent['actor'];
  at: string;
  summary: string;
  note: string | null;
  changes_json: string;
}

const COLUMNS =
  'id, file_name, mime_type, file_size, sha256, status, source, original_json, current_json, uncertain_json, embedded_instructions, checks_json, duplicates_json, processing_ms, failure_reason, document_available, revision, created_at, updated_at, decided_at';
/** Divisible by 3 so that chunks concatenate into valid base64. */
const CHUNK_BYTES = 900_000;

const toRecord = (r: Row): InvoiceRecord => ({
  id: r.id,
  fileName: r.file_name,
  mimeType: r.mime_type,
  fileSize: r.file_size,
  sha256: r.sha256,
  status: r.status,
  source: r.source,
  original: r.original_json ? (JSON.parse(r.original_json) as InvoiceData) : null,
  current: r.current_json ? (JSON.parse(r.current_json) as InvoiceData) : null,
  uncertainFields: JSON.parse(r.uncertain_json) as string[],
  embeddedInstructions: r.embedded_instructions === 1,
  checks: JSON.parse(r.checks_json) as InvoiceRecord['checks'],
  duplicates: JSON.parse(r.duplicates_json) as InvoiceRecord['duplicates'],
  processingMs: r.processing_ms,
  failureReason: r.failure_reason,
  documentAvailable: r.document_available === 1,
  revision: r.revision,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  decidedAt: r.decided_at,
});
const toEvent = (r: AuditRow): AuditEvent => ({
  id: r.id,
  invoiceId: r.invoice_id,
  type: r.type,
  actor: r.actor,
  at: r.at,
  summary: r.summary,
  note: r.note,
  changes: JSON.parse(r.changes_json) as AuditEvent['changes'],
});

/** All SQL lives here, and every value is bound. */
export class Store {
  constructor(private readonly db: D1Database) {}

  private audit(e: AuditEvent, opId: string) {
    // Written only if this operation won, so history can never describe a change that was not made.
    return this.db
      .prepare(
        `INSERT INTO audit_events (id, invoice_id, type, actor, at, summary, note, changes_json)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE EXISTS (SELECT 1 FROM invoices WHERE id = ?2 AND op_id = ?9)`,
      )
      .bind(e.id, e.invoiceId, e.type, e.actor, e.at, e.summary, e.note, JSON.stringify(e.changes), opId);
  }

  async insert({ record: r, events }: Change, bytes: Uint8Array): Promise<void> {
    const op = crypto.randomUUID();
    const chunks = [];
    for (let seq = 0; seq * CHUNK_BYTES < bytes.length; seq++) {
      const data = bytesToBase64(bytes.subarray(seq * CHUNK_BYTES, (seq + 1) * CHUNK_BYTES));
      chunks.push(this.db.prepare('INSERT INTO document_chunks (invoice_id, seq, data) VALUES (?, ?, ?)').bind(r.id, seq, data));
    }
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO invoices (id, file_name, mime_type, file_size, sha256, status, revision, op_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(r.id, r.fileName, r.mimeType, r.fileSize, r.sha256, r.status, r.revision, op, r.createdAt, r.updatedAt),
      ...chunks,
      ...events.map((e) => this.audit(e, op)),
    ]);
  }

  /** Optimistic concurrency: the write lands only on the revision the caller read. */
  async save({ record: r, events }: Change, expectedRevision: number): Promise<void> {
    const op = crypto.randomUUID();
    const [update] = await this.db.batch([
      this.db
        .prepare(
          `UPDATE invoices SET status = ?, source = ?, original_json = ?, current_json = ?, uncertain_json = ?,
             embedded_instructions = ?, checks_json = ?, duplicates_json = ?, vendor_key = ?, number_key = ?,
             failed_checks = ?, duplicate_count = ?, processing_ms = ?, failure_reason = ?, revision = ?, op_id = ?,
             updated_at = ?, decided_at = ?
           WHERE id = ? AND revision = ?`,
        )
        .bind(
          r.status,
          r.source,
          r.original && JSON.stringify(r.original),
          r.current && JSON.stringify(r.current),
          JSON.stringify(r.uncertainFields),
          r.embeddedInstructions ? 1 : 0,
          JSON.stringify(r.checks),
          JSON.stringify(r.duplicates),
          normalizeVendor(r.current?.vendorName ?? null),
          normalizeInvoiceNumber(r.current?.invoiceNumber ?? null),
          countStatus(r.checks, 'failed'),
          r.duplicates.length,
          r.processingMs == null ? null : Math.round(r.processingMs),
          r.failureReason,
          r.revision,
          op,
          r.updatedAt,
          r.decidedAt,
          r.id,
          expectedRevision,
        ),
      ...events.map((e) => this.audit(e, op)),
    ]);
    if (update?.meta.changes !== 1) {
      throw new WorkflowError('conflict', 'This invoice changed while you were working. Reload it and try again.');
    }
  }

  async get(id: string): Promise<InvoiceRecord | null> {
    const row = await this.db.prepare(`SELECT ${COLUMNS} FROM invoices WHERE id = ?`).bind(id).first<Row>();
    return row && toRecord(row);
  }

  async list(limit = 500): Promise<InvoiceRecord[]> {
    const { results } = await this.db
      .prepare(`SELECT ${COLUMNS} FROM invoices ORDER BY created_at DESC LIMIT ?`)
      .bind(limit)
      .all<Row>();
    return results.map(toRecord);
  }

  async approved(): Promise<InvoiceRecord[]> {
    const { results } = await this.db.prepare(`SELECT ${COLUMNS} FROM invoices WHERE status = 'approved'`).all<Row>();
    return results.map(toRecord);
  }

  /** Narrow by indexed keys; shared/duplicates.ts makes the actual decision. */
  async candidates(id: string, sha256: string, data: InvoiceData | null): Promise<InvoiceRecord[]> {
    const vendor = normalizeVendor(data?.vendorName ?? null);
    const number = normalizeInvoiceNumber(data?.invoiceNumber ?? null);
    const { results } = await this.db
      .prepare(
        `SELECT ${COLUMNS} FROM invoices
         WHERE id <> ?1 AND (sha256 = ?2 OR (?3 <> '' AND vendor_key = ?3) OR (?4 <> '' AND number_key = ?4))
         ORDER BY (sha256 = ?2) DESC, (number_key = ?4) DESC, created_at DESC LIMIT 200`,
      )
      .bind(id, sha256, vendor, number)
      .all<Row>();
    return results.map(toRecord);
  }

  async history(invoiceId?: string, limit = 500): Promise<AuditEvent[]> {
    const statement = invoiceId
      ? this.db.prepare('SELECT * FROM audit_events WHERE invoice_id = ? ORDER BY seq DESC LIMIT ?').bind(invoiceId, limit)
      : this.db.prepare('SELECT * FROM audit_events ORDER BY seq DESC LIMIT ?').bind(limit);
    return (await statement.all<AuditRow>()).results.map(toEvent);
  }

  async document(id: string): Promise<Uint8Array | null> {
    const { results } = await this.db
      .prepare('SELECT data FROM document_chunks WHERE invoice_id = ? ORDER BY seq')
      .bind(id)
      .all<{ data: string }>();
    return results.length ? base64ToBytes(results.map((r) => r.data).join('')) : null;
  }

  async metrics(): Promise<Metrics> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(current_json) AS processed,
           COALESCE(SUM(status = 'approved'), 0) AS approved,
           COALESCE(SUM(status IN ('needs_review', 'extraction_failed')), 0) AS needsReview,
           COALESCE(SUM(duplicate_count > 0), 0) AS duplicates,
           COALESCE(SUM(current_json IS NOT NULL AND failed_checks > 0), 0) AS validationFailures,
           AVG(CASE WHEN current_json IS NOT NULL THEN processing_ms END) AS averageProcessingMs
         FROM invoices`,
      )
      .first<Metrics>();
    return row!;
  }

  async remove(record: InvoiceRecord, now: Date): Promise<void> {
    await this.db.batch([
      this.db
        .prepare('INSERT OR REPLACE INTO deletions (invoice_id, sha256, status, deleted_at) VALUES (?, ?, ?, ?)')
        .bind(record.id, record.sha256, record.status, now.toISOString()),
      this.db.prepare('DELETE FROM document_chunks WHERE invoice_id = ?').bind(record.id),
      this.db.prepare('DELETE FROM invoices WHERE id = ?').bind(record.id),
      this.db.prepare('DELETE FROM audit_events WHERE invoice_id = ?').bind(record.id),
    ]);
  }

  /**
   * Atomically reserve one AI call and its worst-case Neurons for today. False when either daily ceiling would be
   * passed. Written so that an unreadable limit (NaN) refuses the call.
   */
  async reserveExtraction(limits: { calls: number; neurons: number }, neurons: number, now: Date): Promise<boolean> {
    if (!(limits.calls >= 1) || !(neurons <= limits.neurons)) return false;
    const row = await this.db
      .prepare(
        `INSERT INTO ai_usage (day, calls, neurons) VALUES (?1, 1, ?3)
         ON CONFLICT (day) DO UPDATE SET calls = calls + 1, neurons = neurons + ?3
         WHERE calls < ?2 AND neurons + ?3 <= ?4 RETURNING calls`,
      )
      .bind(now.toISOString().slice(0, 10), limits.calls, neurons, limits.neurons)
      .first();
    return row != null;
  }

  /** Replace a reservation with what the call really used, rounded up. */
  async settleNeurons(reserved: number, used: number, reservedAt: Date): Promise<void> {
    if (reserved === used) return;
    await this.db
      .prepare('UPDATE ai_usage SET neurons = MAX(0, neurons + ?) WHERE day = ?')
      .bind(Math.ceil(used) - reserved, reservedAt.toISOString().slice(0, 10))
      .run();
  }

  /** Delete stored documents past retention. Extracted data and history remain until the owner deletes the invoice. */
  async purgeDocuments(cutoff: Date, now: Date): Promise<number> {
    const { results } = await this.db
      .prepare('SELECT id FROM invoices WHERE document_available = 1 AND created_at < ? LIMIT 100')
      .bind(cutoff.toISOString())
      .all<{ id: string }>();
    for (const { id } of results) {
      await this.db.batch([
        this.db.prepare('DELETE FROM document_chunks WHERE invoice_id = ?').bind(id),
        this.db.prepare('UPDATE invoices SET document_available = 0 WHERE id = ?').bind(id),
        this.db
          .prepare(
            `INSERT INTO audit_events (id, invoice_id, type, actor, at, summary) VALUES (?, ?, 'document_purged', 'system', ?, ?)`,
          )
          .bind(crypto.randomUUID(), id, now.toISOString(), 'Stored document deleted at the end of its retention period'),
      ]);
    }
    return results.length;
  }
}
