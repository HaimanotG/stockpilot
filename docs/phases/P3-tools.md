# Phase 3 — Tools, trace, approvals, scheduler

**Outcome (executed):** 🟢 All 27 tools are registered against the Phase 2 registry and the daily
run is a real `runAgent` loop. `verify.sh full` is green and AC-4/AC-6/AC-7 pass on the seeded
database.

## Goal

Put the runtime on the demo path: register every production tool, replace the v1.0 imperative
pipeline in `executeAnalysis` with `runAgent`, persist each step as an `AgentEvent`, stream it over
SSE, and make approvals idempotent. The scheduler and the command endpoint keep working.

## Read (only these)

- `docs/SRS.md` §5.3 (tool surface), §9.2 (FR-16–FR-23), §13 AC-4, AC-6, AC-7
- `docs/BUILD-STATE.md` (Phase 2 frozen contracts)
- `packages/agent/src/{loop,registry,policy}.ts`

## Build

1. `apps/api/src/tools/agent-tools.service.ts` — 27 tools with Zod args/results:
   - **R**: portfolio summary, at-risk list, SKU detail, explain risk, simulate order/delay/budget,
     compare suppliers, scorecard, open orders, inbox, signals, anomalies, price breaks, transfers,
     backtest (16).
   - **D**: draft POs (+approval +draft emails), draft supplier email, counter-offer, classification,
     ETA update, exception, preference.
   - **X**: send email, calendar event, Telegram, confirm receipt.
2. `apps/api/src/tools/tools.module.ts` — wires the tools to analysis/ai/integrations/POs/settings.
3. `apps/api/src/agent/analysis-planner.ts` — deterministic four-call script and a brief composed
   only from those results (`get_portfolio_summary` → `draft_purchase_orders` → `get_open_orders` →
   `find_anomalies`).
4. `executeAnalysis` — `runAgent({ policy: createPolicy(), level: 2, onStep })`; status is
   `WAITING_APPROVAL` when the draft tool returned an approval id, else `COMPLETED`.
5. `recordStep` — `AgentStep` → `AgentEvent` (`level` mapped from `status`), and
   `GET /api/agent/runs/:id/stream?after=N` (`@Sse`) replays then tails until the run leaves
   `RUNNING`.
6. Batch hygiene — a second run in the same day **reuses** the pending batch when units and value
   match, and **supersedes** it (`status: SUPERSEDED`, untouched DRAFT POs/emails `CANCELLED`) when
   the portfolio moved or no longer needs orders.

## Invariants held

- AC-4: 4 distinct tools, 10 streamed events, 9 draft POs (≤ 10), one approval, brief verified,
  final status `WAITING_APPROVAL`, **zero X calls** (script never requests one).
- Grounding: the brief is assembled from returned fields only; `stats.verified === true`.
- Same input + date → same steps, hashes and text; the tool layer adds no randomness.
- AC-6: approval sends all 9 emails, marks POs `SENT`, raises on-order by the ordered units and
  schedules follow-ups; a second approve returns **400** (atomic claim).
- AC-7: rejection cancels all 9 draft POs and their emails; nothing is sent.
- Scheduler: `POST /api/scheduler/daily-analysis` returns 401 without the token and a
  `WAITING_APPROVAL` run with it.
- `pnpm db:seed` and a fresh analysis still agree: 63 critical / 58 high / 127 medium, $133,609.04.

## Stubs (honest, not fake)

- `get_inbox` and `send_telegram` return "not configured in this build" — Phase 5a/6 wire the
  integrations.
- `find_transfer_options` reports the single-store demo constraint.
- The pure `threeWayMatch` helper (core, fixture-tested) gets its receipt/invoice routes and
  exception rows in Phase 5b; it is deliberately not exposed as a model tool.

## Do not

- Let the planner call `send_email`/`send_telegram`/`confirm_receipt` directly; the loop's policy
  gate is the only path.
- Recompute business numbers in the planner or the brief; every figure must come from a tool result.
- Change `loop.ts`, `verifier.ts` or `policy.ts` in this phase.

## Done when

```bash
./scripts/verify.sh full
```

plus a live smoke of `/api/agent/analyze` (WAITING_APPROVAL) and `/api/agent/runs/:id/stream`.

## Handoff

- `AgentStep` ↔ `AgentEvent` mapping is frozen; Phase 4 streams the same events in the console.
- Phase 5a/5b/6 add the stubbed integrations behind the existing tool names, not new names.
- Open SRS §16 questions still need reviewer answers: deadline/tier acceptance, and whether the
  demo mailbox is the simulator or a real inbox.
