import { toCents } from './money';
import type { DuplicateMatch, InvoiceRecord } from './types';

const LEGAL_SUFFIX = /\b(incorporated|inc|limited|ltd|ltee|corporation|corp|company|co|llc|llp|lp|enr)\b/g;

export function normalizeVendor(name: string | null): string {
  if (!name) return '';
  const base = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return base.replace(LEGAL_SUFFIX, '').replace(/\s+/g, ' ').trim() || base;
}

export function normalizeInvoiceNumber(value: string | null): string {
  if (!value) return '';
  const base = value.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return base.replace(/^(INVOICE|INV|FACTURE)(?=\d)/, '').replace(/^0+(?=\d)/, '') || base;
}

export type DuplicateCandidate = Pick<
  InvoiceRecord,
  'id' | 'fileName' | 'sha256' | 'status' | 'current' | 'createdAt'
>;

/**
 * Exact: the same file, byte for byte.
 * Potential: a different file whose identifying details agree. Always left to the reviewer.
 * An invoice is compared with those received before it, plus any later one already approved,
 * so the original is not flagged merely because a copy arrived afterwards.
 */
export function findDuplicates(record: DuplicateCandidate, others: DuplicateCandidate[]): DuplicateMatch[] {
  const matches: DuplicateMatch[] = [];
  const a = record.current;
  for (const other of others) {
    if (other.id === record.id) continue;
    const earlier = other.createdAt < record.createdAt || (other.createdAt === record.createdAt && other.id < record.id);
    if (!earlier && other.status !== 'approved') continue;
    const b = other.current;
    const sameFile = other.sha256 === record.sha256;
    const reasons: string[] = [];
    let potential = false;
    if (sameFile) reasons.push('Identical file contents');
    if (a && b) {
      const vendor = normalizeVendor(a.vendorName);
      const number = normalizeInvoiceNumber(a.invoiceNumber);
      const sameVendor = vendor !== '' && vendor === normalizeVendor(b.vendorName);
      const sameNumber = number !== '' && number === normalizeInvoiceNumber(b.invoiceNumber);
      const sameDate = a.invoiceDate != null && a.invoiceDate === b.invoiceDate;
      const total = toCents(a.total);
      const sameTotal = total != null && total === toCents(b.total) && a.currency === b.currency;
      potential =
        (sameVendor && sameNumber) || // primary indicator
        (sameVendor && sameDate && sameTotal) || // re-issued under another number, or number missing
        (sameNumber && sameDate && sameTotal); // vendor missing or misread
      if (sameVendor) reasons.push('Same vendor');
      if (sameNumber) reasons.push('Same invoice number');
      if (sameDate) reasons.push('Same invoice date');
      if (sameTotal) reasons.push('Same total');
    }
    if (!sameFile && !potential) continue;
    matches.push({
      invoiceId: other.id,
      kind: sameFile ? 'exact' : 'potential',
      reasons,
      fileName: other.fileName,
      vendorName: b?.vendorName ?? null,
      invoiceNumber: b?.invoiceNumber ?? null,
      invoiceDate: b?.invoiceDate ?? null,
      total: b?.total ?? null,
      currency: b?.currency ?? null,
      status: other.status,
    });
  }
  return matches.sort((x, y) => (x.kind === y.kind ? 0 : x.kind === 'exact' ? -1 : 1));
}
