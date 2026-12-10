# Phase 4 — Demo surface

**Outcome (executed):** 🟢 Dashboard shows the backtest/ROI headline with assumptions and a CSV
export, the cash-crunch what-if funds lines under a cap and drafts them in one action, and the run
trace tails live over SSE. `verify.sh full` is green; AC-3 and AC-5 pass on the seeded dataset.

## Goal

Make the value visible on the console: the ROI headline (FR-46/47), the budget what-if (AC-5) and
a trace that streams while the agent is still working (AC-4's "live" clause).

## Read (only these)

- `docs/SRS.md` §2.2, §6.E, §6.G, §10.5, §10.9, §13 AC-3/AC-5
- `docs/BUILD-STATE.md`
- `apps/web/src/app/(app)/dashboard/page.tsx`, `components/ui.tsx`, `lib/api.ts`

## Build

1. **`apps/api/src/dashboard/roi.ts`** — replay every SKU over the same 90 days with
   `replayBacktest`, aggregate units/SKU-days (not averages of percentages), compute the four §2.2
   targets and the assumption list.
2. **`GET /api/dashboard/roi.csv`** — metric, target and assumption rows with a download filename.
3. **`apps/api/src/analysis/budget.ts` + `analysis.controller.ts`** — shared budget candidates;
   `GET /api/analysis/budget?budget=N` returns funded counts/value, every unfunded critical SKU and
   the cost of its cheapest option.
4. **`draft_purchase_orders` budget enforcement** — the optimiser chooses SKUs, but PO lines are
   charged at pack-rounded quantities, so lines are taken risk-first until the cash runs out; the
   batch total can never exceed the cap.
5. **`POST /api/agent/analyze { budget }`** — the what-if turns into real drafts through the same
   deterministic planner (the budget is passed to the draft tool).
6. **Web** — `RoiCard` (headline, target rows, assumptions, CSV), `BudgetPlanner` (debounced
   simulation, unfunded-critical list, "Draft within budget"), `LiveTrace` (SSE tail with a final
   `done` event so a finished run cannot become a reconnect loop).

## Evidence

- AC-3: `/dashboard` 200 with the ROI card and the what-if card; API dashboard includes `roi`.
- AC-5: budget 50,000 → order cost **49,899.58**, 16 unfunded critical SKUs listed with cheapest
  option cost; a budget-driven run drafted 6 POs at **49,899.58**, ending `WAITING_APPROVAL`.
- ROI on seeded data: fill 99.85% vs 97.59%, stockout-days 19 vs 1,465, inventory −21.5%,
  capital freed $81,156, revenue protected $127,326; all four targets met.
- SSE replays 10 events then `event: done`.
- Dashboard latency stays ~20 ms warm (portfolio + replay share the cached snapshot set).

## Decisions recorded

- SRS §16 q1 (deadline/tier): deadline counts from SRS approval; the §4 tier order stands, P0
  complete and demonstrable first, lower tiers as time allows.
- SRS §16 q2 (demo supplier): the simulator is acceptable for the video; a real mailbox is not
  required.

## Do not

- Compute ROI per request from the DB; reuse the portfolio cache and replay only in memory.
- Average fill rates as percentages across SKUs; aggregate units first.
- Let the budget run exceed the cap because a pack-rounded line is bigger than the funded option.

## Done when

```bash
./scripts/verify.sh full
```

plus live smoke of `/dashboard`, `/api/dashboard/roi.csv`, `/api/analysis/budget` and the SSE tail.

## Handoff

- Phase 5a (inbound) and 5b (receiving) add routes behind the same approval/PO data.
- The demo path for the video: dashboard → what-if → draft → approval → trace.
