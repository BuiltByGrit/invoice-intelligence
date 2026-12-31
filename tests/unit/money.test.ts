import { describe, expect, it } from 'vitest';
import { canonicalDecimal, canonicalMoney, centsToDecimal, divRound, formatMoney, multiplyToCents, percentOfCents, toCents, toFine } from '../../shared/money';

describe('canonicalDecimal', () => {
  it.each([
    ['$1,234.56', '1234.56'],
    ['1 234,56 $', '1234.56'],
    ['1\u00a0234,56\u00a0$', '1234.56'],
    ['1.234,56 EUR', '1234.56'],
    ['CAD 1,234', '1234'],
    ['12,50', '12.50'],
    ['1,234,567.8', '1234567.8'],
    ['(12.00)', '-12.00'],
    ['-12.00', '-12.00'],
    ['12.00-', '-12.00'],
    ['0.8475', '0.8475'],
    ['13%', '13'],
    ['007', '7'],
    ['.50', '0.50'],
    ['-0.00', '0.00'],
  ])('reads %s as %s', (input, expected) => expect(canonicalDecimal(input)).toBe(expected));

  it.each(['', ' ', 'abc', '12abc', '1,23,4', '1.2.3,4,5', '12.34.56', '1e9', 'NaN', '99999999999999', '--5', null])(
    'refuses to guess at %s',
    (input) => expect(canonicalDecimal(input)).toBeNull(),
  );
});

describe('exact arithmetic', () => {
  it('avoids binary floating-point errors', () => {
    expect(multiplyToCents(toFine('3')!, toFine('1.005')!)).toBe(302n); // 3.015, which floats round to 3.01
    expect(toCents('0.1')! + toCents('0.2')!).toBe(toCents('0.30'));
  });
  it('rounds halves away from zero in both directions', () => {
    expect(divRound(5n, 2n)).toBe(3n);
    expect(divRound(-5n, 2n)).toBe(-3n);
    expect(divRound(4n, 3n)).toBe(1n);
  });
  it('calculates percentages to the cent', () => {
    expect(percentOfCents(73130n, toFine('13')!)).toBe(9507n);
    expect(percentOfCents(70000n, toFine('9.975')!)).toBe(6983n);
  });
  it('rejects fractions of a cent instead of truncating them', () => {
    expect(toCents('1.005')).toBeNull();
    expect(toCents('1.500')).toBe(150n);
  });
});

it('formats money', () => {
  expect(canonicalMoney('5')).toBe('5.00');
  expect(canonicalMoney('0.8475')).toBe('0.8475');
  expect(formatMoney('1234567.5')).toBe('$1,234,567.50');
  expect(formatMoney('-5.00', 'CAD')).toBe('-$5.00 CAD');
  expect(formatMoney('12', 'EUR')).toBe('€12.00 EUR');
  expect(formatMoney(null)).toBe('—');
  expect(centsToDecimal(-5n)).toBe('-0.05');
});
