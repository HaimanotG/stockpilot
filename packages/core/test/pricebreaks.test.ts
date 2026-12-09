import { describe, expect, it } from 'vitest';
import fixture from './fixtures/pricebreaks.json';
import { findPriceBreaks } from '../src/pricebreaks';

describe('price breaks (§10.7)', () => {
  it('matches the hand-computed tier economics', () => {
    const result = findPriceBreaks(fixture.input);
    expect(result.options).toHaveLength(fixture.expected.optionCount);

    const tier250 = result.options.find((option) => option.tierQuantity === 250)!;
    expect(tier250.extraUnits).toBe(fixture.expected.tier250.extraUnits);
    expect(tier250.netBenefit).toBe(fixture.expected.tier250.netBenefit);
    expect(tier250.orderCost).toBe(fixture.expected.tier250.orderCost);
    expect(tier250.coverAfterDays).toBe(fixture.expected.tier250.coverAfterDays);
    expect(tier250.recommended).toBe(true);

    const tier500 = result.options.find((option) => option.tierQuantity === 500)!;
    expect(tier500.netBenefit).toBe(fixture.expected.tier500.netBenefit);
    expect(tier500.orderCost).toBe(fixture.expected.tier500.orderCost);
    expect(tier500.coverAfterDays).toBe(fixture.expected.tier500.coverAfterDays);
    expect(tier500.recommended).toBe(false);
    expect(tier500.rejectedReason).toContain('maximum');

    expect(result.best?.tierQuantity).toBe(fixture.expected.bestTier);
  });

  it('rejects a tier whose order cost exceeds the budget', () => {
    const result = findPriceBreaks({ ...fixture.input, budget: 2_000 });
    expect(result.options.find((option) => option.tierQuantity === 250)!.recommended).toBe(false);
    expect(result.best).toBeNull();
  });

  it('never recommends a tier with a negative net benefit', () => {
    const result = findPriceBreaks({
      q: 100,
      d: 1,
      basePrice: 10,
      tiers: [{ quantity: 200, unitPrice: 9.99 }],
      holdingRate: 2,
    });
    expect(result.options[0].netBenefit).toBeLessThanOrEqual(0);
    expect(result.best).toBeNull();
  });

  it('ignores tiers at or below the planned quantity', () => {
    const result = findPriceBreaks({
      q: 500,
      d: 5,
      basePrice: 10,
      tiers: [
        { quantity: 250, unitPrice: 9.5 },
        { quantity: 500, unitPrice: 9 },
      ],
    });
    expect(result.options).toHaveLength(0);
  });
});
