import type { DeliveryObservation, SupplierChoice, SupplierCandidate, RankedSupplier } from './types';
import { clamp, round2, round4 } from './helpers';

/**
 * Supplier choice (SRS §10.6).
 *
 *   score = 0.40·P + 0.20·T + 0.25·R + 0.15·F
 *
 * P (landed cost) and T (learned lead time) are min-max scaled so the best
 * candidate scores 1 and ties all score 1. R and F are smoothed success rates,
 * (successes + 1) / (trials + 2) over the last ten deliveries, so a supplier
 * with one good delivery does not outrank one with a long clean record.
 */

export const SUPPLIER_WEIGHTS = {
  price: 0.4,
  time: 0.2,
  reliability: 0.25,
  fill: 0.15,
} as const;

export function smoothRate(successes: number, trials: number): number {
  return round4((Math.max(0, successes) + 1) / (Math.max(0, trials) + 2));
}

/** On-time and fill rates from the last ten deliveries, smoothed. */
export function ratesFromDeliveries(deliveries: DeliveryObservation[] | undefined): {
  onTimeRate: number;
  fillRate: number;
  samples: number;
} {
  const lastTen = (deliveries ?? []).slice(-10);
  const onTime = lastTen.filter((delivery) => delivery.actualDays <= delivery.promisedDays).length;
  const full = lastTen.filter((delivery) => (delivery.fillRate ?? 1) >= 0.999).length;
  return {
    onTimeRate: smoothRate(onTime, lastTen.length),
    fillRate: smoothRate(full, lastTen.length),
    samples: lastTen.length,
  };
}

export function rankSuppliers(
  candidates: SupplierCandidate[],
  quantity = Number.POSITIVE_INFINITY,
): SupplierChoice {
  const eligible = candidates.filter((candidate) => candidate.moq <= quantity);
  if (eligible.length === 0) return { primary: null, backup: null, ranked: [] };

  const costs = eligible.map((candidate) => Math.max(0, candidate.landedCost));
  const times = eligible.map((candidate) => Math.max(0, candidate.leadTimeDays));
  const lowCost = Math.min(...costs);
  const highCost = Math.max(...costs);
  const lowTime = Math.min(...times);
  const highTime = Math.max(...times);

  const ranked: RankedSupplier[] = eligible.map((candidate, index) => {
    const p = scale(costs[index], lowCost, highCost);
    const t = scale(times[index], lowTime, highTime);
    const r = clamp(candidate.onTimeRate, 0, 1);
    const f = clamp(candidate.fillRate, 0, 1);
    const score =
      SUPPLIER_WEIGHTS.price * p +
      SUPPLIER_WEIGHTS.time * t +
      SUPPLIER_WEIGHTS.reliability * r +
      SUPPLIER_WEIGHTS.fill * f;
    return { ...candidate, score: round4(score) };
  });

  ranked.sort(
    (a, b) => b.score - a.score || a.supplierId.localeCompare(b.supplierId),
  );

  return {
    primary: ranked[0] ?? null,
    backup: ranked[1] ?? null,
    ranked,
  };
}

/** Lowest value scores 1, highest scores 0; all equal score 1. */
function scale(value: number, low: number, high: number): number {
  if (high - low < 1e-9) return 1;
  return round4((high - value) / (high - low));
}

/** Landed cost helper: unit cost plus freight allocated per unit. */
export function landedUnitCost(unitCost: number, freightPerOrder = 0, units = 1): number {
  return round2(unitCost + (units > 0 ? freightPerOrder / units : 0));
}
