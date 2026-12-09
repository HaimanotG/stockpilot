import { describe, expect, it } from 'vitest';
import { addDays } from '../src';
import { computeDemand } from '../src/demand';
import fixture from './fixtures/demand.json';

const TODAY = '2026-03-31';

interface FixtureDay {
  day: number;
  units: number;
  openingStock: number;
}

describe('demand fixture (SRS §10.1)', () => {
  for (const testCase of fixture.cases) {
    it(testCase.name, () => {
      const days = testCase.days as FixtureDay[];
      const earliest = TODAY;
      const start = addDays(earliest, -(days.length - 1));

      const sales = days.map((row) => ({
        date: addDays(start, row.day - 1),
        quantity: row.units,
      }));
      const stockHistory = days.map((row) => ({
        date: addDays(start, row.day - 1),
        onHand: row.openingStock,
      }));

      const result = computeDemand(sales, stockHistory, TODAY, testCase.m);
      const expected = testCase.expected;

      expect(result.avg7).toBeCloseTo(expected.avg7, 2);
      expect(result.avg14).toBeCloseTo(expected.avg14, 2);
      expect(result.avg28).toBeCloseTo(expected.avg28, 2);
      expect(result.d).toBeCloseTo(expected.d, 2);
      expect(result.trend).toBeCloseTo(expected.trend, 2);
      expect(result.censoredDays7).toBe(expected.censoredDays7);
      expect(result.censoredDays14).toBe(expected.censoredDays14);
      expect(result.censoredDays28).toBe(expected.censoredDays28);
      expect(result.fullyCensored7).toBe(expected.fullyCensored7);
      expect(result.flagged).toBe(expected.flagged);
      expect(result.censoringAvailable).toBe(true);
    });
  }
});
