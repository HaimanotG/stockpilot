# Phase 2 — Agent runtime

**Outcome (executed):** 🟢 `packages/agent` builds and 36 runtime tests pass; `verify.sh full` is
green. The package has no Prisma, Nest, fetch or model calls. Deviations: the loop adds an explicit
`gate` step (so blocked X calls are visible in the trace), and result fingerprints use FNV-1a rather
than sha256 to stay dependency-free.

## Goal

Build `packages/agent`: the bounded plan–act–observe loop, tool registry, budgets, numeric-grounding
verifier and autonomy policy. Pure TypeScript with injectable planner, clock and tools. No database,
no Gemini, no HTTP.

## Read (only these)

- `docs/SRS.md` §5.1–5.5, §9.2 (FR-16–FR-23)
- `docs/SRS-v1.2-GAP-ANALYSIS.md` §3.2
- `docs/BUILD-STATE.md`

## Build

`packages/agent/src/`

1. `types.ts` — `ToolDefinition`, `ToolManifest`, `ToolCall`, `Planner`, `PlannerRequest`,
   `AgentStep`, `AgentOutcome`, `PolicyRequest/Decision`, `AutonomyLevel`.
2. `budget.ts` — 12 tool calls · 25 model requests · 90 s wall clock, injectable clock.
3. `registry.ts` — register tool (name, class R|D|X, zod args/result, handler), manifest with JSON
   schema, `validateArgs`/`validateResult`, stable result hash.
4. `grounding.ts` — normalise and extract numbers, dates, identifiers and amounts; build the corpus
   from tool results; report ungrounded claims.
5. `verifier.ts` — `verifyText(text, results)` over grounding; one regeneration then template.
6. `policy.ts` — ladder 0–3, hard blocks, level-3 five-condition check, 15-minute hold.
7. `loop.ts` — `runAgent(options)`; X tools never execute without a policy decision; denied X calls
   become `approvals`; partial results on budget/timeout; `onStep` per event.
8. `fake-planner.ts` — `ScriptedPlanner` and a deterministic keyword router for the eval suite.
9. `index.ts` — public surface.

## Invariants (tested)

- The model can never execute an `X` tool without an `allow` decision; denial with
  `requiresApproval` produces an approval request carrying a deterministic idempotency key.
- `runAgent` stops at 12 tool calls / 25 model requests / 90 s and returns `status: 'partial'` with
  the steps collected so far.
- Invalid arguments or an invalid result become an `error` step; the loop continues and the planner
  sees the failure in history.
- A final answer with an ungrounded number, date or identifier triggers exactly one regeneration;
  a second failure returns the template fallback with `verified: false`.
- `1,250.50`, `ETB 1250.5` and `1250.50` all ground to `1250.5`; SKU matching is case-insensitive.
- Same run inputs → identical steps and text (no `Math.random`, no `Date.now` in the loop).
- Hard blocks (payments, new suppliers, above-tolerance price, terms changes, deletions,
  un-enabled language) hold at every autonomy level.

## Do not

- Add Prisma, Nest, fetch or Gemini to the package.
- Implement any of the 27 production tools here (Phase 3); tests use local fixtures.
- Put policy decisions in the model: the loop only reads `PolicyDecision`.

## Done when

```bash
pnpm --filter @stockpilot/agent build && pnpm --filter @stockpilot/agent test
./scripts/verify.sh full
```

with runtime tests covering the invariants above.

## Handoff

- Freeze the tool registry contract: Phase 3 registers the 27 tools against it.
- Record in `BUILD-STATE.md`: policy defaults, budget semantics, and how `approvals` map to
  `Approval` rows + SSE.
- Next: Phase 3 brief — tools, trace persistence, SSE, approval retry, scheduler.
