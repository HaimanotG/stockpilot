import type { Planner, PlannerDecision, PlannerRequest } from './types';

/**
 * Deterministic planners for tests and the evaluation suite.
 *
 * They are deliberately dumb: a script replays a fixed sequence of decisions,
 * and the keyword router maps goal text to fixed calls and composes the answer
 * from the tool result it observes. Neither reads a clock or a random source,
 * so a run is reproducible.
 */

export class ScriptedPlanner implements Planner {
  private index = 0;

  constructor(private readonly script: PlannerDecision[]) {}

  async next(request: PlannerRequest): Promise<PlannerDecision> {
    void request;
    const decision = this.script[this.index];
    this.index += 1;
    if (!decision) throw new Error('ScriptedPlanner ran out of decisions');
    return decision;
  }

  remaining(): number {
    return Math.max(0, this.script.length - this.index);
  }
}

export interface KeywordRoute {
  /** Matched case-insensitively against the goal. */
  pattern: RegExp;
  tool: string;
  args: Record<string, unknown>;
  /**
   * Composes the final text from the observed result. Every value it prints
   * must come from that result or the verifier will reject it.
   */
  buildText: (result: unknown) => string;
}

/**
 * A template router (SRS FR-20): when Gemini is unavailable, keywords map the
 * same goal to the same tool calls, and the answer is composed from the tool
 * result. This is what keeps numbers correct when the model is offline.
 */
export class KeywordPlanner implements Planner {
  private called = false;

  constructor(
    private readonly routes: KeywordRoute[],
    private readonly fallbackText = 'No matching action for this request.',
  ) {}

  async next(request: PlannerRequest): Promise<PlannerDecision> {
    const route = this.routes.find((candidate) => candidate.pattern.test(request.goal));
    if (!route) return { kind: 'final', text: this.fallbackText };

    if (!this.called) {
      this.called = true;
      return { kind: 'call', call: { tool: route.tool, args: route.args } };
    }

    const observation = [...request.history]
      .reverse()
      .find((step) => step.phase === 'act' && step.result !== undefined);
    if (!observation) return { kind: 'final', text: this.fallbackText };
    return { kind: 'final', text: route.buildText(observation.result) };
  }
}
