import type { z } from 'zod';

/** R reads, D drafts internal records, X affects the outside world. */
export type ToolClass = 'R' | 'D' | 'X';

export interface ToolContext {
  runId: string;
  goal: string;
  /** Idempotency key for X calls; undefined for R and D. */
  idempotencyKey?: string;
  /** Injected clock so handlers never read the wall clock directly. */
  now: () => Date;
}

export interface ToolDefinition<Args = unknown, Result = unknown> {
  name: string;
  description: string;
  class: ToolClass;
  args: z.ZodType<Args>;
  result: z.ZodType<Result>;
  handler: (args: Args, context: ToolContext) => Promise<Result> | Result;
}

/** What the planner sees: no handlers, only the schema. */
export interface ToolManifest {
  name: string;
  description: string;
  class: ToolClass;
  parameters: unknown;
}

export interface ToolCall {
  tool: string;
  args: unknown;
  idempotencyKey?: string;
}

export interface PlannerRequest {
  goal: string;
  step: number;
  tools: ToolManifest[];
  /** Everything observed so far, including validation and grounding failures. */
  history: AgentStep[];
}

export type PlannerDecision =
  | { kind: 'call'; call: ToolCall; reasoning?: string; tokens?: number }
  | { kind: 'final'; text: string; reasoning?: string; tokens?: number };

export interface Planner {
  next(request: PlannerRequest): Promise<PlannerDecision>;
}

export type StepPhase =
  | 'plan'
  | 'act'
  | 'observe'
  | 'verify'
  | 'propose'
  | 'gate'
  | 'execute'
  | 'learn';

export interface AgentStep {
  sequence: number;
  phase: StepPhase;
  /** Autonomy level in force for this step. */
  level: number;
  status: 'ok' | 'error' | 'blocked';
  tool?: string;
  args?: unknown;
  result?: unknown;
  /** Hash of the canonical JSON result, for trace comparison. */
  resultHash?: string;
  latencyMs?: number;
  tokens?: number;
  error?: string;
  notes?: string;
}

export type AutonomyLevel = 0 | 1 | 2 | 3;

export interface EffectFacts {
  /** Total value of the order the X call would place. */
  poValue?: number;
  /** Daily spend including this call. */
  dailySpendAfter?: number;
  supplier?: { allowListed: boolean; deliveries: number; reliability: number };
  unitPrice?: number;
  lastAcceptedUnitPrice?: number;
  priceTolerancePct?: number;
  language?: string;
  enabledLanguages?: string[];
  isPayment?: boolean;
  isNewSupplier?: boolean;
  changesTerms?: boolean;
  deletesData?: boolean;
}

export interface PolicyRequest {
  level: AutonomyLevel;
  toolName: string;
  toolClass: ToolClass;
  args?: Record<string, unknown>;
  effect?: EffectFacts;
  now: Date;
}

export interface PolicyConfig {
  perOrderCap: number;
  dailyCap: number;
  minReliability: number;
  minDeliveries: number;
  holdMinutes: number;
  priceTolerancePct: number;
}

export interface PolicyDecision {
  allow: boolean;
  /** A human could still authorise it, so the run queues an approval. */
  requiresApproval: boolean;
  /** Set when an allow carries the 15-minute cancellation hold. */
  holdUntil?: string;
  reasons: string[];
}

export type PolicyFn = (request: PolicyRequest) => PolicyDecision | Promise<PolicyDecision>;

export interface PendingApproval {
  tool: string;
  args: unknown;
  idempotencyKey: string;
  reasons: string[];
  holdUntil?: string;
}

export interface GroundingClaim {
  kind: 'number' | 'date' | 'identifier';
  text: string;
}

export interface VerificationResult {
  ok: boolean;
  checked: number;
  ungrounded: GroundingClaim[];
}

export interface AgentOutcome {
  runId: string;
  goal: string;
  status: 'completed' | 'partial';
  text: string;
  verified: boolean;
  fallbackUsed: boolean;
  steps: AgentStep[];
  toolCalls: number;
  modelRequests: number;
  durationMs: number;
  stopReason?: 'budget' | 'timeout' | 'verification' | 'planner';
  approvals: PendingApproval[];
}

export interface BudgetLimits {
  maxToolCalls?: number;
  maxModelRequests?: number;
  maxDurationMs?: number;
}
