import { describe, expect, it } from 'vitest';
import type { InvoiceData, TaxLine } from '../../shared/types';
import { TOLERANCE, validateInvoice } from '../../shared/validation';
import { emptyInvoice } from '../../shared/workflow';

const now = new Date('2026-10-01T12:00:00Z');
const hst = (amount: string | null, ratePercent: string | null = '13'): TaxLine => ({ type: 'HST', ratePercent, taxableAmount: null, amount });
const base = (patch: Partial<InvoiceData> = {}): InvoiceData => ({
  ...emptyInvoice(),
  vendorName: 'Vendor',
  vendorAddress: 'Toronto, ON',
  invoiceNumber: '1',
  invoiceDate: '2026-09-01',
  dueDate: '2026-10-01',
  currency: 'CAD',
  lineItems: [{ description: 'Item', quantity: '2', unitPrice: '50.00', total: '100.00' }],
  subtotal: '100.00',
  taxes: [hst('13.00')],
  total: '113.00',
  ...patch,
});
const check = (id: string, patch: Partial<InvoiceData>, context = {}) =>
  validateInvoice(base(patch), { now, ...context }).find((c) => c.id === id)!;
const status = (id: string, patch: Partial<InvoiceData>, context = {}) => check(id, patch, context).status;

it('passes a correct Ontario invoice on every check', () => {
  expect(validateInvoice(base(), { now }).filter((c) => c.status !== 'passed')).toEqual([]);
});

it('explains every result', () => {
  for (const data of [base(), emptyInvoice()]) for (const c of validateInvoice(data, { now })) expect(c.explanation).toMatch(/\w.*[.]$/);
});

describe('required fields', () => {
  it.each(['vendorName', 'invoiceNumber', 'invoiceDate', 'currency', 'total'] as const)('fails without %s', (field) => {
    const c = check('required', { [field]: null });
    expect(c.status).toBe('failed');
    expect(c.fields).toEqual([field]);
  });
  it('only warns about a missing due date', () => expect(status('recommended', { dueDate: null })).toBe('warning'));
});

describe('dates', () => {
  it.each(['2026-02-30', '2026-13-01', '03/04/2026', 'tomorrow'])('fails %s', (invoiceDate) => expect(status('dates', { invoiceDate })).toBe('failed'));
  it('accepts a leap day', () => expect(status('dates', { invoiceDate: '2024-02-29' })).toBe('passed'));
  it('fails a due date before the invoice date', () => expect(status('dates', { dueDate: '2026-08-31' })).toBe('failed'));
  it('warns about a future invoice date', () => expect(status('dates', { invoiceDate: '2026-11-01', dueDate: null })).toBe('warning'));
});

describe('currency', () => {
  it('fails when the document names another currency', () => expect(status('currency', { currencyMentions: ['CAD', 'USD'] })).toBe('failed'));
  it('fails an unknown code', () => expect(status('currency', { currency: 'XYZ' })).toBe('failed'));
  it('questions Canadian tax on a foreign-currency invoice', () => expect(status('currency', { currency: 'USD' })).toBe('warning'));
});

describe('line arithmetic', () => {
  const lines = (total: string | null) => ({ lineItems: [{ description: 'x', quantity: '3', unitPrice: '33.335', total }] });
  it('accepts one cent of rounding and no more', () => {
    expect(status('line-math', lines('100.01'))).toBe('passed');
    expect(status('line-math', lines('100.00'))).toBe('passed');
    expect(status('line-math', lines('99.99'))).toBe('failed');
  });
  it('warns when a line cannot be checked', () => expect(status('line-math', lines(null))).toBe('warning'));
  it('warns when there are no lines', () => expect(status('line-math', { lineItems: [] })).toBe('warning'));
  it('flags text where a number belongs', () => {
    const c = check('amounts', lines('call us'));
    expect(c.status).toBe('failed');
    expect(c.fields).toEqual(['lineItems.0.total']);
  });
});

describe('subtotal', () => {
  it('fails when lines do not add up', () => expect(status('subtotal', { subtotal: '110.00' })).toBe('failed'));
  it('warns when no subtotal is stated', () => expect(status('subtotal', { subtotal: null })).toBe('warning'));
  it('caps the tolerance so that errors cannot hide in long invoices', () => {
    expect(TOLERANCE.sum(1)).toBe(1n);
    expect(TOLERANCE.sum(3)).toBe(3n);
    expect(TOLERANCE.sum(300)).toBe(5n);
  });
});

describe('discount and shipping', () => {
  it('includes both in the taxable amount and the total', () => {
    const patch = { discount: '10.00', shipping: '20.00', taxes: [hst('14.30')], total: '124.30' };
    expect(validateInvoice(base(patch), { now }).filter((c) => c.status !== 'passed')).toEqual([]);
  });
  it('fails a discount larger than the subtotal', () => expect(status('adjustments', { discount: '150.00' })).toBe('failed'));
  it('fails a negative shipping charge', () => expect(status('adjustments', { shipping: '-5.00' })).toBe('failed'));
});

describe('sales tax', () => {
  const taxes = (...t: [TaxLine['type'], string | null, string | null][]) => ({
    taxes: t.map(([type, ratePercent, amount]) => ({ type, ratePercent, amount, taxableAmount: null })),
  });
  it('accepts component taxes in other provinces', () => {
    expect(status('tax', taxes(['GST', '5', '5.00'], ['PST', '7', '7.00']))).toBe('passed');
    expect(status('tax', taxes(['GST', '5', '5.00'], ['QST', '9.975', '9.98']))).toBe('passed');
    expect(status('tax', taxes(['GST', '5', '5.00']))).toBe('passed');
    expect(status('tax', taxes(['HST', '15', '15.00']))).toBe('passed');
  });
  it('fails tax that does not match its stated rate', () => expect(status('tax', { taxes: [hst('15.00')] })).toBe('failed'));
  it('fails HST combined with GST', () => expect(status('tax', taxes(['HST', '13', '13.00'], ['GST', '5', '5.00']))).toBe('failed'));
  it('questions a rate that is not used in Canada', () => expect(status('tax', { taxes: [hst('12.00', '12')] })).toBe('warning'));
  it('accepts no tax only when the invoice says why', () => {
    expect(status('tax', { taxes: [], taxNote: 'Zero-rated' })).toBe('passed');
    expect(status('tax', { taxes: [] })).toBe('warning');
  });
  it('infers a standard rate when none is printed', () => {
    expect(status('tax', { taxes: [hst('13.00', null)] })).toBe('passed');
    expect(status('tax', { taxes: [hst('11.00', null)] })).toBe('warning');
  });
  it('names the base when tax excludes shipping, for the reviewer to judge', () => {
    const c = check('tax', { shipping: '20.00', taxes: [hst('13.00')] });
    expect(c.status).toBe('warning');
    expect(c.explanation).toContain('excluding shipping');
  });
  it('uses a printed taxable base for mixed supplies, but not one above the amount charged', () => {
    const tax = (taxableAmount: string, amount: string) => ({ taxes: [{ ...hst(amount), taxableAmount }] });
    expect(status('tax', tax('40.00', '5.20'))).toBe('passed');
    expect(status('tax', tax('500.00', '65.00'))).toBe('failed');
  });
});

describe('invoice total', () => {
  it('accepts cash rounding and nothing larger', () => {
    expect(status('total', { total: '113.02' })).toBe('passed');
    expect(status('total', { total: '113.03' })).toBe('failed');
  });
  it('asks about credit notes', () => {
    const credit = { lineItems: [{ description: 'Return', quantity: '-2', unitPrice: '50.00', total: '-100.00' }], subtotal: '-100.00', taxes: [hst('-13.00')], total: '-113.00' };
    expect(status('total', credit)).toBe('warning');
    expect(status('tax', credit)).toBe('passed');
  });
  it('does not claim to verify a total without its parts', () => expect(status('total', { subtotal: null, lineItems: [] })).toBe('warning'));
});

it('reports uncertain fields and embedded instructions', () => {
  expect(status('document', {}, { uncertainFields: ['total'] })).toBe('warning');
  expect(status('document', {}, { embeddedInstructions: true })).toBe('warning');
});
