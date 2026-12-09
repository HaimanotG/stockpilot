import type { BudgetLimits } from './types';

/**
 * Hard per-run budgets (SRS FR-17): 12 tool calls, 25 Gemini requests, 90 s.
 *
 * The clock is injected so tests can advance time without sleeping, and the
 * counters are plain numbers so a run is reproducible.
 */

export const DEFAULT_BUDGET: Required<BudgetLimits> = {
  maxToolCalls: 12,
  maxModelRequests: 25,
  maxDurationMs: 90_000,
};

export interface BudgetSnapshot {
  toolCalls: number;
  modelRequests: number;
  elapsedMs: number;
  toolCallsLeft: number;
  modelRequestsLeft: number;
  msLeft: number;
}

export class RunBudget {
  readonly limits: Required<BudgetLimits>;
  private readonly startedAt: number;
  private toolCalls = 0;
  private modelRequests = 0;

  constructor(limits: BudgetLimits = {}, private readonly clock: () => number = Date.now) {
    this.limits = {
      maxToolCalls: positive(limits.maxToolCalls, DEFAULT_BUDGET.maxToolCalls),
      maxModelRequests: positive(limits.maxModelRequests, DEFAULT_BUDGET.maxModelRequests),
      maxDurationMs: positive(limits.maxDurationMs, DEFAULT_BUDGET.maxDurationMs),
    };
    this.startedAt = clock();
  }

  /** Milliseconds since the run started. */
  elapsed(): number {
    return Math.max(0, this.clock() - this.startedAt);
  }

  timedOut(): boolean {
    return this.elapsed() >= this.limits.maxDurationMs;
  }

  canCallTool(): boolean {
    return this.toolCalls < this.limits.maxToolCalls && !this.timedOut();
  }

  canRequestModel(): boolean {
    return this.modelRequests < this.limits.maxModelRequests && !this.timedOut();
  }

  consumeToolCall(): void {
    this.toolCalls += 1;
  }

  consumeModelRequest(): void {
    this.modelRequests += 1;
  }

  snapshot(): BudgetSnapshot {
    const elapsedMs = this.elapsed();
    return {
      toolCalls: this.toolCalls,
      modelRequests: this.modelRequests,
      elapsedMs,
      toolCallsLeft: Math.max(0, this.limits.maxToolCalls - this.toolCalls),
      modelRequestsLeft: Math.max(0, this.limits.maxModelRequests - this.modelRequests),
      msLeft: Math.max(0, this.limits.maxDurationMs - elapsedMs),
    };
  }
}

function positive(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && (value as number) > 0 ? (value as number) : fallback;
}
