import { Decimal } from 'decimal.js';

// Configure Decimal for financial arithmetic: high precision, HALF_UP rounding
Decimal.set({
  precision: 20,
  rounding: Decimal.ROUND_HALF_UP,
});

export type MoneyInput = string | number | Decimal;

export function toDecimal(value: MoneyInput): Decimal {
  if (value instanceof Decimal) return value;
  const str = typeof value === 'number' ? value.toString() : value.trim();
  if (!str || Number.isNaN(Number(str))) {
    throw new Error(`Invalid numeric value: "${value}"`);
  }
  return new Decimal(str);
}

/**
 * Convert integer minor units (cents) to exact Decimal dollars.
 * e.g. 465 -> Decimal("4.65")
 */
export function fromMinor(minor: number): Decimal {
  if (!Number.isInteger(minor)) {
    throw new Error(`Expected integer minor units, got: ${minor}`);
  }
  return new Decimal(minor).dividedBy(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/**
 * Round a Decimal to 2 decimal places using HALF_UP.
 */
export function roundMoney(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/**
 * Format a Decimal as a 2-decimal-place string (e.g. "4.65").
 */
export function formatMoney(value: Decimal): string {
  return roundMoney(value).toFixed(2);
}

/**
 * Sum an array of Decimals.
 */
export function sumMoney(values: Decimal[]): Decimal {
  return values.reduce((acc, v) => acc.plus(v), new Decimal(0));
}

/**
 * Normalize department code to 2-digit canonical string (e.g. "010" -> "10", "10" -> "10").
 * Preserves non-numeric codes if any.
 */
export function normalizeDeptCode(code: string | undefined | null): string | null {
  if (!code) return null;
  const trimmed = code.trim();
  if (!trimmed) return null;
  if (/^\d{3}$/.test(trimmed) && trimmed.startsWith('0')) {
    return trimmed.slice(1);
  }
  return trimmed;
}
