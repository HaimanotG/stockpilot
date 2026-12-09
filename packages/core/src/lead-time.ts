import type { DeliveryObservation } from './types';
import { round2, stddev } from './helpers';

/**
 * Learned lead time (SRS §10.2).
 *
 * The promised lead time is a prior, not a fact. Each receipt updates the
 * expectation:
 *
 *   L̂_n = 0.3·x_n + 0.7·L̂_{n−1},   L̂_0 = promised
 *
 * Variability is the standard deviation of the last ten actual lead times.
 * Until three deliveries exist, σ defaults to 0.25 × promised rather than
 * pretending a single observation is a distribution.
 */
export interface LearnedLeadTime {
  promisedDays: number;
  learnedDays: number;
  sigmaDays: number;
  samples: number;
}

export function learnLeadTime(
  promisedDays: number,
  deliveries: DeliveryObservation[] | undefined,
): LearnedLeadTime {
  const promised = Math.max(0, Number.isFinite(promisedDays) ? promisedDays : 0);
  const observed = (deliveries ?? [])
    .filter((delivery) => Number.isFinite(delivery.actualDays) && delivery.actualDays >= 0)
    .slice()
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));

  let learned = promised;
  for (const delivery of observed) {
    learned = 0.3 * delivery.actualDays + 0.7 * learned;
  }

  const lastTen = observed.slice(-10).map((delivery) => delivery.actualDays);
  const sigma = observed.length >= 3 ? stddev(lastTen) : 0.25 * promised;

  return {
    promisedDays: round2(promised),
    learnedDays: round2(Math.max(0, learned)),
    sigmaDays: round2(Math.max(0, sigma)),
    samples: observed.length,
  };
}
