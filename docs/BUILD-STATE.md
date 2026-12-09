# Build state — v1.2

**Living handoff file. Read it at the start of every session; rewrite it at the end.**
Keep it short. It is context, not documentation.

**Baseline:** v1.0 is fully implemented and verified — `./scripts/verify.sh fast` passes.
**Current phase:** none started. Next action: Session 0 (Foundation) — see
`docs/BUILD-PLAN.md` §3.2 for the brief.

---

## Phase status

| # | Session | Status | Gate |
| --- | --- | --- | --- |
| 0 | Foundation — schema, dual-write, seed, fixtures | ⬜ not started | `setup` + `verify.sh fast` |
| 1 | Engine v2 — censored demand, learned leads, z safety stock | ⬜ not started | `verify.sh fast` |
| 2 | Agent runtime — registry, loop, verifier, policy | ⬜ not started | `verify.sh full` |
| 3 | Tools + trace + approvals + scheduler wiring | ⬜ not started | AC-4, AC-6 |
| 4 | Demo surface — ROI, live trace, approvals, budget | ⬜ not started | AC-3, AC-5 |
| 5a | Inbound triage | ⬜ not started | AC-8, AC-10, AC-11 |
| 5b | Receiving + three-way match + exceptions | ⬜ not started | AC-12 |
| 6 | Telegram + autonomy ladder | ⬜ not started | AC-9, AC-15, AC-19 |
| 7 | Copilot + evaluation suite | ⬜ not started | AC-17, AC-20 |

Status values: ⬜ not started · 🟡 in progress · 🟢 green · 🔵 green but stubbed behind a fake · ⚪ cut

---

## Frozen contracts

Nothing frozen yet. Expected freezes:

- after Session 0 → `apps/api/prisma/schema.prisma`, the stock aggregate invariant
- after Session 1 → `packages/core/src/types.ts`
- after Session 2 → `packages/agent/src/registry.ts`, the tool list

Changing a frozen contract requires a line in "Decisions" below and a note in the phase brief.

---

## Decisions taken

| Date | Decision | Reason |
| --- | --- | --- |
| 2026-12-09 | Adopt SRS v1.2; v1.0 retained at `docs/SRS-v1.0.md` | Reviewer approved v1.2 |
| 2026-12-09 | Dual-write stock: `Product.currentStock/onOrder` stay as the single-store aggregate; `StockLevel` added alongside | Avoids rewriting every read path for a Stretch/P2 feature |
| 2026-12-09 | Keep `@nestjs/schedule`; do not adopt pg-boss | No FR or acceptance criterion tests durability |
| 2026-12-09 | Telegram long-poll for the demo, webhook also implemented | No public tunnel during recording |
| 2026-12-09 | Add `StockSnapshot(productId, date, onHand)` | FR-3 censoring and FR-46 backtest need opening stock; not in the SRS's own model |

---

## Known gaps / stubs

None. The repo is at the v1.0 baseline.

---

## Next session's first action

Write `docs/phases/P0-foundation.md` from the template, then start with the schema diff:
`Store`, `StockLevel`, `StockSnapshot`, `SupplierProduct`, then the `writeStock()` helper and the
seed dual-write.
