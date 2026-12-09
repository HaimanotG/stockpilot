import type { SalesPoint, StockPoint } from './types';
import { addDays, clamp, diffDays, mean, round2, round4 } from './helpers';

/**
 * Demand corrected for stockouts (SRS §10.1).
 *
 * Sales on a day that began with zero stock understate demand: the shelf was
 * empty, not the market. Those days are censored — excluded from the averages —
 * and, if the whole 7-day window is censored, the most recent uncensored 7-day
 * rate is reused and the SKU is flagged for a human to look at.
 */
export interface DemandResult {
  avg7: number;
  avg14: number;
  avg28: number;
  avg90: number;
  /** Blended planning rate d = m · (0.5·avg7 + 0.3·avg14 + 0.2·avg28). */
  d: number;
  /** (avg7 − avg14) / max(avg14, ε). */
  trend: number;
  historyDays: number;
  censoredDays7: number;
  censoredDays14: number;
  censoredDays28: number;
  /** No opening-stock history at all: censoring could not run. */
  censoringAvailable: boolean;
  /** The whole 7-day window was censored, so `avg7` is a reused estimate. */
  fullyCensored7: boolean;
  flagged: boolean;
  /** Quantities of the uncensored days in the last 28 (ascending), for σ_d. */
  uncensoredSeries: number[];
}

const EPSILON = 1e-4;

function denseSeries(sales: SalesPoint[], today: string, days: number) {
  const byDate = new Map<string, number>();
  for (const sale of sales) {
    const key = sale.date.slice(0, 10);
    const quantity = Number.isFinite(sale.quantity) ? sale.quantity : 0;
    byDate.set(key, (byDate.get(key) ?? 0) + quantity);
  }
  const out: Array<{ date: string; quantity: number }> = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const date = addDays(today, -offset);
    out.push({ date, quantity: byDate.get(date) ?? 0 });
  }
  return out;
}

/** True when the day began with zero stock and therefore cannot measure demand. */
function isCensored(date: string, stock: Map<string, number>): boolean {
  const onHand = stock.get(date);
  return onHand !== undefined && onHand <= 0;
}

/**
 * @param sales          Sales rows, any order, sparse
 * @param stockHistory   Daily opening stock (optional — absence disables censoring)
 * @param today          ISO date that ends the windows
 * @param multiplier     Owner-confirmed event multiplier m, bounded 0.5–3.0
 */
export function computeDemand(
  sales: SalesPoint[],
  stockHistory: StockPoint[] | undefined,
  today: string,
  multiplier = 1,
): DemandResult {
  const stock = new Map<string, number>();
  for (const point of stockHistory ?? []) stock.set(point.date.slice(0, 10), point.onHand);

  const earliest = sales.reduce<string | null>(
    (min, sale) => (min === null || sale.date < min ? sale.date : min),
    null,
  );
  const historyDays = earliest ? clamp(diffDays(earliest, today) + 1, 1, 90) : 0;
  const series = historyDays > 0 ? denseSeries(sales, today, historyDays) : [];
  const m = clamp(Number.isFinite(multiplier) ? multiplier : 1, 0.5, 3);

  const window = (days: number) => series.slice(Math.max(0, series.length - days));
  const uncensored = (days: number) =>
    window(days).filter((point) => !isCensored(point.date, stock));

  const censoredCount = (days: number) =>
    window(days).filter((point) => isCensored(point.date, stock)).length;

  const average = (days: number) => {
    const points = uncensored(days);
    return points.length === 0 ? 0 : mean(points.map((point) => point.quantity));
  };

  const avg7raw = average(7);
  const avg14 = average(14);
  const avg28 = average(28);
  const avg90 = average(90);

  // Fully censored 7-day window: reuse the most recent 7-day block that has at
  // least one uncensored day. This is the "last uncensored rate" of §10.1.
  const sevenDayUncensored = uncensored(7).length;
  const fullyCensored7 = historyDays > 0 && sevenDayUncensored === 0;
  let avg7 = avg7raw;
  if (fullyCensored7) {
    for (let end = series.length - 7; end > 0; end -= 7) {
      const block = series.slice(Math.max(0, end - 7), end);
      const open = block.filter((point) => !isCensored(point.date, stock));
      if (open.length > 0) {
        avg7 = mean(open.map((point) => point.quantity));
        break;
      }
    }
  }

  const d = m * (0.5 * avg7 + 0.3 * avg14 + 0.2 * avg28);
  const trend = avg14 > EPSILON ? (avg7 - avg14) / Math.max(avg14, EPSILON) : 0;
  const uncensoredSeries = uncensored(28).map((point) => Math.max(0, point.quantity));
  const censoringAvailable = (stockHistory?.length ?? 0) > 0;
  const flagged =
    fullyCensored7 || (censoringAvailable && historyDays > 0 && uncensoredSeries.length === 0);

  return {
    avg7: round2(avg7),
    avg14: round2(avg14),
    avg28: round2(avg28),
    avg90: round2(avg90),
    d: round2(Math.max(0, d)),
    trend: round4(trend),
    historyDays,
    censoredDays7: censoredCount(7),
    censoredDays14: censoredCount(14),
    censoredDays28: censoredCount(28),
    censoringAvailable,
    fullyCensored7,
    flagged,
    uncensoredSeries,
  };
}
