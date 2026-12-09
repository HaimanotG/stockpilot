# Phase 1 — Engine v2

**Outcome (executed):** 🟢 `verify.sh full` passes; 46 core tests; live API reads opening stock and
supplier deliveries through `apps/api/src/analysis/portfolio-source.ts`. Seeded dashboard: 63
critical / 58 high / 127 medium, $133,609.04 capital. The one deviation from the brief below is that
`apps/api/src/analysis` was wired in this phase: leaving it out made every product detail claim
"no opening-stock history" and hid the censoring the seed is built to demonstrate.

## Goal

Replace the v1.0 heuristics with the v1.2 deterministic rules from SRS §10, in pure code with fast
tests. No database, no HTTP, no model.

## Read (only these)

- `docs/SRS.md` §10.1–10.5, §10.9
- `docs/BUILD-STATE.md`
- `packages/core/src/{types,engine}.ts`
- `packages/core/test/fixtures/{README.md,demand,optimiser,backtest}.json`
- `packages/core/test/engine.test.ts`

Do not read the web app, `agent.service.ts` or any Prisma file.

## Frozen

- `apps/api/prisma/schema.prisma` (Phase 0)
- The stock aggregate invariant
- The fixture files: they are the specification. If a formula and a fixture disagree, the fixture is
  right and the formula is the bug.

## Build

1. `types.ts` — additive only:
   - `StockPoint { date, onHand }` and `DeliveryObservation { receivedAt, promisedDays, actualDays, fillRate? }`
   - `ProductSnapshot.stockHistory?: StockPoint[]`, `SupplierRef.deliveries?: DeliveryObservation[]`
   - `ProductAnalysis` gains the v1.2 fields listed in §"New outputs" below
   - `BudgetLine`, `BudgetOption`, `BudgetDecision`, `BudgetPlan`, `BacktestInput`, `BacktestReport`
2. `demand.ts` — censored averages: `avg7/14/28`, blend `d = m(0.5·avg7 + 0.3·avg14 + 0.2·avg28)`,
   `trend`, censored-day counts, fully-censored fallback (reuse the most recent uncensored 7-day
   block and flag), and the uncensored series for σ.
3. `lead-time.ts` — `L̂` EWMA (0.3 new, 0.7 prior, seeded by the promise), `σ_L` from the last ten
   actuals, `0.25 × promised` until three deliveries exist.
4. `optimiser.ts` — multiple-choice knapsack over {skip, min, full} on a budget grid of
   `max(1, ceil(B/2000))`, exact DP, ties by ascending SKU, unfunded CRITICAL always reported with
   its cheapest option cost.
5. `backtest.ts` — replay the engine (s,S) policy and the baseline heuristic on the same demand:
   fill rate, stockout-days, average inventory value, capital freed, revenue protected.
6. `engine.ts` — wire 2–3 into `analyzeProduct`/`analyzePortfolio`; §10.4 risk and urgency
   (`0.35r + 0.25c + 0.15t + 0.15a + 0.10v`); `planPurchaseOrders` uses the learned lead time.
7. Rewrite `test/engine.test.ts` to the v1.2 numbers and add `test/demand.test.ts`,
   `test/optimiser.test.ts`, `test/backtest.test.ts`, `test/lead-time.test.ts`.

## Invariants (tested)

- A day with opening stock 0 never contributes to any average.
- If the whole 7-day window is censored, `avg7` equals the most recent uncensored 7-day average and
  the SKU is flagged.
- `SS = z·sqrt(L̂·σ_d² + d²·σ_L²)` with z = 2.05 / 1.65 / 1.28 for A / B / C.
- `q = 0` when `P > s`; otherwise `q = roundUpToPack(max(S − P, MOQ), packSize)`.
- The optimiser never exceeds the budget; total value equals the fixture; unfunded CRITICAL is present.
- The backtest replays the same demand for both policies and matches the fixture exactly.
- Same input + same date → identical output (no `Math.random`, no `Date.now`).

## Do not

- Add a dependency, a model call, or a DB read inside `packages/core`.
- Rename existing `ProductAnalysis` fields; only add.
- Treat missing `stockHistory` as uncensored silently: set `censoringAvailable: false` and add a
  reason.

(Deviation taken: the analysis service was wired to the new history feed so the live product shows
the censored numbers. `packages/core` itself still has no I/O.) Wire the real snapshot feed in Phase 3.

## Done when

```bash
./scripts/verify.sh fast
```

plus the fixture expectations pass exactly (2-decimal comparison), and `analyzePortfolio` on
`portfolio.json` returns 8 analyses with finite numbers.

## Handoff

- Freeze `packages/core/src/types.ts` and the fixture files.
- Record in `BUILD-STATE.md`: safety-stock fallback (`d × safetyStockDays`) only when fewer than 14
  uncensored days exist; forecast still uses the raw series (narrative only).
- Next: Phase 2 brief — agent runtime + `FakePlanner`, no DB.
