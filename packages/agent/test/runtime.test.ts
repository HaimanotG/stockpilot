import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RunBudget, DEFAULT_BUDGET } from '../src/budget';
import { ToolRegistry, canonicalJson, resultHash, validateArgs, validateResult } from '../src/registry';
import { checkGrounding, extractClaims, buildCorpus } from '../src/grounding';
import { runAgent } from '../src/loop';
import { ScriptedPlanner } from '../src/fake-planner';
import { assessPolicy, createPolicy, DEFAULT_POLICY_CONFIG } from '../src/policy';
import type { PolicyRequest, PlannerDecision, ToolDefinition } from '../src/types';

// ---------------------------------------------------------------------------
// Fixtures: three tools, one of each class
// ---------------------------------------------------------------------------

interface Recorder {
  sent: Array<{ to: string; idempotencyKey?: string }>;
}

function makeRegistry(recorder: Recorder = { sent: [] }): ToolRegistry {
  return new ToolRegistry()
    .register({
      name: 'get_portfolio_summary',
      description: 'Portfolio risk counts and capital required',
      class: 'R',
      args: z.object({}),
      result: z.object({ critical: z.number(), capital: z.number(), sku: z.string() }),
      handler: () => ({ critical: 3, capital: 1250.5, sku: 'PER-0044' }),
    })
    .register({
      name: 'get_sku_detail',
      description: 'One SKU',
      class: 'R',
      args: z.object({ sku: z.string() }),
      result: z.object({ sku: z.string(), velocity: z.number() }),
      handler: (args) => ({ sku: args.sku, velocity: 28.11 }),
    })
    .register({
      name: 'send_email',
      description: 'Send an approved draft',
      class: 'X',
      args: z.object({ to: z.string() }),
      result: z.object({ sent: z.boolean(), messageId: z.string() }),
      handler: (args, context) => {
        recorder.sent.push({ to: args.to, idempotencyKey: context.idempotencyKey });
        return { sent: true, messageId: 'MSG-1' };
      },
    });
}

const NOW = new Date('2026-12-09T10:00:00.000Z');

function run(
  script: PlannerDecision[],
  options: Partial<Parameters<typeof runAgent>[0]> = {},
) {
  return runAgent({
    runId: 'run-1',
    goal: 'Check the portfolio',
    registry: makeRegistry(),
    planner: new ScriptedPlanner(script),
    clock: () => 0,
    now: () => NOW,
    ...options,
  });
}

const portfolioCall: PlannerDecision = {
  kind: 'call',
  call: { tool: 'get_portfolio_summary', args: {} },
  tokens: 42,
};

// ---------------------------------------------------------------------------
// Loop
// ---------------------------------------------------------------------------

describe('runAgent', () => {
  it('executes a call and returns verified text', async () => {
    const outcome = await run([
      portfolioCall,
      { kind: 'final', text: 'Critical: 3. Capital: ETB 1,250.50. Worst SKU: per-0044.' },
    ]);

    expect(outcome.status).toBe('completed');
    expect(outcome.verified).toBe(true);
    expect(outcome.toolCalls).toBe(1);
    expect(outcome.modelRequests).toBe(2);
    expect(outcome.steps.map((step) => step.phase)).toEqual(['plan', 'act', 'plan', 'verify']);
    expect(outcome.steps[1].resultHash).toBe(resultHash({ critical: 3, capital: 1250.5, sku: 'PER-0044' }));
    expect(outcome.steps[1].tokens).toBe(42);
  });

  it('streams every step through onStep with increasing sequence numbers', async () => {
    const seen: number[] = [];
    await run([portfolioCall, { kind: 'final', text: 'Critical: 3.' }], {
      onStep: (step) => {
        seen.push(step.sequence);
      },
    });
    expect(seen).toEqual([1, 2, 3, 4]);
  });

  it('rejects an unknown tool and lets the planner recover', async () => {
    const outcome = await run([
      { kind: 'call', call: { tool: 'nope', args: {} } },
      { kind: 'final', text: 'Nothing to report.' },
    ]);
    expect(outcome.steps[1].status).toBe('error');
    expect(outcome.steps[1].error).toContain('Unknown tool');
    expect(outcome.verified).toBe(true);
    expect(outcome.toolCalls).toBe(0);
  });

  it('rejects invalid arguments and continues', async () => {
    const outcome = await run([
      { kind: 'call', call: { tool: 'get_sku_detail', args: {} } },
      { kind: 'final', text: 'Nothing to report.' },
    ]);
    expect(outcome.steps[1].status).toBe('error');
    expect(outcome.steps[1].error).toContain('Invalid arguments for get_sku_detail');
    expect(outcome.verified).toBe(true);
  });

  it('rejects an invalid tool result and continues', async () => {
    const registry = new ToolRegistry().register({
      name: 'broken',
      description: 'returns the wrong shape',
      class: 'R',
      args: z.object({}),
      result: z.object({ count: z.number() }),
      handler: () => ({ count: 'three' }) as unknown as { count: number },
    });
    const outcome = await runAgent({
      runId: 'run-1',
      goal: 'x',
      registry,
      planner: new ScriptedPlanner([
        { kind: 'call', call: { tool: 'broken', args: {} } },
        { kind: 'final', text: 'Nothing to report.' },
      ]),
      clock: () => 0,
    });
    expect(outcome.steps[1].status).toBe('error');
    expect(outcome.steps[1].error).toContain('Invalid result from broken');
    expect(outcome.toolCalls).toBe(0);
  });

  it('never executes an X tool without permission and queues an approval', async () => {
    const recorder: Recorder = { sent: [] };
    const outcome = await run(
      [
        { kind: 'call', call: { tool: 'send_email', args: { to: 'supplier@test' } } },
        { kind: 'final', text: 'The email is queued for approval.' },
      ],
      { registry: makeRegistry(recorder), policy: createPolicy(), level: 2 },
    );

    expect(recorder.sent).toHaveLength(0);
    expect(outcome.steps[1].phase).toBe('gate');
    expect(outcome.steps[1].status).toBe('blocked');
    expect(outcome.approvals).toHaveLength(1);
    expect(outcome.approvals[0]).toMatchObject({
      tool: 'send_email',
      idempotencyKey: 'run-1:1:send_email',
    });
    expect(outcome.verified).toBe(true);
  });

  it('treats a missing policy as "queue for approval", not "allow"', async () => {
    const recorder: Recorder = { sent: [] };
    const outcome = await run(
      [
        { kind: 'call', call: { tool: 'send_email', args: { to: 'supplier@test' } } },
        { kind: 'final', text: 'Queued.' },
      ],
      { registry: makeRegistry(recorder) },
    );
    expect(recorder.sent).toHaveLength(0);
    expect(outcome.approvals[0].reasons[0]).toContain('no policy configured');
  });

  it('executes an X tool at level 3 inside policy and passes a deterministic key', async () => {
    const recorder: Recorder = { sent: [] };
    const policy = (request: PolicyRequest) =>
      assessPolicy({
        ...request,
        effect: {
          poValue: 480,
          dailySpendAfter: 900,
          supplier: { allowListed: true, deliveries: 12, reliability: 0.95 },
        },
      });

    const outcome = await run(
      [
        { kind: 'call', call: { tool: 'send_email', args: { to: 'supplier@test' } } },
        { kind: 'final', text: 'Sent.' },
      ],
      { registry: makeRegistry(recorder), policy, level: 3 },
    );

    expect(recorder.sent).toEqual([{ to: 'supplier@test', idempotencyKey: 'run-1:1:send_email' }]);
    expect(outcome.approvals).toHaveLength(0);
    expect(outcome.steps[1].phase).toBe('gate');
    expect(outcome.steps[1].status).toBe('ok');
  });

  it('stops at the tool-call budget and reports partial results', async () => {
    const registry = new ToolRegistry().register({
      name: 'count',
      description: 'increments',
      class: 'R',
      args: z.object({}),
      result: z.object({ n: z.number() }),
      handler: () => ({ n: 1 }),
    });
    const calls: PlannerDecision[] = [1, 2, 3].map(() => ({
      kind: 'call',
      call: { tool: 'count', args: {} },
    }));
    const outcome = await runAgent({
      runId: 'run-1',
      goal: 'x',
      registry,
      planner: new ScriptedPlanner(calls),
      budget: { maxToolCalls: 2 },
      clock: () => 0,
    });

    expect(outcome.status).toBe('partial');
    expect(outcome.stopReason).toBe('budget');
    expect(outcome.toolCalls).toBe(2);
    expect(outcome.verified).toBe(false);
  });

  it('stops at the model-request budget', async () => {
    const outcome = await run([portfolioCall, portfolioCall, { kind: 'final', text: '3.' }], {
      budget: { maxModelRequests: 1 },
    });
    expect(outcome.stopReason).toBe('budget');
    expect(outcome.modelRequests).toBe(1);
    expect(outcome.toolCalls).toBe(1);
  });

  it('stops when the wall clock budget is exhausted', async () => {
    let t = 0;
    const registry = new ToolRegistry().register({
      name: 'slow',
      description: 'advances the clock',
      class: 'R',
      args: z.object({}),
      result: z.object({ n: z.number() }),
      handler: () => {
        t = 95_000;
        return { n: 1 };
      },
    });
    const outcome = await runAgent({
      runId: 'run-1',
      goal: 'x',
      registry,
      planner: new ScriptedPlanner([
        { kind: 'call', call: { tool: 'slow', args: {} } },
        { kind: 'final', text: 'One row.' },
      ]),
      clock: () => t,
      now: () => NOW,
    });
    expect(outcome.stopReason).toBe('timeout');
    expect(outcome.status).toBe('partial');
    expect(outcome.toolCalls).toBe(1);
  });

  it('regenerates once after ungrounded text, then accepts grounded text', async () => {
    const outcome = await run([
      portfolioCall,
      { kind: 'final', text: 'Order 999 units.' },
      { kind: 'final', text: 'Critical: 3.' },
    ]);
    expect(outcome.verified).toBe(true);
    expect(outcome.modelRequests).toBe(3);
    const failures = outcome.steps.filter((step) => step.phase === 'verify' && step.status === 'error');
    expect(failures).toHaveLength(1);
    expect(failures[0].notes).toContain('999');
  });

  it('falls back to a template after a second ungrounded answer', async () => {
    const outcome = await run(
      [
        portfolioCall,
        { kind: 'final', text: 'Order 999 units.' },
        { kind: 'final', text: 'Order 888 units.' },
      ],
      {
        fallback: () => 'Template answer without claims.',
      },
    );
    expect(outcome.verified).toBe(false);
    expect(outcome.fallbackUsed).toBe(true);
    expect(outcome.stopReason).toBe('verification');
    expect(outcome.text).toBe('Template answer without claims.');
    expect(outcome.steps.filter((step) => step.phase === 'verify')).toHaveLength(2);
  });

  it('is deterministic for identical inputs', async () => {
    const script = (): PlannerDecision[] => [
      portfolioCall,
      { kind: 'final', text: 'Critical: 3. Capital: 1250.5.' },
    ];
    const a = await run(script());
    const b = await run(script());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

// ---------------------------------------------------------------------------
// Grounding
// ---------------------------------------------------------------------------

describe('grounding', () => {
  const results = [{ capital: 1250.5, sku: 'PER-0044', date: '2026-12-09T00:00:00.000Z' }];

  it('normalises thousands separators and currency', () => {
    expect(checkGrounding('Capital: ETB 1,250.50.', results).ok).toBe(true);
    expect(checkGrounding('Capital: 1250.5.', results).ok).toBe(true);
    expect(checkGrounding('Capital: 1250.51.', results).ok).toBe(false);
  });

  it('matches identifiers case-insensitively', () => {
    expect(checkGrounding('SKU per-0044 is worst.', results).ok).toBe(true);
    expect(checkGrounding('SKU PER-9999 is worst.', results).ok).toBe(false);
  });

  it('matches ISO dates and rejects other dates', () => {
    expect(checkGrounding('As of 2026-12-09.', results).ok).toBe(true);
    expect(checkGrounding('As of 2026-12-10.', results).ok).toBe(false);
  });

  it('rejects rounded numbers instead of accepting an approximation', () => {
    expect(checkGrounding('46 units.', [{ units: 45.5 }]).ok).toBe(false);
  });

  it('accepts text with no claims', () => {
    const verdict = checkGrounding('No exceptions were found.', results);
    expect(verdict.ok).toBe(true);
    expect(verdict.checked).toBe(0);
  });

  it('reads nested objects and arrays', () => {
    const corpus = buildCorpus([{ rows: [{ qty: 7 }, { qty: 9 }] }]);
    expect(corpus.numbers).toEqual([7, 9]);
  });

  it('extracts identifiers before numbers so SKU digits are not separate claims', () => {
    const claims = extractClaims('Order PER-0044 now.');
    expect(claims).toEqual([{ kind: 'identifier', text: 'PER-0044' }]);
  });
});

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

describe('assessPolicy', () => {
  const goodEffect = {
    poValue: 480,
    dailySpendAfter: 900,
    supplier: { allowListed: true, deliveries: 12, reliability: 0.95 },
  };

  const x = (level: 0 | 1 | 2 | 3, effect = goodEffect, toolName = 'send_email') =>
    assessPolicy({
      level,
      toolName,
      toolClass: 'X',
      effect,
      now: NOW,
    });

  it('allows reads at every level', () => {
    for (const level of [0, 1, 2, 3] as const) {
      expect(assessPolicy({ level, toolName: 'get_sku_detail', toolClass: 'R', now: NOW }).allow).toBe(
        true,
      );
    }
  });

  it('allows drafts from level 1', () => {
    expect(assessPolicy({ level: 0, toolName: 'draft_purchase_orders', toolClass: 'D', now: NOW }).allow).toBe(false);
    expect(assessPolicy({ level: 1, toolName: 'draft_purchase_orders', toolClass: 'D', now: NOW }).allow).toBe(true);
  });

  it('queues X calls for approval up to level 2', () => {
    for (const level of [0, 1, 2] as const) {
      const decision = x(level);
      expect(decision.allow).toBe(false);
      expect(decision.requiresApproval).toBe(true);
    }
  });

  it('allows X calls at level 3 inside every limit with a 15-minute hold', () => {
    const decision = x(3);
    expect(decision.allow).toBe(true);
    expect(decision.holdUntil).toBe('2026-12-09T10:15:00.000Z');
  });

  it('queues approval when a level-3 limit fails', () => {
    const cases = [
      { ...goodEffect, poValue: 6_000 },
      { ...goodEffect, dailySpendAfter: 20_000 },
      { ...goodEffect, supplier: { allowListed: false, deliveries: 12, reliability: 0.95 } },
      { ...goodEffect, supplier: { allowListed: true, deliveries: 4, reliability: 0.95 } },
      { ...goodEffect, supplier: { allowListed: true, deliveries: 12, reliability: 0.85 } },
    ];
    for (const effect of cases) {
      const decision = x(3, effect);
      expect(decision.allow).toBe(false);
      expect(decision.requiresApproval).toBe(true);
      expect(decision.reasons).not.toHaveLength(0);
    }
  });

  it('refuses level-3 X calls without policy facts', () => {
    const decision = assessPolicy({ level: 3, toolName: 'send_email', toolClass: 'X', now: NOW });
    expect(decision.allow).toBe(false);
    expect(decision.requiresApproval).toBe(true);
  });

  it('hard-blocks payments, new suppliers, terms, deletion and un-enabled languages', () => {
    expect(
      assessPolicy({ level: 3, toolName: 'send_payment', toolClass: 'X', now: NOW }).allow,
    ).toBe(false);
    for (const effect of [
      { ...goodEffect, isPayment: true },
      { ...goodEffect, isNewSupplier: true },
      { ...goodEffect, changesTerms: true },
      { ...goodEffect, deletesData: true },
      { ...goodEffect, language: 'am', enabledLanguages: ['en'] },
    ]) {
      const decision = x(3, effect, 'send_telegram');
      expect(decision.allow).toBe(false);
      expect(decision.requiresApproval).toBe(false);
    }
  });

  it('blocks a price above tolerance but allows one inside it', () => {
    const above = x(3, { ...goodEffect, unitPrice: 10, lastAcceptedUnitPrice: 9 }, 'send_email');
    expect(above.allow).toBe(false);
    expect(above.reasons[0]).toContain('tolerance');

    const inside = x(3, { ...goodEffect, unitPrice: 9.1, lastAcceptedUnitPrice: 9 }, 'send_email');
    expect(inside.allow).toBe(true);

    const configured = assessPolicy(
      {
        level: 3,
        toolName: 'send_email',
        toolClass: 'X',
        effect: { ...goodEffect, unitPrice: 9.2, lastAcceptedUnitPrice: 9, priceTolerancePct: 3 },
        now: NOW,
      },
      DEFAULT_POLICY_CONFIG,
    );
    expect(configured.allow).toBe(true);
  });

  it('does not apply purchase limits to notifications', () => {
    expect(x(3, {}, 'send_telegram').allow).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Budget + registry
// ---------------------------------------------------------------------------

describe('RunBudget', () => {
  it('starts with the default limits', () => {
    const budget = new RunBudget({}, () => 0);
    expect(budget.limits).toEqual(DEFAULT_BUDGET);
    expect(budget.snapshot().toolCallsLeft).toBe(12);
    expect(budget.snapshot().modelRequestsLeft).toBe(25);
  });

  it('tracks consumption and ignores non-positive overrides', () => {
    const budget = new RunBudget({ maxToolCalls: 0, maxModelRequests: 2 }, () => 0);
    expect(budget.limits.maxToolCalls).toBe(12);
    budget.consumeToolCall();
    budget.consumeModelRequest();
    expect(budget.snapshot().toolCalls).toBe(1);
    expect(budget.canRequestModel()).toBe(true);
    budget.consumeModelRequest();
    expect(budget.canRequestModel()).toBe(false);
  });

  it('stops at the deadline', () => {
    let t = 0;
    const budget = new RunBudget({ maxDurationMs: 1_000 }, () => t);
    t = 1_000;
    expect(budget.timedOut()).toBe(true);
    expect(budget.canRequestModel()).toBe(false);
  });
});

describe('ToolRegistry', () => {
  it('rejects duplicate names and builds a manifest without handlers', () => {
    const registry = makeRegistry();
    expect(() =>
      registry.register({
        ...(registry.get('get_portfolio_summary') as ToolDefinition),
      }),
    ).toThrow(/already registered/);

    const manifest = registry.manifest();
    expect(manifest.map((tool) => tool.name)).toEqual([
      'get_portfolio_summary',
      'get_sku_detail',
      'send_email',
    ]);
    expect(JSON.stringify(manifest)).not.toContain('handler');
  });

  it('validates arguments and results with zod', () => {
    const tool = makeRegistry().get('get_sku_detail')!;
    expect(validateArgs(tool, { sku: 'PER-1' }).ok).toBe(true);
    const bad = validateArgs(tool, {});
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues[0]).toContain('sku');
    expect(validateResult(tool, { sku: 'PER-1', velocity: 2 }).ok).toBe(true);
  });

  it('produces a stable canonical hash regardless of key order', () => {
    expect(resultHash({ b: 2, a: 1 })).toBe(resultHash({ a: 1, b: 2 }));
    expect(canonicalJson({ b: 2, a: [1, { d: 4, c: 3 }] })).toBe('{"a":[1,{"c":3,"d":4}],"b":2}');
  });
});
