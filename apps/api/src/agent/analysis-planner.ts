import type { AgentStep, Planner, PlannerDecision, PlannerRequest } from '@stockpilot/agent';

/**
 * Deterministic planner for the daily replenishment run (SRS §5.2, FR-20).
 *
 * When Gemini is unavailable this is the whole planner: it chooses the same
 * four tools in the same order every time, then composes the brief strictly
 * from the four results. Every number printed here already exists in a tool
 * result, so the verifier can check it. When a live planner is added, this
 * remains the fallback and the evaluation baseline.
 */

const SCRIPT: Array<{ tool: string; args: Record<string, unknown> }> = [
  { tool: 'get_portfolio_summary', args: {} },
  { tool: 'draft_purchase_orders', args: {} },
  { tool: 'get_open_orders', args: {} },
  { tool: 'find_anomalies', args: { limit: 5 } },
];

interface SummaryResult {
  critical: number;
  high: number;
  medium: number;
  capitalRequired: number;
}

interface DraftResult {
  approvalId: string | null;
  poCount: number;
  supplierCount: number;
  units: number;
  totalValue: number;
  emailCount: number;
}

interface OrdersResult {
  openCount: number;
  lateCount: number;
}

interface AnomaliesResult {
  flagCount: number;
}

export class AnalysisPlanner implements Planner {
  private index = 0;

  async next(request: PlannerRequest): Promise<PlannerDecision> {
    if (this.index < SCRIPT.length) {
      const step = SCRIPT[this.index];
      this.index += 1;
      return { kind: 'call', call: { tool: step.tool, args: step.args } };
    }
    return { kind: 'final', text: composeBrief(request.history) };
  }
}

export function composeBrief(history: AgentStep[]): string {
  const summary = resultOf<SummaryResult>(history, 'get_portfolio_summary');
  const draft = resultOf<DraftResult>(history, 'draft_purchase_orders');
  const orders = resultOf<OrdersResult>(history, 'get_open_orders');
  const anomalies = resultOf<AnomaliesResult>(history, 'find_anomalies');

  const parts: string[] = [];

  if (summary) {
    parts.push(`Portfolio: ${summary.critical} critical and ${summary.high} high-risk SKUs.`);
    parts.push(`Capital required is ${summary.capitalRequired}.`);
  }

  if (draft) {
    if (draft.poCount > 0) {
      parts.push(
        `Drafted ${draft.poCount} purchase orders for ${draft.supplierCount} suppliers, ${draft.units} units, value ${draft.totalValue}.`,
      );
    } else {
      parts.push('No purchase orders are needed today.');
    }
  }

  if (orders) {
    parts.push(`${orders.openCount} open purchase orders, ${orders.lateCount} past the expected date.`);
  }

  if (anomalies) {
    parts.push(`${anomalies.flagCount} anomalies in the recent history.`);
  }

  if (parts.length === 0) {
    return 'The analysis run finished without tool results. Nothing was changed.';
  }

  parts.push('Nothing has been sent; the batch is waiting for owner approval.');
  return parts.join(' ');
}

function resultOf<T>(history: AgentStep[], tool: string): T | undefined {
  for (let index = history.length - 1; index >= 0; index--) {
    const step = history[index];
    if (step.phase === 'act' && step.tool === tool && step.result !== undefined) {
      return step.result as T;
    }
  }
  return undefined;
}
