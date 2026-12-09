import type { PriceBreakInput, PriceBreakOption, PriceBreakResult } from './types';
import { round2, round4 } from './helpers';

/**
 * Price-break economics (SRS §10.7).
 *
 *   net = T·(p0 − pk) − pk·(h/365)·(e/2)·(e/d),   e = T − q
 *
 * The first term is the discount on the whole tier quantity; the second is the
 * holding cost of the extra units sitting, on average, half their life. A tier
 * is recommended only when net is positive, the cover after the order stays
 * inside the owner's maximum, and the order cost fits the budget.
 */
export function findPriceBreaks(input: PriceBreakInput): PriceBreakResult {
  const holdingRate = input.holdingRate ?? 0.2;
  const demand = Math.max(0, input.d);

  const options: PriceBreakOption[] = [];
  for (const tier of input.tiers) {
    const extraUnits = tier.quantity - input.q;
    if (extraUnits <= 0) continue;

    const discount = tier.quantity * (input.basePrice - tier.unitPrice);
    const holding =
      demand > 0
        ? tier.unitPrice * (holdingRate / 365) * (extraUnits / 2) * (extraUnits / demand)
        : 0;
    const netBenefit = round2(discount - holding);
    const orderCost = round2(tier.quantity * tier.unitPrice);
    const coverAfterDays = demand > 0 ? round2(tier.quantity / demand) : Number.POSITIVE_INFINITY;

    let rejectedReason: string | undefined;
    if (netBenefit <= 0) rejectedReason = 'net benefit is not positive';
    else if (input.maxCoverDays !== undefined && coverAfterDays > input.maxCoverDays) {
      rejectedReason = `cover after the order (${coverAfterDays} days) exceeds the ${input.maxCoverDays}-day maximum`;
    } else if (input.budget !== undefined && orderCost > input.budget) {
      rejectedReason = `order cost ${orderCost} exceeds the budget ${input.budget}`;
    }

    options.push({
      tierQuantity: tier.quantity,
      unitPrice: round4(tier.unitPrice),
      extraUnits,
      netBenefit,
      orderCost,
      coverAfterDays,
      recommended: rejectedReason === undefined,
      rejectedReason,
    });
  }

  options.sort((a, b) => a.tierQuantity - b.tierQuantity);
  const recommended = options.filter((option) => option.recommended);
  const best = recommended.reduce<PriceBreakOption | null>(
    (winner, option) => (!winner || option.netBenefit > winner.netBenefit ? option : winner),
    null,
  );

  return { basePrice: round4(input.basePrice), options, best };
}
