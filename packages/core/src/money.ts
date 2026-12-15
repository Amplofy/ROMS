/**
 * Money as integer minor units. Floating point is never allowed to accumulate
 * across postings: every arithmetic step lands on a whole cent, half away from zero.
 */

export interface Money {
  readonly currency: string;
  readonly minor: number;
}

const SCALE = 100;

/**
 * Binary floating point cannot represent most decimal cents: 1.005 × 100 is
 * 100.49999999999999, which would round *down*. Nudging by a billionth of a
 * minor unit absorbs representation error (~1e-14 relative) without ever moving
 * a value that is genuinely below the half-cent.
 */
const NUDGE = 1e-9;

function roundToMinor(scaled: number): number {
  const nudged = scaled >= 0 ? scaled + NUDGE : scaled - NUDGE;
  return Math.round(nudged);
}

export function money(amount: number, currency: string): Money {
  if (!Number.isFinite(amount)) throw new Error(`amount must be finite, got ${amount}`);
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`currency must be an ISO 4217 code, got ${currency}`);
  return { currency, minor: roundToMinor(amount * SCALE) };
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new Error(`currency mismatch: ${a.currency} vs ${b.currency}`);
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { currency: a.currency, minor: a.minor + b.minor };
}

export function subMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { currency: a.currency, minor: a.minor - b.minor };
}

export function multiplyMoney(m: Money, factor: number): Money {
  if (!Number.isFinite(factor)) throw new Error(`factor must be finite, got ${factor}`);
  return { currency: m.currency, minor: roundToMinor(m.minor * factor) };
}

export function moneyToNumber(m: Money): number {
  return m.minor / SCALE;
}

export function formatMoney(m: Money): string {
  return `${(m.minor / SCALE).toFixed(2)} ${m.currency}`;
}
