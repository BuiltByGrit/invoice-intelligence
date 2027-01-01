import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SAMPLES } from '../../samples/definitions';
import { csvCell, invoicesCsv, lineItemsCsv } from '../../shared/csv';
import { findDuplicates, normalizeInvoiceNumber, normalizeVendor } from '../../shared/duplicates';
import { checkFile, MAX_FILE_BYTES, safeFileName, sha256Hex } from '../../shared/files';
import { cleanText, normalizeExtraction } from '../../shared/schema';
import type { Extraction, InvoiceRecord } from '../../shared/types';
import { applyCorrections, computeMetrics, createRecord, decide, recordExtraction, recordFailure, WorkflowError } from '../../shared/workflow';

const actor = (minute = 0) => ({ name: 'owner' as const, now: new Date(Date.UTC(2026, 9, 1, 12, minute)) });
const good = SAMPLES[0]!.truth;
function processed(extraction: Extraction = good, sha = 'a', minute = 0, others: InvoiceRecord[] = []): InvoiceRecord {
  const { record } = createRecord({ name: `${sha}.pdf`, type: 'application/pdf', size: 1, sha256: sha }, actor(minute));
  return recordExtraction(record, extraction, 'test', 10, others, actor(minute).now).record;
}
const edit = (patch: object): Extraction => ({ ...good, data: { ...good.data, ...patch } });

describe('normalization', () => {
  it('treats vendor spelling variants alike', () => {
    const names = ['Maple Ridge Office Supply Ltd.', 'MAPLE RIDGE OFFICE SUPPLY', 'Maple-Ridge Office Supply, Inc'];
    expect(new Set(names.map(normalizeVendor)).size).toBe(1);
    expect(normalizeVendor('Café & Co.')).toBe('cafe and');
    expect(normalizeVendor('The Company')).not.toBe('');
  });
  it('treats invoice number variants alike without merging different ones', () => {
    expect(new Set(['INV-10482', '10482', 'Invoice 10482', 'inv 0010482'].map(normalizeInvoiceNumber))).toEqual(new Set(['10482']));
    expect(normalizeInvoiceNumber('10483')).not.toBe(normalizeInvoiceNumber('10482'));
    expect(normalizeInvoiceNumber('INVEST')).toBe('INVEST');
  });
});

describe('duplicate detection', () => {
  const first = processed(good, 'a', 0);
  it('calls an identical file exact', () => expect(findDuplicates(processed(good, 'a', 1), [first])[0]?.kind).toBe('exact'));
  it('calls the same invoice in another file potential', () => expect(findDuplicates(processed(good, 'b', 1), [first])[0]?.kind).toBe('potential'));
  it('matches on vendor, date and amount when the number is missing', () =>
    expect(findDuplicates(processed(edit({ invoiceNumber: null }), 'b', 1), [first])).toHaveLength(1));
  it('matches on number, date and amount when the vendor is missing', () =>
    expect(findDuplicates(processed(edit({ vendorName: null }), 'b', 1), [first])).toHaveLength(1));
  it('does not match two invoices that only share a vendor, or only a number', () => {
    expect(findDuplicates(processed(edit({ invoiceNumber: '9', total: '5.00' }), 'b', 1), [first])).toEqual([]);
    expect(findDuplicates(processed(edit({ vendorName: 'Another', total: '5.00' }), 'b', 1), [first])).toEqual([]);
  });
  it('never matches on missing values', () => {
    const blank = edit({ vendorName: null, invoiceNumber: null, invoiceDate: null, total: null });
    expect(findDuplicates(processed(blank, 'b', 1), [processed(blank, 'c', 0)])).toEqual([]);
  });
  it('flags the copy, not the original, unless the copy was already approved', () => {
    const copy = processed(good, 'a', 1);
    expect(findDuplicates(first, [copy])).toEqual([]);
    expect(findDuplicates(first, [{ ...copy, status: 'approved' }])).toHaveLength(1);
  });
});

describe('human decisions', () => {
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return (e as WorkflowError).code;
    }
    return 'allowed';
  };
  it('never approves on extraction alone', () => expect(processed().status).toBe('needs_review'));
  it('approves a clean invoice without a reason', () => expect(decide(processed(), 'approve', '', [], actor(1)).record.status).toBe('approved'));
  it('requires a reason to approve a failed check, and records it', () => {
    const bad = processed(edit({ total: '1.00' }));
    expect(code(() => decide(bad, 'approve', '  ', [], actor(1)))).toBe('reason_required');
    const { record, events } = decide(bad, 'approve', 'Vendor confirmed', [], actor(1));
    expect(record.status).toBe('approved');
    expect(events[0]).toMatchObject({ note: 'Vendor confirmed', actor: 'owner' });
    expect(events[0]!.summary).toContain('Invoice total failed');
  });
  it('requires a reason to approve a duplicate, even if the stored result is stale', () => {
    const first = processed(good, 'a', 0);
    const copy = processed(good, 'a', 1, []);
    expect(copy.duplicates).toEqual([]);
    expect(code(() => decide(copy, 'approve', '', [first], actor(2)))).toBe('reason_required');
  });
  it.each([{ vendorName: null }, { currency: null }, { total: null }, { total: 'about 50' }])('blocks approval with %j whatever the reason', (patch) =>
    expect(code(() => decide(processed(edit(patch)), 'approve', 'please', [], actor(1)))).toBe('blocked'));
  it('requires a reason to reject and to reopen', () => {
    expect(code(() => decide(processed(), 'reject', '', [], actor(1)))).toBe('reason_required');
    const rejected = decide(processed(), 'reject', 'Not ours', [], actor(1)).record;
    expect(rejected.status).toBe('rejected');
    expect(code(() => decide(rejected, 'reopen', '', [], actor(2)))).toBe('reason_required');
    expect(decide(rejected, 'reopen', 'Mistake', [], actor(2)).record.status).toBe('needs_review');
  });
  it('locks decided invoices', () => {
    const approved = decide(processed(), 'approve', '', [], actor(1)).record;
    expect(code(() => decide(approved, 'approve', '', [], actor(2)))).toBe('invalid_state');
    expect(code(() => decide(approved, 'reject', 'x', [], actor(2)))).toBe('invalid_state');
    expect(code(() => applyCorrections(approved, good.data, [], [], actor(2)))).toBe('invalid_state');
  });
});

describe('corrections', () => {
  it('records original and corrected values and re-runs the checks', () => {
    const wrong = processed(edit({ total: '862.37' }));
    expect(wrong.checks.find((c) => c.id === 'total')?.status).toBe('failed');
    const { record, events } = applyCorrections(wrong, { ...wrong.current!, total: '$826.37' }, [], [], actor(1));
    expect(record.checks.find((c) => c.id === 'total')?.status).toBe('passed');
    expect(events.map((e) => e.type)).toEqual(['corrected', 'revalidated']);
    expect(events[0]!.changes).toEqual([{ field: 'total', from: '862.37', to: '826.37' }]);
    expect(record.original!.total).toBe('862.37');
  });
  it('clears uncertainty only for fields the reviewer changed or confirmed', () => {
    const r = processed({ ...good, uncertainFields: ['total', 'poNumber', 'dueDate'] });
    const { record, events } = applyCorrections(r, { ...r.current!, poNumber: 'PO-1' }, ['total'], [], actor(1));
    expect(record.uncertainFields).toEqual(['dueDate']);
    expect(events.map((e) => e.type)).toEqual(['corrected', 'confirmed', 'revalidated']);
  });
  it('writes nothing when nothing changed', () => expect(applyCorrections(processed(), good.data, [], [], actor(1)).events).toEqual([]));
  it('allows manual entry after a failed extraction', () => {
    const { record } = createRecord({ name: 'a', type: 'image/png', size: 1, sha256: 'a' }, actor());
    const failed = recordFailure(record, 'Timeout', [], actor().now).record;
    const { record: manual } = applyCorrections(failed, good.data, [], [], actor(1));
    expect(manual).toMatchObject({ status: 'needs_review', source: 'manual entry', original: null });
  });
});

it('computes metrics from records', () => {
  const a = processed(good, 'a', 0);
  const b = processed(edit({ total: '1.00' }), 'a', 1, [a]);
  const failed = recordFailure(createRecord({ name: 'c', type: 'image/png', size: 1, sha256: 'c' }, actor()).record, 'x', [], actor().now).record;
  expect(computeMetrics([decide(a, 'approve', '', [], actor(2)).record, b, failed])).toEqual({
    processed: 2, approved: 1, needsReview: 2, duplicates: 1, validationFailures: 1, averageProcessingMs: 10,
  });
  expect(computeMetrics([]).averageProcessingMs).toBeNull();
});

describe('CSV export', () => {
  it('neutralizes formulas from documents and quotes separators', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('@x')).toBe("'@x");
    expect(csvCell('-5.00', true)).toBe('-5.00');
    expect(csvCell('-5.00')).toBe("'-5.00");
    expect(csvCell('=1', true)).toBe("'=1");
    expect(csvCell('a,b')).toBe('"a,b"');
  });
  it('contains approved invoices only', () => {
    const approved = decide(processed(), 'approve', '', [], actor(1)).record;
    const csv = invoicesCsv([approved, processed(edit({ vendorName: 'Pending' }), 'b')]);
    expect(csv.trim().split('\r\n')).toHaveLength(2);
    expect(csv).toContain('731.30,,,,95.07,,,,95.07,826.37');
    expect(csv).not.toContain('Pending');
    expect(lineItemsCsv([approved]).trim().split('\r\n')).toHaveLength(4);
  });
});

describe('uploads', () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  it('accepts each sample by content', () => {
    for (const s of SAMPLES) expect(checkFile(new Uint8Array(readFileSync(`public/samples/${s.file}`))).ok).toBe(true);
  });
  it.each([
    ['empty', bytes(), 400],
    ['HTML', new TextEncoder().encode('<html><script>'), 415],
    ['GIF', new TextEncoder().encode('GIF89a....'), 415],
    ['truncated PDF', new TextEncoder().encode('%PDF-1.7 cut off'), 400],
    ['truncated JPG', bytes(0xff, 0xd8, 0xff, 0xe0), 400],
    ['oversized', new Uint8Array(MAX_FILE_BYTES + 1), 413],
  ])('refuses %s', (_, input, status) => expect(checkFile(input)).toMatchObject({ ok: false, status }));
  it('makes file names safe', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('C:\\a\\b.pdf')).toBe('b.pdf');
    expect(safeFileName('a\u202efdp.exe"<x>')).toBe('afdp.exex');
    expect(safeFileName('')).toBe('invoice');
  });
  it('fingerprints content', async () =>
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
});

it('normalizes provider output without inventing values', () => {
  expect(cleanText(' N/A ')).toBeNull();
  expect(cleanText('a\u202eb\u0000\n c')).toBe('ab c');
  const raw = { ...good.data, total: '1 234,56 $', discount: '-10', subtotal: 'illegible', dueDate: 'unknown', uncertainFields: ['lineItems[0].quantity', '__proto__', 'a b'], embeddedInstructions: false };
  const { data, uncertainFields } = normalizeExtraction(raw);
  expect(data).toMatchObject({ total: '1234.56', discount: '10.00', subtotal: 'illegible', dueDate: null });
  expect(uncertainFields).toEqual(['lineItems.0.quantity']);
});

it.each([
  ['9,975 %', '9.975'],
  ['9.975%', '9.975'],
  ['5 %', '5'],
  ['13,0 %', '13'],
])('reads the tax rate %s as %s', (printed, expected) => {
  const tax = { type: 'QST' as const, ratePercent: printed, taxableAmount: null, amount: '1,234' };
  const { data } = normalizeExtraction({
    vendorName: null, vendorAddress: null, invoiceNumber: null, invoiceDate: null, dueDate: null, currency: null, currencyMentions: [],
    poNumber: null, lineItems: [], subtotal: null, discount: null, shipping: null, taxes: [tax], taxNote: null, total: null,
    uncertainFields: [], embeddedInstructions: false,
  });
  expect(data.taxes[0]).toMatchObject({ ratePercent: expected, amount: '1234.00' });
});
