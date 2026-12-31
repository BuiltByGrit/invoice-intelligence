import { centsToDecimal, toCents } from './money';
import type { InvoiceRecord } from './types';

/**
 * RFC 4180 quoting, plus protection against spreadsheet formula injection: text taken from a
 * document must not run as a formula when the file is opened in Excel or Google Sheets.
 */
export function csvCell(value: string | null | undefined, numeric = false): string {
  let s = value ?? '';
  if (!(numeric && /^-?\d+(\.\d+)?$/.test(s)) && /^\s*[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const toCsv = (rows: string[][]) => `\ufeff${rows.map((r) => r.join(',')).join('\r\n')}\r\n`;
const approvedOnly = (records: InvoiceRecord[]) =>
  records
    .filter((r) => r.status === 'approved' && r.current)
    .sort((a, b) => (a.decidedAt ?? '').localeCompare(b.decidedAt ?? ''));

const INVOICE_COLUMNS = [
  'invoice_id', 'vendor_name', 'vendor_address', 'invoice_number', 'invoice_date', 'due_date', 'po_number', 'currency',
  'subtotal', 'discount', 'shipping', 'gst', 'hst', 'pst', 'qst', 'other_tax', 'tax_total', 'total', 'approved_at',
  'source_file',
];

export function invoicesCsv(records: InvoiceRecord[]): string {
  return toCsv([
    INVOICE_COLUMNS,
    ...approvedOnly(records).map((r) => {
      const d = r.current!;
      const tax = (type?: string) => {
        const lines = d.taxes.filter((t) => !type || t.type === type);
        return lines.length ? centsToDecimal(lines.reduce((s, t) => s + (toCents(t.amount) ?? 0n), 0n)) : '';
      };
      const text = [r.id, d.vendorName, d.vendorAddress, d.invoiceNumber, d.invoiceDate, d.dueDate, d.poNumber, d.currency];
      const numbers = [d.subtotal, d.discount, d.shipping, tax('GST'), tax('HST'), tax('PST'), tax('QST'), tax('OTHER'), tax(), d.total];
      return [...text.map((v) => csvCell(v)), ...numbers.map((v) => csvCell(v, true)), csvCell(r.decidedAt), csvCell(r.fileName)];
    }),
  ]);
}

export function lineItemsCsv(records: InvoiceRecord[]): string {
  return toCsv([
    ['invoice_id', 'vendor_name', 'invoice_number', 'line', 'description', 'quantity', 'unit_price', 'line_total', 'currency'],
    ...approvedOnly(records).flatMap((r) =>
      r.current!.lineItems.map((l, i) => [
        csvCell(r.id),
        csvCell(r.current!.vendorName),
        csvCell(r.current!.invoiceNumber),
        String(i + 1),
        csvCell(l.description),
        csvCell(l.quantity, true),
        csvCell(l.unitPrice, true),
        csvCell(l.total, true),
        csvCell(r.current!.currency),
      ]),
    ),
  ]);
}
