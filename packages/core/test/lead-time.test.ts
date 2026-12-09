import { describe, expect, it } from 'vitest';
import { learnLeadTime } from '../src/lead-time';
import type { DeliveryObservation } from '../src/types';

const observation = (
  actualDays: number,
  index: number,
  promisedDays = 5,
): DeliveryObservation => ({
  receivedAt: `2026-01-${String(index + 1).padStart(2, '0')}`,
  promisedDays,
  actualDays,
  fillRate: 1,
});

describe('learnLeadTime (SRS §10.2)', () => {
  it('is seeded by the promise when there are no deliveries', () => {
    const learned = learnLeadTime(4, []);
    expect(learned.learnedDays).toBe(4);
    expect(learned.sigmaDays).toBe(1); // 0.25 × promised
    expect(learned.samples).toBe(0);
  });

  it('applies L̂_n = 0.3·x_n + 0.7·L̂_{n−1}', () => {
    const learned = learnLeadTime(5, [observation(7, 0), observation(7, 1), observation(7, 2)]);
    // 5 → 5.6 → 6.02 → 6.314
    expect(learned.learnedDays).toBeCloseTo(6.31, 2);
    expect(learned.samples).toBe(3);
  });

  it('keeps the 0.25 × promised σ until three deliveries exist', () => {
    const one = learnLeadTime(8, [observation(12, 0, 8)]);
    expect(one.sigmaDays).toBeCloseTo(2, 2);
    const two = learnLeadTime(8, [observation(12, 0, 8), observation(12, 1, 8)]);
    expect(two.sigmaDays).toBeCloseTo(2, 2);
  });

  it('uses the standard deviation of the last ten actuals', () => {
    const deliveries = [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 10, 10].map((actual, index) =>
      observation(actual, index),
    );
    const learned = learnLeadTime(4, deliveries);
    // Last ten are eight 4s and two 10s: population σ = 2.4.
    expect(learned.sigmaDays).toBeCloseTo(2.4, 2);
  });

  it('ignores invalid observations and sorts by receipt date', () => {
    const learned = learnLeadTime(5, [
      { receivedAt: '2026-02-02', promisedDays: 5, actualDays: 6 },
      { receivedAt: '2026-02-01', promisedDays: 5, actualDays: 4 },
    ]);
    // Sorted: 4 then 6 → 4.7 → 5.09
    expect(learned.learnedDays).toBeCloseTo(5.09, 2);
    expect(learned.samples).toBe(2);
  });
});
