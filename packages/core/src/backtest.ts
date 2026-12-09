import type {
  BacktestInput,
  BacktestOrder,
  BacktestReport,
  BacktestSide,
} from './types';
import { mean, round2, round4, roundUpToPack } from './helpers';

/**
 * Policy backtest (SRS §10.9).
 *
 * Both policies replay the same demand, start from the same stock and pay the
 * same lead time. The engine uses its (s, S) rule with the z-based safety stock;
 * the baseline stands in for a common owner heuristic — order when cover falls
 * to `triggerCoverDays`, order `orderCoverDays` of demand, no safety stock.
 *
 * Replay rules, fixed so the result is auditable:
 *   - an order is decided at the start of a day on P = onHand + onOrder;
 *   - arrivals land at the start of `orderDay + leadTimeDays`;
 *   - sales fill at the end of the day; unfilled demand is lost (no backorders);
 *   - average inventory value is the mean of opening stock × unitCost, where
 *     "opening" already includes arrivals for that day.
 *
 * The planning rate d is the mean demand of the replay window. That is an
 * ex-post choice, acceptable here because the backtest is an evaluation of the
 * policy on known history, not a live forecast.
 */

interface PendingOrder {
  arrivalDay: number;
  qty: number;
}

interface Plan {
  reorderPoint: number;
  targetStock: number;
  trigger?: number;
  orderQty?: number;
}

function replay(
  input: BacktestInput,
  plan: Plan,
  rounding: { packSize: number; moq: number },
): BacktestSide {
  const days = input.demand.length;
  let onHand = Math.max(0, input.startStock);
  let onOrder = 0;
  let unitsSold = 0;
  let unitsDemanded = 0;
  let stockoutDays = 0;
  let openingSum = 0;
  const orders: BacktestOrder[] = [];
  const pending: PendingOrder[] = [];

  for (let day = 0; day < days; day++) {
    // Arrivals at the start of the day.
    for (let index = pending.length - 1; index >= 0; index--) {
      if (pending[index].arrivalDay !== day) continue;
      onHand += pending[index].qty;
      onOrder -= pending[index].qty;
      pending.splice(index, 1);
    }

    const demand = Math.max(0, input.demand[day]);
    const opening = Math.max(0, onHand);
    if (opening <= 0 && demand > 0) stockoutDays += 1;
    openingSum += opening;

    const position = opening + Math.max(0, onOrder);
    const orderUpTo = plan.trigger !== undefined ? plan.trigger : plan.reorderPoint;
    if (position <= orderUpTo) {
      const rawQty =
        plan.orderQty !== undefined ? plan.orderQty : Math.max(0, plan.targetStock - position);
      const qty = roundUpToPack(Math.max(rawQty, rounding.moq), rounding.packSize);
      if (qty > 0) {
        const arrivalDay = day + Math.max(0, input.leadTimeDays);
        onOrder += qty;
        if (arrivalDay < days) pending.push({ arrivalDay, qty });
        orders.push({ day, qty, arrivalDay });
      }
    }

    const sold = Math.min(demand, onHand);
    onHand -= sold;
    unitsSold += sold;
    unitsDemanded += demand;
  }

  return {
    fillRate: unitsDemanded > 0 ? round4(unitsSold / unitsDemanded) : 1,
    unitsSold: round2(unitsSold),
    unitsDemanded: round2(unitsDemanded),
    stockoutDays,
    averageInventoryValue: round2((openingSum / Math.max(1, days)) * input.unitCost),
    orders,
  };
}

export function replayBacktest(input: BacktestInput): BacktestReport {
  const d = mean(input.demand.map((value) => Math.max(0, value)));
  const lead = Math.max(0, input.leadTimeDays);
  const sigmaDemand = Math.max(0, input.policy.sigmaDemand);
  const safetyStock =
    input.policy.z * Math.sqrt(lead * sigmaDemand ** 2 + d ** 2 * Math.max(0, input.sigmaLeadDays) ** 2);
  const reorderPoint = d * lead + safetyStock;
  const targetStock = reorderPoint + d * Math.max(0, input.policy.reviewPeriodDays);

  const engine = replay(
    input,
    { reorderPoint, targetStock },
    { packSize: input.packSize, moq: input.moq },
  );
  const baseline = replay(
    input,
    {
      reorderPoint: 0,
      targetStock: 0,
      trigger: Math.max(0, input.baseline.triggerCoverDays) * d,
      orderQty: Math.max(0, input.baseline.orderCoverDays) * d,
    },
    { packSize: input.packSize, moq: input.moq },
  );

  return {
    sku: input.sku,
    days: input.demand.length,
    engine,
    baseline,
    capitalFreed: round2(baseline.averageInventoryValue - engine.averageInventoryValue),
    revenueProtected: round2(
      Math.max(0, engine.unitsSold - baseline.unitsSold) * Math.max(0, input.unitPrice),
    ),
  };
}
