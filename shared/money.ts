/** Exact decimal arithmetic on scaled BigInts. No floating point is used for money anywhere. */

const CENTS = 2;
/** Quantities, unit prices and percentage rates keep up to six decimal places. */
const FINE = 6;

const pow10 = (n: number) => 10n ** BigInt(n);

/** Divide, rounding halves away from zero (the usual commercial convention). */
export function divRound(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const q = (n * 2n + d) / (d * 2n);
  return negative ? -q : q;
}

/**
 * Turn an amount as printed on an invoice into a canonical decimal string.
 * Accepts currency symbols, thousands separators, accounting negatives "(12.00)" and
 * French-Canadian "1 234,56 $". Returns null for anything that is not one clear number.
 */
export function canonicalDecimal(input: string | null | undefined): string | null {
  if (input == null) return null;
  let s = input.normalize('NFKC').trim();
  if (!s || s.length > 40) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s
    .replace(/\b(CAD|USD|EUR|GBP|AUD)\b/gi, '')
    .replace(/(CA|US|C)?[$€£%]/gi, '')
    .replace(/[\s'’]/g, '')
    .replace(/[−–]/g, '-');
  if (/^-|-$/.test(s)) {
    negative = !negative;
    s = s.replace(/^-|-$/, '');
  }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;

  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let decimal = '';
  if (lastDot >= 0 && lastComma >= 0) {
    decimal = lastDot > lastComma ? '.' : ',';
  } else if (lastComma >= 0) {
    // "1,234" is a thousands separator; "12,50" is a decimal comma.
    decimal = /^\d{1,3}(,\d{3})+$/.test(s) ? '' : ',';
  } else if (lastDot >= 0) {
    decimal = (s.match(/\./g)?.length ?? 0) > 1 ? '' : '.';
  }
  const group = decimal === '.' ? ',' : decimal === ',' ? '.' : lastComma >= 0 ? ',' : '.';
  const parts = decimal ? s.split(decimal) : [s];
  if (parts.length > 2) return null;
  const whole = parts[0] ?? '';
  const fraction = parts[1] ?? '';
  if (fraction && !/^\d+$/.test(fraction)) return null;
  if (whole.includes(group) && !new RegExp(`^\\d{1,3}(\\${group}\\d{3})+$`).test(whole)) return null;

  const intPart = whole.split(group).join('').replace(/^0+(?=\d)/, '') || '0';
  if (!/^\d+$/.test(intPart) || intPart.length > 13) return null;
  const value = fraction ? `${intPart}.${fraction}` : intPart;
  return negative && /[1-9]/.test(value) ? `-${value}` : value;
}

/** Canonical money string: always two decimals when exact, otherwise the original precision. */
export function canonicalMoney(input: string | null | undefined): string | null {
  const value = canonicalDecimal(input);
  if (value == null) return null;
  const [whole = '0', fraction = ''] = value.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  return trimmed.length > CENTS ? `${whole}.${trimmed}` : `${whole}.${trimmed.padEnd(CENTS, '0')}`;
}

function toScaled(value: string | null, places: number): bigint | null {
  if (value == null || !/^-?\d{1,13}(\.\d+)?$/.test(value)) return null;
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = value.replace('-', '').split('.');
  if (fraction.replace(/0+$/, '').length > places) return null;
  const n = BigInt(whole) * pow10(places) + BigInt(fraction.slice(0, places).padEnd(places, '0') || '0');
  return negative ? -n : n;
}

/** Integer cents, or null if the value is absent, malformed or has fractions of a cent. */
export const toCents = (value: string | null): bigint | null => toScaled(value, CENTS);
export const toFine = (value: string | null): bigint | null => toScaled(value, FINE);

/** quantity × unit price, rounded to the cent. */
export const multiplyToCents = (quantity: bigint, unitPrice: bigint): bigint =>
  divRound(quantity * unitPrice, pow10(FINE * 2 - CENTS));

/** percentage of an amount in cents, rounded to the cent. */
export const percentOfCents = (cents: bigint, ratePercent: bigint): bigint =>
  divRound(cents * ratePercent, pow10(FINE + 2));

export const absBig = (n: bigint): bigint => (n < 0n ? -n : n);

export function centsToDecimal(cents: bigint): string {
  const a = absBig(cents);
  return `${cents < 0n ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}

/** "1234.5" → "1,234.50" for display. Falls back to the raw text when it is not a number. */
export function formatMoney(value: string | bigint | null, currency?: string | null): string {
  if (value == null) return '—';
  const text = typeof value === 'bigint' ? centsToDecimal(value) : value;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return text;
  const whole = match[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const amount = `${match[1]}$${whole}.${(match[3] ?? '').padEnd(2, '0')}`;
  const symbol = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  return `${amount.replace('$', symbol)}${currency ? ` ${currency}` : ''}`;
}
