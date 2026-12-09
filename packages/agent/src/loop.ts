import { RunBudget } from './budget';
import { describeUngrounded } from './grounding';
import { ToolRegistry, resultHash, validateArgs, validateResult } from './registry';
import type {
  AgentOutcome,
  AgentStep,
  AutonomyLevel,
  BudgetLimits,
  PendingApproval,
  Planner,
  PolicyFn,
  StepPhase,
} from './types';
import { templateFallback, verifyText } from './verifier';

/**
 * The bounded plan–act–observe loop (SRS §5.2, FR-16–FR-18).
 *
 * The loop owns every rule the model must not: budgets, argument and result
 * validation, the policy check before any external effect, and numeric
 * grounding of the final text. The planner only proposes; everything it
 * proposes is checked here before it happens.
 */

export interface RunAgentOptions {
  runId: string;
  goal: string;
  registry: ToolRegistry;
  planner: Planner;
  /** Required for X tools; without it every external effect is queued for approval. */
  policy?: PolicyFn;
  /** Autonomy level in force. Default 1 (draft only). */
  level?: AutonomyLevel;
  budget?: BudgetLimits;
  /** Monotonic milliseconds, injectable for tests. */
  clock?: () => number;
  /** Wall clock used by handlers and policy. Defaults to the injected clock. */
  now?: () => Date;
  onStep?: (step: AgentStep) => void | Promise<void>;
  /** Template used when verification still fails, or a partial run must report. */
  fallback?: (context: { goal: string; steps: AgentStep[]; reason: string }) => string;
  maxRegenerations?: number;
}

export async function runAgent(options: RunAgentOptions): Promise<AgentOutcome> {
  const clock = options.clock ?? Date.now;
  const now = options.now ?? (() => new Date(clock()));
  const budget = new RunBudget(options.budget ?? {}, clock);
  const level = options.level ?? 1;
  const registry = options.registry;
  const maxRegenerations = Math.max(0, options.maxRegenerations ?? 1);

  const steps: AgentStep[] = [];
  const approvals: PendingApproval[] = [];
  let sequence = 0;
  let toolCalls = 0;
  let modelRequests = 0;
  let regenerations = 0;
  let stopReason: AgentOutcome['stopReason'];
  let text = '';
  let verified = false;
  let fallbackUsed = false;

  const emit = async (step: Omit<AgentStep, 'sequence'>): Promise<AgentStep> => {
    const full: AgentStep = { sequence: ++sequence, ...step };
    steps.push(full);
    await options.onStep?.(full);
    return full;
  };

  const fail = async (phase: StepPhase, message: string, tool?: string) =>
    emit({ phase, level, status: 'error', tool, error: message });

  while (true) {
    if (budget.timedOut()) {
      stopReason = 'timeout';
      break;
    }
    if (!budget.canRequestModel()) {
      stopReason = 'budget';
      break;
    }

    budget.consumeModelRequest();
    modelRequests += 1;

    let decision;
    try {
      decision = await options.planner.next({
        goal: options.goal,
        step: modelRequests,
        tools: registry.manifest(),
        history: [...steps],
      });
    } catch (error) {
      await fail('plan', `Planner failed: ${messageOf(error)}`);
      stopReason = 'planner';
      break;
    }

    await emit({
      phase: 'plan',
      level,
      status: 'ok',
      tool: decision.kind === 'call' ? decision.call.tool : undefined,
      notes: decision.reasoning,
      tokens: decision.tokens,
    });

    if (decision.kind === 'final') {
      // Only successful observations can ground the answer.
      const results = steps.filter((step) => step.result !== undefined).map((step) => step.result);
      const verdict = verifyText(decision.text, results);
      await emit({
        phase: 'verify',
        level,
        status: verdict.ok ? 'ok' : 'error',
        notes: verdict.ok
          ? `grounded (${verdict.checked} claim(s) checked)`
          : `ungrounded: ${describeUngrounded(verdict.ungrounded)}`,
        tokens: decision.tokens,
      });

      if (verdict.ok) {
        text = decision.text;
        verified = true;
        break;
      }

      // The failure is now part of history, so a planner that reads it can
      // regenerate. One attempt only (FR-19).
      if (regenerations < maxRegenerations) {
        regenerations += 1;
        continue;
      }

      stopReason = 'verification';
      fallbackUsed = true;
      text =
        options.fallback?.({
          goal: options.goal,
          steps,
          reason: describeUngrounded(verdict.ungrounded),
        }) ?? templateFallback('generated text contained ungrounded values');
      break;
    }

    const { call } = decision;
    const tool = registry.get(call.tool);
    if (!tool) {
      await fail('act', `Unknown tool: ${call.tool}`, call.tool);
      continue;
    }

    const args = validateArgs(tool, call.args);
    if (!args.ok) {
      await fail('act', `${args.error}: ${args.issues.join('; ')}`, tool.name);
      continue;
    }

    const idempotencyKey = `${options.runId}:${toolCalls + 1}:${tool.name}`;

    if (tool.class === 'X') {
      const decisionFromPolicy = options.policy
        ? await options.policy({
            level,
            toolName: tool.name,
            toolClass: tool.class,
            args: asRecord(args.value),
            now: now(),
          })
        : {
            allow: false,
            requiresApproval: true,
            reasons: ['no policy configured, so external effects need owner approval'],
          };

      if (!decisionFromPolicy.allow) {
        await emit({
          phase: 'gate',
          level,
          status: 'blocked',
          tool: tool.name,
          args: args.value,
          notes: decisionFromPolicy.reasons.join('; '),
        });
        if (decisionFromPolicy.requiresApproval) {
          approvals.push({
            tool: tool.name,
            args: args.value,
            idempotencyKey,
            reasons: decisionFromPolicy.reasons,
            holdUntil: decisionFromPolicy.holdUntil,
          });
        }
        continue;
      }

      await emit({
        phase: 'gate',
        level,
        status: 'ok',
        tool: tool.name,
        notes: decisionFromPolicy.reasons.join('; '),
      });
    }

    if (!budget.canCallTool()) {
      stopReason = 'budget';
      break;
    }
    budget.consumeToolCall();

    const startedAt = clock();
    let raw: unknown;
    try {
      raw = await tool.handler(args.value, {
        runId: options.runId,
        goal: options.goal,
        idempotencyKey: tool.class === 'X' ? idempotencyKey : undefined,
        now,
      });
    } catch (error) {
      await fail('act', `${tool.name} threw: ${messageOf(error)}`, tool.name);
      continue;
    }

    const latencyMs = Math.max(0, clock() - startedAt);
    const result = validateResult(tool, raw);
    if (!result.ok) {
      await emit({
        phase: 'observe',
        level,
        status: 'error',
        tool: tool.name,
        args: args.value,
        latencyMs,
        error: `${result.error}: ${result.issues.join('; ')}`,
      });
      continue;
    }

    toolCalls += 1;
    await emit({
      phase: 'act',
      level,
      status: 'ok',
      tool: tool.name,
      args: args.value,
      result: result.value,
      resultHash: resultHash(result.value),
      latencyMs,
      tokens: decision.tokens,
    });
  }

  if (!text) {
    fallbackUsed = true;
    text =
      options.fallback?.({
        goal: options.goal,
        steps,
        reason: stopReason ?? 'run ended without a final answer',
      }) ??
      templateFallback(`the run stopped early (${stopReason ?? 'no final answer'})`);
  }

  return {
    runId: options.runId,
    goal: options.goal,
    status: stopReason ? 'partial' : 'completed',
    text,
    verified,
    fallbackUsed,
    steps,
    toolCalls,
    modelRequests,
    durationMs: budget.elapsed(),
    stopReason,
    approvals,
  };
}

/** False when the planner never reached a verified answer. */
export function isGrounded(outcome: AgentOutcome): boolean {
  return outcome.verified && !outcome.fallbackUsed;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
