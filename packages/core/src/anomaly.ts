import type { AnomalyFlag, AnomalyInput } from './types';
import { mean, round2, weekdayOf } from './helpers';

/**
 * Anomaly detection (SRS §10.8).
 *
 * Sales are flagged when the robust z-score over the trailing 28
 * weekday-adjusted days exceeds 3.5 in magnitude:
 *
 *   z_t = 0.6745 · (x_t − median) / MAD
 *
 * Weekday adjustment removes the Monday/Saturday shape that would otherwise
 * flag every weekend. Further rules: negative stock, a stock increase the
 * receipts do not explain, and seven consecutive zero-sales days for an A-class
 * SKU that still has stock.
 */

const WINDOW = 28;
const Z_LIMIT = 3.5;

export function findAnomalies(input: AnomalyInput): AnomalyFlag[] {
  const flags: AnomalyFlag[] = [];
  const daily = input.daily;
  if (daily.length === 0) return flags;

  flags.push(...salesAnomalies(input, daily));
  flags.push(...stockAnomalies(input, daily));

  const last = daily[daily.length - 1];
  if (last.openingStock !== undefined && last.openingStock < 0) {
    flags.push({
      sku: input.sku,
      type: 'NEGATIVE_STOCK',
      date: last.date,
      value: round2(last.openingStock),
      reference: 0,
      detail: `opening stock is negative (${round2(last.openingStock)} units)`,
    });
  }
  if (input.currentStock !== undefined && input.currentStock < 0) {
    flags.push({
      sku: input.sku,
      type: 'NEGATIVE_STOCK',
      date: last.date,
      value: round2(input.currentStock),
      reference: 0,
      detail: `current stock is negative (${round2(input.currentStock)} units)`,
    });
  }

  if (input.abcClass === 'A' && (input.currentStock ?? last.openingStock ?? 0) > 0) {
    const streak = trailingZeroStreak(daily);
    if (streak >= 7) {
      flags.push({
        sku: input.sku,
        type: 'ZERO_SALES_STREAK',
        date: last.date,
        value: streak,
        reference: 7,
        detail: `${streak} consecutive zero-sales days with stock on hand`,
      });
    }
  }

  return flags;
}

function salesAnomalies(input: AnomalyInput, daily: AnomalyInput['daily']): AnomalyFlag[] {
  const flags: AnomalyFlag[] = [];
  if (daily.length < WINDOW + 1) return flags;

  for (let index = WINDOW; index < daily.length; index++) {
    const window = daily.slice(index - WINDOW, index);
    const factors = weekdayFactors(window);
    const adjustedWindow = window.map((day) => adjust(day.quantity, factors[weekdayOf(day.date)]));
    const today = daily[index];
    const adjusted = adjust(today.quantity, factors[weekdayOf(today.date)]);

    const med = median(adjustedWindow);
    const mad = median(adjustedWindow.map((value) => Math.abs(value - med)));
    if (mad <= 1e-9) continue;

    const z = (0.6745 * (adjusted - med)) / mad;
    if (Math.abs(z) <= Z_LIMIT) continue;

    flags.push({
      sku: input.sku,
      type: z > 0 ? 'SALES_SPIKE' : 'SALES_DROP',
      date: today.date,
      value: round2(today.quantity),
      reference: round2(med),
      z: round2(z),
      detail: `weekday-adjusted sales ${round2(adjusted)} against a 28-day median of ${round2(med)} (z ${round2(z)})`,
    });
  }

  return flags;
}

function stockAnomalies(input: AnomalyInput, daily: AnomalyInput['daily']): AnomalyFlag[] {
  const flags: AnomalyFlag[] = [];
  for (let index = 1; index < daily.length; index++) {
    const previous = daily[index - 1];
    const today = daily[index];
    if (previous.openingStock === undefined || today.openingStock === undefined) continue;

    const expectedOpening = previous.openingStock - previous.quantity;
    const unexplained = today.openingStock - expectedOpening - (today.receiptUnits ?? 0);
    if (unexplained > 0.5) {
      flags.push({
        sku: input.sku,
        type: 'UNEXPLAINED_STOCK_JUMP',
        date: today.date,
        value: round2(today.openingStock),
        reference: round2(expectedOpening + (today.receiptUnits ?? 0)),
        detail: `stock rose by ${round2(unexplained)} units with no matching receipt`,
      });
    }
  }
  return flags;
}

function trailingZeroStreak(daily: AnomalyInput['daily']): number {
  let streak = 0;
  for (let index = daily.length - 1; index >= 0; index--) {
    if (daily[index].quantity !== 0) break;
    streak += 1;
  }
  return streak;
}

/** Average sales for each weekday divided by the overall average. */
function weekdayFactors(window: AnomalyInput['daily']): number[] {
  const sums = [0, 0, 0, 0, 0, 0, 0];
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const day of window) {
    const weekday = weekdayOf(day.date);
    sums[weekday] += day.quantity;
    counts[weekday] += 1;
  }
  const overall = mean(window.map((day) => day.quantity));
  if (overall <= 0) return [1, 1, 1, 1, 1, 1, 1];
  return sums.map((total, weekday) => {
    if (counts[weekday] === 0) return 1;
    const average = total / counts[weekday];
    return average / overall > 0 ? average / overall : 1;
  });
}

function adjust(value: number, factor: number | undefined): number {
  return (value ?? 0) / (factor && factor > 0 ? factor : 1);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}
