import { findDuplicates, type DuplicateCandidate } from './duplicates';
import { normalizeData } from './schema';
import type { AuditEvent, AuditType, Extraction, FieldChange, InvoiceData, InvoiceRecord, Metrics } from './types';
import { countStatus, validateInvoice } from './validation';

/**
 * Every state change, as pure functions. The Worker (private workspace) and the browser
 * (public demonstration) both run exactly this code; only storage differs.
 */
export interface Change {
  record: InvoiceRecord;
  events: AuditEvent[];
}
export interface Actor {
  name: AuditEvent['actor'];
  now: Date;
}

export class WorkflowError extends Error {
  constructor(
    readonly code: 'invalid_state' | 'blocked' | 'reason_required' | 'conflict',
    message: string,
  ) {
    super(message);
    this.name = 'WorkflowError';
  }
}

export const emptyInvoice = (): InvoiceData => ({
  vendorName: null,
  vendorAddress: null,
  invoiceNumber: null,
  invoiceDate: null,
  dueDate: null,
  currency: null,
  poNumber: null,
  lineItems: [],
  subtotal: null,
  discount: null,
  shipping: null,
  taxes: [],
  taxNote: null,
  total: null,
  currencyMentions: [],
});

const event = (
  invoiceId: string,
  type: AuditType,
  actor: Actor,
  summary: string,
  extra: Partial<Pick<AuditEvent, 'note' | 'changes'>> = {},
): AuditEvent => ({
  id: crypto.randomUUID(),
  invoiceId,
  type,
  actor: actor.name,
  at: actor.now.toISOString(),
  summary,
  note: extra.note ?? null,
  changes: extra.changes ?? [],
});

const next = (record: InvoiceRecord, now: Date, patch: Partial<InvoiceRecord>): InvoiceRecord => ({
  ...record,
  ...patch,
  revision: record.revision + 1,
  updatedAt: now.toISOString(),
});

export function createRecord(
  file: { name: string; type: string; size: number; sha256: string },
  actor: Actor,
  id: string = crypto.randomUUID(),
): Change {
  const at = actor.now.toISOString();
  const record: InvoiceRecord = {
    id,
    fileName: file.name,
    mimeType: file.type,
    fileSize: file.size,
    sha256: file.sha256,
    status: 'uploaded',
    source: null,
    original: null,
    current: null,
    uncertainFields: [],
    embeddedInstructions: false,
    checks: [],
    duplicates: [],
    processingMs: null,
    failureReason: null,
    documentAvailable: true,
    revision: 1,
    createdAt: at,
    updatedAt: at,
    decidedAt: null,
  };
  return {
    record,
    events: [event(id, 'uploaded', actor, `Received ${file.name}`, { note: `SHA-256 ${file.sha256}` })],
  };
}

/** Recompute checks and duplicate matches from current values. Never trusts stored results. */
export function evaluate(record: InvoiceRecord, others: DuplicateCandidate[], now: Date): InvoiceRecord {
  if (!record.current) return { ...record, duplicates: findDuplicates(record, others) };
  return {
    ...record,
    checks: validateInvoice(record.current, {
      now,
      uncertainFields: record.uncertainFields,
      embeddedInstructions: record.embeddedInstructions,
    }),
    duplicates: findDuplicates(record, others),
  };
}

const outcome = (r: InvoiceRecord) => {
  const failed = countStatus(r.checks, 'failed');
  const warnings = countStatus(r.checks, 'warning');
  const parts = [`${countStatus(r.checks, 'passed')} passed`, `${warnings} warning${warnings === 1 ? '' : 's'}`, `${failed} failed`];
  const exact = r.duplicates.filter((d) => d.kind === 'exact').length;
  const potential = r.duplicates.length - exact;
  if (exact) parts.push(`${exact} exact duplicate${exact > 1 ? 's' : ''}`);
  if (potential) parts.push(`${potential} potential duplicate${potential > 1 ? 's' : ''}`);
  return parts.join(', ');
};

export function recordExtraction(
  record: InvoiceRecord,
  extraction: Extraction,
  source: string,
  processingMs: number,
  others: DuplicateCandidate[],
  now: Date,
): Change {
  const updated = evaluate(
    next(record, now, {
      status: 'needs_review',
      source,
      original: extraction.data,
      current: extraction.data,
      uncertainFields: extraction.uncertainFields,
      embeddedInstructions: extraction.embeddedInstructions,
      processingMs,
      failureReason: null,
    }),
    others,
    now,
  );
  return {
    record: updated,
    events: [event(record.id, 'extracted', { name: 'system', now }, `Extracted and checked: ${outcome(updated)}`, { note: `Source ${source}` })],
  };
}

export function recordFailure(record: InvoiceRecord, reason: string, others: DuplicateCandidate[], now: Date): Change {
  return {
    record: evaluate(next(record, now, { status: 'extraction_failed', failureReason: reason }), others, now),
    events: [event(record.id, 'extraction_failed', { name: 'system', now }, reason)],
  };
}

const flatten = (data: InvoiceData | null): Map<string, string> => {
  const out = new Map<string, string>();
  const walk = (value: unknown, path: string) => {
    if (value == null) return;
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}.${i}`));
    else if (typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k);
    else out.set(path, String(value));
  };
  walk(data, '');
  return out;
};

export function diffInvoice(before: InvoiceData | null, after: InvoiceData): FieldChange[] {
  const a = flatten(before);
  const b = flatten(after);
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((k) => a.get(k) !== b.get(k))
    .map((field) => ({ field, from: a.get(field) ?? null, to: b.get(field) ?? null }));
}

/**
 * Apply reviewer corrections, then re-run every check. `confirmed` lists uncertain fields the
 * reviewer checked against the document without changing them.
 */
export function applyCorrections(
  record: InvoiceRecord,
  input: InvoiceData,
  confirmed: string[],
  others: DuplicateCandidate[],
  actor: Actor,
): Change {
  if (record.status !== 'needs_review' && record.status !== 'extraction_failed') {
    throw new WorkflowError('invalid_state', 'Only an invoice awaiting review can be edited. Reopen it first.');
  }
  const data = normalizeData(input);
  const changes = diffInvoice(record.current, data);
  const changed = new Set(changes.map((c) => c.field));
  const accepted = record.uncertainFields.filter((f) => confirmed.includes(f) && !changed.has(f));
  if (!changes.length && !accepted.length) return { record, events: [] };
  const touched = (f: string) => changed.has(f) || accepted.includes(f) || [...changed].some((c) => c.startsWith(`${f}.`));
  const updated = evaluate(
    next(record, actor.now, {
      status: 'needs_review',
      source: record.source ?? 'manual entry',
      current: data,
      uncertainFields: record.uncertainFields.filter((f) => !touched(f)),
      failureReason: null,
    }),
    others,
    actor.now,
  );
  const events: AuditEvent[] = [];
  if (changes.length) {
    events.push(event(record.id, 'corrected', actor, `Corrected ${changes.length} field${changes.length > 1 ? 's' : ''}`, { changes }));
  }
  if (accepted.length) {
    events.push(event(record.id, 'confirmed', actor, `Confirmed ${accepted.length} uncertain field${accepted.length > 1 ? 's' : ''}`, { note: accepted.join(', ') }));
  }
  events.push(event(record.id, 'revalidated', { name: 'system', now: actor.now }, `Checks re-run: ${outcome(updated)}`));
  return { record: updated, events };
}

/** What stands between this invoice and approval. */
export function approvalGate(record: InvoiceRecord): { blockers: string[]; exceptions: string[] } {
  const blockers: string[] = [];
  const exceptions: string[] = [];
  const d = record.current;
  if (!d) blockers.push('No invoice information has been entered.');
  else {
    if (!d.vendorName) blockers.push('Enter the vendor name.');
    if (!d.currency) blockers.push('Enter the currency.');
    if (!d.total || !/^-?\d+(\.\d{1,2})?$/.test(d.total)) blockers.push('Enter a valid invoice total.');
  }
  for (const c of record.checks) if (c.status === 'failed') exceptions.push(`${c.label} failed`);
  for (const m of record.duplicates) {
    exceptions.push(`${m.kind === 'exact' ? 'Exact' : 'Potential'} duplicate of ${m.invoiceNumber ?? m.fileName}`);
  }
  return { blockers, exceptions };
}

export type Decision = 'approve' | 'reject' | 'reopen';

export function decide(
  current: InvoiceRecord,
  decision: Decision,
  reason: string,
  others: DuplicateCandidate[],
  actor: Actor,
): Change {
  const note = reason.trim().slice(0, 1000) || null;
  if (decision === 'reopen') {
    if (current.status !== 'approved' && current.status !== 'rejected') {
      throw new WorkflowError('invalid_state', 'Only an approved or rejected invoice can be reopened.');
    }
    if (!note) throw new WorkflowError('reason_required', 'Give a reason for reopening this invoice.');
    return {
      record: evaluate(next(current, actor.now, { status: 'needs_review', decidedAt: null }), others, actor.now),
      events: [event(current.id, 'reopened', actor, `Reopened after being ${current.status}`, { note })],
    };
  }
  if (current.status !== 'needs_review' && !(decision === 'reject' && current.status === 'extraction_failed')) {
    throw new WorkflowError('invalid_state', 'This invoice is not awaiting review.');
  }
  const record = evaluate(current, others, actor.now);
  const at = actor.now.toISOString();
  if (decision === 'reject') {
    if (!note) throw new WorkflowError('reason_required', 'Give a reason for rejecting this invoice.');
    return {
      record: next(record, actor.now, { status: 'rejected', decidedAt: at }),
      events: [event(record.id, 'rejected', actor, 'Rejected', { note })],
    };
  }
  const gate = approvalGate(record);
  if (gate.blockers.length) throw new WorkflowError('blocked', gate.blockers.join(' '));
  if (gate.exceptions.length && !note) {
    throw new WorkflowError('reason_required', `Explain why this can be approved despite: ${gate.exceptions.join('; ')}.`);
  }
  return {
    record: next(record, actor.now, { status: 'approved', decidedAt: at }),
    events: [
      event(record.id, 'approved', actor, gate.exceptions.length ? `Approved with exceptions: ${gate.exceptions.join('; ')}` : 'Approved', { note }),
    ],
  };
}

export function computeMetrics(records: InvoiceRecord[]): Metrics {
  const processed = records.filter((r) => r.current != null);
  const timed = processed.filter((r) => r.processingMs != null);
  return {
    processed: processed.length,
    approved: records.filter((r) => r.status === 'approved').length,
    needsReview: records.filter((r) => r.status === 'needs_review' || r.status === 'extraction_failed').length,
    duplicates: records.filter((r) => r.duplicates.length > 0).length,
    validationFailures: processed.filter((r) => countStatus(r.checks, 'failed') > 0).length,
    averageProcessingMs: timed.length ? timed.reduce((s, r) => s + r.processingMs!, 0) / timed.length : null,
  };
}
