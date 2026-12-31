import { absBig, centsToDecimal, formatMoney, multiplyToCents, percentOfCents, toCents, toFine } from './money';
import type { CheckResult, CheckStatus, Extraction, InvoiceData, TaxLine } from './types';

/**
 * Documented rounding tolerance, in cents. Differences inside it pass and are disclosed.
 *  - line:  each quantity × unit price is rounded once, so it may differ by 1 cent.
 *  - sums:  every rounded line can contribute 1 cent, capped at 5 so errors cannot hide in long invoices.
 *  - total: 2 cents, which also covers Canadian cash rounding to the nearest 5 cents.
 */
export const TOLERANCE = {
  line: 1n,
  sum: (lines: number) => BigInt(Math.min(Math.max(lines, 1), 5)),
  total: 2n,
} as const;

/** Combined or component rates in force in Canada, as percentages. Used to question, never to overwrite. */
export const CANADIAN_RATES: Record<Exclude<TaxLine['type'], 'OTHER'>, string[]> = {
  GST: ['5'],
  HST: ['13', '14', '15'], // ON 13, NS 14 (from 2025-04-01), NB/NL/PE 15 (and NS before then)
  PST: ['6', '7'], // SK 6, BC and MB 7
  QST: ['9.975'],
};

const CURRENCIES = new Set(
  'CAD USD EUR GBP AUD NZD JPY CHF CNY HKD SGD INR MXN SEK NOK DKK PLN BRL ZAR AED KRW'.split(' '),
);

const REQUIRED: [keyof InvoiceData, string][] = [
  ['vendorName', 'vendor name'],
  ['invoiceNumber', 'invoice number'],
  ['invoiceDate', 'invoice date'],
  ['currency', 'currency'],
  ['total', 'invoice total'],
];

export function parseIsoDate(value: string | null): Date | null {
  const m = value && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

const list = (items: string[]) =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

export interface ValidationContext {
  /** Injected so that results are reproducible. */
  now: Date;
  uncertainFields?: Extraction['uncertainFields'];
  embeddedInstructions?: boolean;
}

export function validateInvoice(data: InvoiceData, context: ValidationContext): CheckResult[] {
  const checks: CheckResult[] = [];
  const add = (id: string, label: string, status: CheckStatus, explanation: string, fields: string[] = []) =>
    checks.push({ id, label, status, explanation, fields });
  const money = (cents: bigint) => formatMoney(cents);

  // 1. Required and recommended fields
  const missing = REQUIRED.filter(([key]) => data[key] == null);
  if (missing.length) {
    add('required', 'Required fields', 'failed', `Missing ${list(missing.map((m) => m[1]))}. Enter it from the document or confirm it with the vendor.`, missing.map((m) => m[0]));
  } else {
    add('required', 'Required fields', 'passed', 'Vendor, invoice number, date, currency and total are present.');
  }
  const absent = ([['vendorAddress', 'vendor address'], ['dueDate', 'payment due date']] as const).filter(([key]) => data[key] == null);
  if (absent.length) {
    add('recommended', 'Supporting details', 'warning', `No ${list(absent.map((a) => a[1]))} was found on the document.`, absent.map((a) => a[0]));
  } else {
    add('recommended', 'Supporting details', 'passed', 'Vendor address and payment due date are present.');
  }

  // 2. Dates
  const issued = parseIsoDate(data.invoiceDate);
  const due = parseIsoDate(data.dueDate);
  if ((data.invoiceDate && !issued) || (data.dueDate && !due)) {
    const bad = [data.invoiceDate && !issued ? 'invoiceDate' : '', data.dueDate && !due ? 'dueDate' : ''].filter(Boolean);
    add('dates', 'Dates', 'failed', `${list(bad.map((b) => `"${data[b as 'dueDate']}"`))} is not a valid calendar date in YYYY-MM-DD form.`, bad);
  } else if (!issued) {
    add('dates', 'Dates', 'warning', 'The invoice date is missing, so the payment terms cannot be checked.', ['invoiceDate']);
  } else if (due && due < issued) {
    add('dates', 'Dates', 'failed', `The due date ${data.dueDate} is before the invoice date ${data.invoiceDate}.`, ['invoiceDate', 'dueDate']);
  } else if (issued.getTime() > context.now.getTime() + 86_400_000) {
    add('dates', 'Dates', 'warning', `The invoice date ${data.invoiceDate} is in the future.`, ['invoiceDate']);
  } else {
    add('dates', 'Dates', 'passed', due ? 'Both dates are valid and the due date does not precede the invoice date.' : 'The invoice date is valid.');
  }

  // 3. Currency
  const others = data.currencyMentions.filter((c) => c !== data.currency && CURRENCIES.has(c));
  const canadianTax = data.taxes.some((t) => t.type !== 'OTHER');
  if (!data.currency) {
    add('currency', 'Currency', 'failed', others.length ? `No single currency could be determined. The document names ${list(others)}.` : 'No currency could be determined from the document.', ['currency']);
  } else if (!CURRENCIES.has(data.currency)) {
    add('currency', 'Currency', 'failed', `"${data.currency}" is not a recognised currency code.`, ['currency']);
  } else if (others.length) {
    add('currency', 'Currency', 'failed', `The invoice is recorded in ${data.currency}, but the document also names ${list(others)}. Confirm which currency is payable.`, ['currency']);
  } else if (canadianTax && data.currency !== 'CAD') {
    add('currency', 'Currency', 'warning', `Canadian sales tax is charged on an invoice in ${data.currency}. Confirm the currency.`, ['currency', 'taxes']);
  } else {
    add('currency', 'Currency', 'passed', `${data.currency} is used consistently.`);
  }

  // 4. Every amount must be a number before any arithmetic is trusted
  const unreadable: string[] = [];
  const cents = (value: string | null, path: string) => {
    const n = toCents(value);
    if (value != null && n == null) unreadable.push(path);
    return n;
  };
  const fine = (value: string | null, path: string) => {
    const n = toFine(value);
    if (value != null && n == null) unreadable.push(path);
    return n;
  };
  const lines = data.lineItems.map((l, i) => ({
    quantity: fine(l.quantity, `lineItems.${i}.quantity`),
    unitPrice: fine(l.unitPrice, `lineItems.${i}.unitPrice`),
    total: cents(l.total, `lineItems.${i}.total`),
  }));
  const subtotal = cents(data.subtotal, 'subtotal');
  const discount = cents(data.discount, 'discount');
  const shipping = cents(data.shipping, 'shipping');
  const total = cents(data.total, 'total');
  const taxes = data.taxes.map((t, i) => ({
    type: t.type,
    rate: fine(t.ratePercent, `taxes.${i}.ratePercent`),
    rateText: t.ratePercent,
    base: cents(t.taxableAmount, `taxes.${i}.taxableAmount`),
    amount: cents(t.amount, `taxes.${i}.amount`),
  }));
  if (unreadable.length) {
    add('amounts', 'Readable amounts', 'failed', `${unreadable.length} amount${unreadable.length > 1 ? 's are' : ' is'} not a valid number. Correct the highlighted fields.`, unreadable);
  } else {
    add('amounts', 'Readable amounts', 'passed', 'Every amount present is a valid number.');
  }

  // 5. Quantity × unit price
  const wrongLines: string[] = [];
  const wrongFields: string[] = [];
  let checked = 0;
  let rounded = 0;
  lines.forEach((l, i) => {
    if (l.quantity == null || l.unitPrice == null || l.total == null) return;
    checked++;
    const expected = multiplyToCents(l.quantity, l.unitPrice);
    const difference = absBig(expected - l.total);
    if (difference > TOLERANCE.line) {
      wrongLines.push(`Line ${i + 1}: expected ${money(expected)}, invoice shows ${money(l.total)}`);
      wrongFields.push(`lineItems.${i}.total`);
    } else if (difference > 0n) rounded++;
  });
  const unchecked = lines.length - checked;
  if (wrongLines.length) {
    add('line-math', 'Quantity × unit price', 'failed', `${wrongLines.join('. ')}.`, wrongFields);
  } else if (!lines.length) {
    add('line-math', 'Quantity × unit price', 'warning', 'No line items were found, so line arithmetic cannot be checked.', ['lineItems']);
  } else if (unchecked) {
    const fields = lines.flatMap((l, i) => (l.quantity == null || l.unitPrice == null || l.total == null ? [`lineItems.${i}`] : []));
    add('line-math', 'Quantity × unit price', 'warning', `${unchecked} of ${lines.length} lines lack a quantity, unit price or total and could not be checked.`, fields);
  } else {
    add('line-math', 'Quantity × unit price', 'passed', `All ${lines.length} line${lines.length > 1 ? 's' : ''} multiply correctly${rounded ? `, ${rounded} within 1 cent of rounding` : ''}.`);
  }

  // 6. Lines against subtotal
  const lineTotals = lines.map((l) => l.total);
  const linesComplete = lines.length > 0 && lineTotals.every((t) => t != null);
  const lineSum = lineTotals.reduce<bigint>((sum, t) => sum + (t ?? 0n), 0n);
  const sumTolerance = TOLERANCE.sum(lines.length);
  if (subtotal == null || !linesComplete) {
    add('subtotal', 'Line items against subtotal', 'warning', subtotal == null ? 'No subtotal is stated, so the line items cannot be compared with it.' : 'Line totals are incomplete, so they cannot be compared with the subtotal.', ['subtotal']);
  } else {
    const difference = absBig(lineSum - subtotal);
    if (difference > sumTolerance) {
      add('subtotal', 'Line items against subtotal', 'failed', `Lines add up to ${money(lineSum)}, but the subtotal is ${money(subtotal)}, a difference of ${money(difference)}.`, ['subtotal']);
    } else {
      add('subtotal', 'Line items against subtotal', 'passed', `Lines add up to ${money(lineSum)}${difference ? `, ${centsToDecimal(difference)} from the subtotal and within the rounding tolerance` : ', matching the subtotal'}.`);
    }
  }

  // 7. Discount and shipping
  const goods = subtotal ?? (linesComplete ? lineSum : null);
  const reduction = discount ?? 0n;
  const freight = shipping ?? 0n;
  if (reduction < 0n || freight < 0n) {
    add('adjustments', 'Discounts and shipping', 'failed', 'Discount and shipping must be entered as positive amounts.', ['discount', 'shipping']);
  } else if (goods != null && reduction > absBig(goods)) {
    add('adjustments', 'Discounts and shipping', 'failed', `The discount of ${money(reduction)} is larger than the subtotal of ${money(goods)}.`, ['discount']);
  } else if (reduction || freight) {
    const parts = [reduction ? `a ${money(reduction)} discount` : '', freight ? `${money(freight)} shipping` : ''].filter(Boolean);
    add('adjustments', 'Discounts and shipping', 'passed', `${list(parts).replace(/^a /, 'A ')} ${parts.length > 1 ? 'are' : 'is'} included in the calculation.`);
  } else {
    add('adjustments', 'Discounts and shipping', 'passed', 'No discount or shipping charge applies.');
  }

  // 8. Tax
  checks.push(checkTax(data, taxes, goods, reduction, freight, TOLERANCE.sum(lines.length)));

  // 9. Total
  const taxTotal = taxes.reduce((sum, t) => sum + (t.amount ?? 0n), 0n);
  const taxIncomplete = taxes.some((t) => t.amount == null);
  if (total == null || goods == null || taxIncomplete) {
    add('total', 'Invoice total', total == null ? 'failed' : 'warning', total == null ? 'There is no valid invoice total to verify.' : 'The subtotal or a tax amount is missing, so the total cannot be verified.', ['total']);
  } else {
    const expected = goods - reduction + freight + taxTotal;
    const difference = absBig(expected - total);
    if (difference > TOLERANCE.total) {
      add('total', 'Invoice total', 'failed', `Subtotal, adjustments and tax come to ${money(expected)}, but the invoice total is ${money(total)}, a difference of ${money(difference)}.`, ['total']);
    } else if (total <= 0n) {
      add('total', 'Invoice total', 'warning', `The total is ${money(total)}. Confirm whether this is a credit note.`, ['total']);
    } else if (subtotal == null) {
      add('total', 'Invoice total', 'warning', `The total agrees with the line items and tax, but no subtotal is stated.`, ['subtotal']);
    } else {
      add('total', 'Invoice total', 'passed', `Subtotal, adjustments and tax come to ${money(expected)}${difference ? `, within ${centsToDecimal(difference)} of the invoice total` : ', matching the invoice total'}.`);
    }
  }

  // 10. Extraction quality
  const uncertain = context.uncertainFields ?? [];
  if (context.embeddedInstructions) {
    add('document', 'Document reading', 'warning', 'The document contains text written to influence automated systems. It was treated as content and not followed. Review every field against the original.', uncertain);
  } else if (uncertain.length) {
    add('document', 'Document reading', 'warning', `${uncertain.length} field${uncertain.length > 1 ? 's were' : ' was'} hard to read. Confirm the highlighted values against the document.`, uncertain);
  } else {
    add('document', 'Document reading', 'passed', 'No field was reported as uncertain. A reviewer still confirms the values.');
  }
  return checks;
}

interface ParsedTax {
  type: TaxLine['type'];
  rate: bigint | null;
  rateText: string | null;
  base: bigint | null;
  amount: bigint | null;
}

function checkTax(
  data: InvoiceData,
  taxes: ParsedTax[],
  goods: bigint | null,
  discount: bigint,
  shipping: bigint,
  tolerance: bigint,
): CheckResult {
  const result = (status: CheckStatus, explanation: string): CheckResult => ({
    id: 'tax',
    label: 'Sales tax',
    status,
    explanation,
    fields: status === 'passed' ? [] : ['taxes'],
  });
  const money = (cents: bigint) => formatMoney(cents);

  if (!taxes.length || taxes.every((t) => t.amount === 0n)) {
    return data.taxNote
      ? result('passed', `No tax is charged. The invoice states: "${data.taxNote}".`)
      : result('warning', 'No tax is charged and the invoice gives no reason. Confirm that the supply is exempt or zero-rated.');
  }
  const types = new Set(taxes.map((t) => t.type));
  if (types.has('HST') && (types.has('GST') || types.has('PST') || types.has('QST'))) {
    return result('failed', 'HST already combines the federal and provincial tax, so it cannot be charged together with GST, PST or QST.');
  }

  const failures: string[] = [];
  const warnings: string[] = [];
  const passes: string[] = [];
  for (const tax of taxes) {
    const name = tax.type === 'OTHER' ? 'Other tax' : tax.type;
    if (tax.amount == null) {
      warnings.push(`${name} has no amount`);
      continue;
    }
    const net = goods == null ? null : goods - discount + shipping;
    if (tax.base != null && net != null && tax.base > net + tolerance) {
      failures.push(`${name} is applied to ${money(tax.base)}, more than the ${money(net)} charged`);
      continue;
    }
    const base = tax.base ?? net;
    if (base == null) {
      warnings.push(`${name} cannot be checked without a subtotal`);
      continue;
    }
    const known: bigint[] = tax.type === 'OTHER' ? [] : CANADIAN_RATES[tax.type].map((r) => toFine(r)!);
    if (tax.rate == null) {
      const match = known.find((rate) => absBig(percentOfCents(base, rate) - tax.amount!) <= tolerance);
      if (match == null) warnings.push(`No ${name} rate is stated and ${money(tax.amount)} does not match a standard rate on ${money(base)}`);
      else passes.push(`${name} of ${money(tax.amount)} matches a standard ${Number(match) / 1e6}% rate`);
      continue;
    }
    const expected = percentOfCents(base, tax.rate);
    const difference = absBig(expected - tax.amount);
    if (difference > tolerance) {
      // Some vendors tax a different base. Name it, so the reviewer can judge instead of guessing.
      const alternatives: [bigint, string][] =
        tax.base == null && goods != null
          ? [
              [goods - discount, 'excluding shipping'],
              [goods, 'before the discount'],
              [goods + shipping, 'before the discount, including shipping'],
            ]
          : [];
      const alternative = alternatives.find(([b]) => b !== base && absBig(percentOfCents(b, tax.rate!) - tax.amount!) <= tolerance);
      if (alternative) warnings.push(`${name} at ${tax.rateText}% was calculated on ${money(alternative[0])}, ${alternative[1]}. Confirm that this is the correct taxable amount`);
      else failures.push(`${name} at ${tax.rateText}% of ${money(base)} should be ${money(expected)}, but the invoice shows ${money(tax.amount)}`);
      continue;
    }
    if (known.length && !known.includes(tax.rate)) {
      warnings.push(`${tax.rateText}% is not a current ${name} rate in Canada`);
      continue;
    }
    passes.push(`${name} at ${tax.rateText ?? ''}% of ${money(base)} is ${money(expected)}${difference ? `, within ${centsToDecimal(difference)} of the invoice` : ''}`);
  }
  const parts = failures.length ? failures : warnings.length ? warnings : passes;
  return result(failures.length ? 'failed' : warnings.length ? 'warning' : 'passed', `${parts.join('. ')}.`);
}

export const countStatus = (checks: CheckResult[], status: CheckStatus) => checks.filter((c) => c.status === status).length;
