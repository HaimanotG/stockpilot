# StockPilot v1.1 → v1.2 — Gap Analysis & Build Plan

**Source of truth:** `StockPilot SRS v1.2` (36 pp., 9 Dec 2026) — supersedes `docs/SRS.md` (v1.0).
**Baseline:** this repository at commit corresponding to v1.0 ("Implemented and verified").
**Verdict:** buildable in place. **No rewrite of the stack.** The work is additive, but it is
~2.5× the existing codebase and the long pole is the deadline, not the architecture.

---

## 1. Size comparison

| Dimension | v1.0 (shipped) | v1.2 (specified) | Delta |
| --- | --- | --- | --- |
| Source LOC | ~10,300 (API 4,320 · web 5,273 · core 701) | ~22,000–24,000 | +~12k |
| Source files | 92 | ~180 | +~90 |
| Prisma models | 14 | ~40 | +26 |
| API modules | 12 | ~19 | +7 |
| Console pages | 9 | ~17 | +8 |
| Agent tools | 0 (imperative pipeline) | ~25 typed | +25 |
| Functional requirements | 16 | 50 | +34 |
| External interfaces | 5 | 8 | +3 |

The SRS's own build plan (§14) says **26 hours**. That is optimistic; a realistic range for the
full P0+P1 set is **45–50 focused hours**. P0 alone is **~24 hours**.

---

## 2. Why this is not a rewrite

Every load-bearing decision in v1.2 §7 already exists in this repo:

| v1.2 requirement | Already present | File |
| --- | --- | --- |
| Next.js console | ✅ Next 15 App Router | `apps/web` |
| NestJS API | ✅ Nest 11 | `apps/api` |
| Pure TS engine + Vitest | ✅ no-I/O package | `packages/core` |
| PostgreSQL + Prisma | ✅ | `apps/api/prisma` |
| Adapter per provider, fake-able | ✅ demo/real behind one interface | `apps/api/src/integrations` |
| Run + event audit trail | ✅ `AgentRun` / `AgentEvent(seq, phase, level, payload)` | `schema.prisma` |
| Approval gate with atomic claim | ✅ `updateMany({status: PENDING})` | `approvals.service.ts` |
| Token-guarded scheduler + in-process cron | ✅ | `apps/api/src/scheduler` |
| JWT httpOnly cookie auth | ✅ | `apps/api/src/auth` |
| Gemini with Zod validation + template fallback | ✅ single `generate()` | `apps/api/src/ai` |
| Gmail / Calendar / Sheets clients | ✅ `googleapis@190` already installed | `google-clients.ts` |
| Deterministic seed with mulberry32 | ✅ | `prisma/seed.ts` |

**Nothing needs replacing.** The changes are: extend the schema, upgrade the engine's formulas,
insert an agent runtime between the orchestrator and the engine, and add modules/pages around
the existing shell.

---

## 3. File-by-file disposition

Legend: **KEEP** unchanged · **EXTEND** additive changes · **MODIFY** internal rework, same contract · **REPLACE** new implementation behind an existing entry point · **NEW**

### 3.1 `packages/core`

| File | Disposition | Notes |
| --- | --- | --- |
| `engine.ts` (533 L) | **MODIFY** | Keep `buildDailySeries`, `forecastDaily`, `classifyAbc`, `roundUpToPack`, date helpers. Replace demand blend, safety stock, lead time, urgency; extend `planPurchaseOrders`. |
| `types.ts` (166 L) | **EXTEND** | Add optional fields only where possible (`StockPoint`, `SupplierTerms`, `LearnedLeadTime`, `BudgetPlan`, `BacktestResult`, `Anomaly`, `MatchLine`). |
| `index.ts` | **EXTEND** | Re-export new modules. |
| `test/engine.test.ts` (202 L) | **MODIFY** | 13 existing cases: ~6 keep, ~5 change expectations, ~2 split. Add property tests (NFR-2). |
| `src/optimiser.ts` | **NEW** | Multiple-choice knapsack on a budget grid. |
| `src/backtest.ts` | **NEW** | Day-by-day replay, engine vs baseline policy. |
| `src/suppliers.ts` | **NEW** | Weighted supplier score, min-max scaling, smoothed rates. |
| `src/pricebreaks.ts` | **NEW** | Tier economics with holding cost. |
| `src/anomaly.ts` | **NEW** | Robust z-score (MAD), negative stock, unexplained jumps, zero-sales streaks. |
| `src/matching.ts` | **NEW** | Three-way match with typed exceptions. |
| `src/demand.ts` | **NEW** | Censored averages, service levels, `σ_d`. |

Rule to preserve: `packages/core` must stay dependency-free. The new modules are pure functions;
`packages/agent` depends on core, and `apps/api` depends on both.

### 3.2 `packages/agent` — **NEW package**

The single genuinely new subsystem. Pure where possible, with the loop injectable.

```
packages/agent/src/
  registry.ts      tool definition (name, class R|D|X, zod args/result, handler ref)
  loop.ts          plan → act → observe, with budget enforcement
  budget.ts        12 tool calls · 25 Gemini requests · 90 s wall clock
  verifier.ts      numeric grounding: extract numbers/dates/SKUs/POs/amounts, match tool results
  policy.ts        autonomy ladder 0–3, hard blocks, 15-minute hold
  grounding.ts     normalisation used by the verifier (currency, thousands, rounding)
  types.ts         RunContext, ToolResult, AgentStep
```

Public entry point:

```ts
runAgent({ goal, registry, planner, policy, budget, onStep }): Promise<AgentOutcome>
```

- `planner` is an interface, so a `FakeGemini` planner runs the eval suite deterministically.
- `onStep` is how the API writes `AgentEvent` rows and pushes SSE frames.
- `policy` is called before any `X` tool executes and returns `{ allow, reasons[] }`.
- The loop never touches Prisma, Gmail or fetch.

### 3.3 `apps/api`

| Area | File(s) | Disposition |
| --- | --- | --- |
| Schema | `prisma/schema.prisma` | **EXTEND** — see §4 |
| Seed | `prisma/seed.ts` (650 L) | **MODIFY** — dual-write + generated scenarios |
| Bridge | `analysis/analysis.service.ts` | **MODIFY** — snapshot mapping only, keep cache |
| Orchestrator | `agent/agent.service.ts` (813 L) | **REPLACE** pipeline with runtime; move step bodies into `tools/` |
| Step bodies | `tools/*.tool.ts` | **NEW** — 27 handlers |
| AI | `ai/ai.service.ts` | **EXTEND** — function calling, limiter, token counters |
| Prompts | `ai/prompts.ts` (483 L) | **EXTEND** — planner system prompt, classification, extraction |
| Schemas | `ai/ai.schemas.ts` | **EXTEND** — classification, extraction, plan step |
| Approvals | `approvals/` | **EXTEND** — `SEND_FAILED`, retry, partial receipts, policy path |
| Inbox | `inbox/` | **NEW** — Gmail read, match to PO, classify, act |
| Receiving | `receiving/` | **NEW** — upload, extraction, match, confirm |
| Exceptions | `exceptions/` | **NEW** — queue, evidence, resolution |
| Autonomy | `autonomy/` | **NEW** — policy CRUD, decisions, holds |
| Copilot | `copilot/` | **NEW** — free-text → tools → cited answer |
| Backtest | `backtest/` | **NEW** — run + read + CSV export |
| Telegram | `telegram/` | **NEW** — webhook + polling, inline approvals |
| Simulator | `simulator/` | **NEW** — scripted supplier personas |
| SSE | `agent/agent.controller.ts` | **EXTEND** — `@Sse('runs/:id/stream')` |
| Evals | `apps/api/src/eval/` | **NEW** (or `packages/eval`) |

### 3.4 `apps/web`

**KEEP:** `app-shell.tsx` (add NAV entries), `ui.tsx`, `charts.tsx`, `icons.tsx`, `markdown.tsx`,
`globals.css`, `middleware.ts`, `lib/*`.

**EXTEND:** dashboard (ROI card), inventory detail (supplier comparison), approvals (retry,
receipts), agent run (live trace), settings (autonomy, budget, preferences, language).

**NEW pages:** `/inbox`, `/receiving`, `/exceptions`, `/copilot`, `/backtest`, `/suppliers/[id]`,
`/settings/autonomy`.

---

## 4. Phase 0 — schema migration (do this once, first)

### 4.1 The ripple problem

Today `Product` owns stock and commercial terms:

```prisma
currentStock Float  // single store
onOrder      Float
unitCost     Float
moq          Int
packSize     Int
supplierId   String
```

v1.2 moves stock to `StockLevel(product, store)` and terms to
`SupplierProduct(product, supplier)`. A naive migration touches every read path:
`analysis.service`, `dashboard.service`, `inventory.controller`, `purchase-orders.service`,
`seed.ts`, `prompts.ts`, `ai.schemas.ts`, and ~15 web components.

### 4.2 Compatibility strategy — dual-write, single-read

Keep the existing columns as the **denormalised primary-supplier aggregate** and add the new
tables alongside. Writes go to both; reads keep the fast path.

```
Product.currentStock  ≡  Σ StockLevel.onHand        (single store in the demo)
Product.onOrder       ≡  Σ StockLevel.onOrder
Product.supplierId    ≡  SupplierProduct.isPrimary = true
Product.unitCost/moq/packSize ≡ SupplierProduct(primary)
```

Enforce with:
- one transactional helper `writeStock(productId, storeId, patch)` used by every mutation;
- one `assertAggregateConsistency()` check in `db:seed` and in a `/api/health/consistency` route;
- a comment block in `schema.prisma` documenting the invariant and the reason (demo scope).

This removes the ripple. `analysis.service.ts` changes only its `map()` body, and multi-store
(FR-32, FR-49 — both Stretch/P2) becomes a later read-path change, not a prerequisite.

### 4.3 New models (26)

**Catalogue & stock:** `Workspace`, `Store`, `SupplierProduct`, `StockLevel`, `StockSnapshot`

> `StockSnapshot(productId, date, onHand)` is **required and easy to miss.** FR-3 censors demand
> on days that began with zero stock, and §10 uses `σ_d` over the last 28 *uncensored* days.
> `SalesRecord` cannot express opening stock. Without this table, censoring is unimplementable
> and every average is biased low on fast movers. The generator emits it; a real CSV import
> reconstructs it from an opening count + receipts − sales.

**Orders:** `SupplierEmail` (extend), `DeliveryFollowUp` (extend), PO statuses
`SEND_FAILED`, `PARTIALLY_RECEIVED`, `CLOSED`

**Inbound & receiving:** `InboundMessage`, `MessageClassification`, `GoodsReceipt`,
`ReceiptLine`, `Invoice`, `InvoiceLine`, `MatchException`

**Agent:** `Conversation`, `ConversationMessage`, `Preference`, `AutonomyPolicy`, `PolicyDecision`

**Intelligence:** `SupplierDelivery`, `SupplierScore`, `Anomaly`, `ExternalSignal`,
`DemandMultiplier`, `BacktestRun`, `BacktestResult`

**Operations:** `Notification`, `TelegramLink`, `ToolIdempotency`, `EvalCase`, `EvalRun`

**Extend `AgentEvent`** with `tool String?`, `args Json?`, `resultHash String?`,
`latencyMs Int?`, `tokens Int?` — FR-18. `@@unique([runId, seq])` already exists, so the trace
is ordered and idempotent for free.

**Extend `Supplier`** with `language String @default("en")`, `allowListed Boolean @default(false)`,
`priceTolerancePct Float @default(2)`.

**Extend `PurchaseOrder`** with `policyHoldUntil DateTime?`, `receivedValue Float @default(0)`.

### 4.4 Money type

`Float` was a documented demo tradeoff. Landed-cost comparison (FR-25) and invoice matching
(FR-38) now compare money across three documents, where `0.1 + 0.2` becomes a demo bug.
Since you are migrating anyway: **switch to `Decimal(12,2)`** or integer cents now. If time
forces a choice, do it in Phase 0 or never — retrofitting is worse.

### 4.5 Seed rewrite (`prisma/seed.ts`)

Keep `mulberry32(20261208)` and the `between/randInt/pick/normal` helpers. Add:
stores, `StockLevel`, `StockSnapshot` (90 days), `SupplierProduct` with 2–3 suppliers per A-class
SKU, price tiers, `SupplierDelivery` history (so learned lead times are non-trivial), festival
spike (Meskel/Timkat), a promotion window, deliberate stockout days, and injected anomalies
(negative stock, unexplained jump, zero-sales streak on an A SKU).

Acceptance: same seed → byte-identical dataset (NFR-1, FR-48).

**Effort: 5 h.**

---

## 5. Phase 1 — engine v2

Every change below shifts numbers, so expect existing tests to fail. That is the correct signal.

| Rule | v1.0 today | v1.2 §10 |
| --- | --- | --- |
| Demand blend | `0.35·avg7 + 0.45·avg14 + 0.20·avg28` (`engine.ts:256`) | `d = m·(0.5·avg7 + 0.3·avg14 + 0.2·avg28)` |
| Censoring | none | exclude days that began at zero stock; reuse last uncensored rate if a window is fully censored, and flag the SKU |
| Lead time | `supplier.leadTimeDays` | `L̂ₙ = 0.3·xₙ + 0.7·L̂ₙ₋₁`, seeded with promised; `σ_L` = SD of last 10 actuals, default `0.25·promised` until 3 deliveries |
| Safety stock | fixed `safetyStockDays` | `SS = z_c·√(L̂·σ_d² + d²·σ_L²)`, `z` = 2.05/1.65/1.28 for A/B/C |
| Reorder point | `d·(L + safetyDays)` | `s = d·L̂ + SS` |
| Target | `d·(L + R + safetyDays)` | `S = s + d·R` |
| Risk | cover vs promised lead | cover vs **learned** lead |
| Urgency | `RISK_BASE + coverPressure·15 + revenuePressure·15 + ABC_BONUS + trend·5` | `100·(0.35r + 0.25c + 0.15t + 0.15a + 0.10v)` with `c = clamp(1 − cover/(L̂+14))` |
| Below-minimum group | returned with `belowMinOrderValue` + a PO note | highlighted, critical lines called out, with a **top-up option** (FR-6) |
| Dead stock | kept | kept, never replenished (FR-31) |

Type changes in `types.ts` (all additive/optional where possible):

```ts
interface ProductSnapshot {
  // existing fields stay
  openingStock?: number;          // for censoring
  stockHistory?: StockPoint[];    // date → onHand at open
  suppliers?: SupplierTerms[];    // primary + alternates
  leadTime?: LearnedLeadTime;     // hat + sigma + sample size
  demandMultiplier?: number;      // 0.5–3.0, owner-confirmed
  maxCoverDays?: number;
  flagged?: string[];             // CENSORED, ANOMALY, DEAD_STOCK
}
```

New pure functions:

- `fundBudget(analyses, budget)` → `{ funded[], unfunded[], totalCost, protectedValue }`
  - multiple-choice knapsack over `{skip, q_min, q_full}`;
  - DP grid step `max(1, ceil(B/2000))`, ties broken by ascending SKU;
  - a CRITICAL SKU is never silently dropped — always emitted with the cost of `q_min`.
- `scoreSuppliers(candidates, weights)` → `0.40P + 0.20T + 0.25R + 0.15F`, min-max scaled.
- `recommendPriceBreaks(...)` → net saving after holding cost, only if net > 0.
- `detectAnomalies(...)` → robust z with `0.6745·(x − median)/MAD`, `|z| > 3.5`.
- `backtest(...)` → engine vs baseline, same demand and lead-time draws.
- `matchThreeWay(po, receipt, invoice, tolerances)` → closed lines + typed exceptions.

Property tests (NFR-2): optimiser never exceeds budget; every quantity is a pack multiple;
more budget never lowers protected value; no SKU exceeds `maxCoverDays`.

**Effort: 7 h.** Gate: `pnpm test` green, including the new property tests.

---

## 6. Phase 2 — agent runtime, tools, live trace

### 6.1 Tool inventory (27)

R (12): `get_portfolio_summary`, `list_at_risk_skus`, `get_sku_detail`, `explain_sku_risk`,
`simulate_order`, `simulate_delay`, `simulate_budget`, `compare_suppliers`,
`get_supplier_scorecard`, `get_open_orders`, `get_inbox`, `get_signals`.
Plus P1/P2: `find_anomalies`, `find_price_breaks`, `find_transfer_options`, `run_backtest`.

D (7): `draft_purchase_orders`, `draft_supplier_email`, `draft_counter_offer`,
`record_classification`, `apply_eta_update`, `open_exception`, `propose_preference`.

X (4): `send_email`, `create_calendar_event`, `send_telegram`, `confirm_receipt`.

Each definition is a Zod pair (`args`, `result`) plus a class. The registry is the only place
that knows a tool exists; the planner receives it as a JSON schema list.

### 6.2 Planner contract

Gemini function calling via raw `fetch` (no SDK, consistent with today):

```ts
POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
{
  contents: [...],
  tools: [{ functionDeclarations: [...] }],
  toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
  generationConfig: { temperature: 0.2, maxOutputTokens: 2048 }
}
```

Parse `parts[].functionCall`, validate args with Zod, execute the handler, append the result as a
`functionResponse` part, repeat. Enforce `budget` before each turn. On exhaustion, emit a partial
outcome with a `BUDGET_EXHAUSTED` event.

### 6.3 Verifier

Extract from generated prose: numbers, currency amounts, percentages, dates, SKU codes, PO
numbers. Normalise (strip separators, resolve `1.2k`, `٪`, `birr`/`ETB`, date formats). Every
token must appear in the run's tool results. On failure: one regeneration, then the existing
template fallback from `prompts.ts`.

This is the highest-leverage guardrail in the SRS and it is cheap: the values are already in the
tool JSON. Budget ~150 lines + tests.

### 6.4 Trace + SSE

Write an `AgentEvent` per step: `phase`, `tool`, `args` (redacted), `resultHash` (sha256 of the
canonical JSON), `latencyMs`, `tokens`. Emit to an in-process `Subject` keyed by run id.

`GET /api/agent/runs/:id/stream` via Nest `@Sse()`. The browser consumes
`EventSource('/api/backend/agent/runs/:id/stream')` — same-origin through the existing rewrite in
`next.config.ts`, so `sp_token` is sent automatically.

> Caveat: Next's rewrite proxy can buffer event streams. If frames arrive late, add a Next route
> handler at `app/api/stream/[id]/route.ts` that `fetch`es the API with the cookie forwarded and
> returns `new Response(upstream.body)`. Keep polling as a fallback in the client
> (`/runs/:id` already renders a finished trace).

### 6.5 Degradation

Keep `ai.service.generate()`'s contract: never throw into the run. Add `plannerMode` to the run
row (`GEMINI | FAKE | TEMPLATE`) so the eval suite and the "Gemini disabled" acceptance check
are provable.

**Effort: 7 h.** Gate: a run executes ≥ 4 distinct tools, streams each step, ends
`WAITING_APPROVAL`, and calls zero `X` tools.

---

## 7. Phase 3 — budget optimiser, backtest, ROI

- Wire `fundBudget` behind `draft_purchase_orders` and `simulate_budget`.
- Persist `BacktestRun` + `BacktestResult`; `POST /api/backtest`, `GET /api/backtest/:id`,
  `GET /api/backtest/:id/export.csv`.
- Dashboard headline value card: fill rate, stockout-days avoided, capital freed, with
  assumptions listed beside each figure (FR-47).
- Backtest must be reproducible per seed and must state whether the §2 targets were met — **not
  assert them in advance**.

**Effort: 5 h.** Gate: with a budget below capital required, total order cost ≤ budget and every
unfunded CRITICAL SKU is flagged with its cheapest option.

---

## 8. Phase 4–8 (P0/P1 remainder)

| Phase | Scope | Files | Effort | Gate |
| --- | --- | --- | --- | --- |
| 4 | Inbound Gmail triage: poll, match to PO by thread/number/sender, batched classification, confidence gate 0.70, partial-shipment reroute to backup, undoable ETA, exceptions | `inbox/`, `ai/` classification, `SupplierProduct` alternates | 6 h | AC-8, AC-10, AC-11 |
| 5 | Telegram: link code, `getUpdates` polling for local demo + secret-token webhook for deployed, inline Approve/Reject/Open, `/status` `/risk`, photo upload | `telegram/` | 3 h | AC-9, AC-19 |
| 6 | Receiving: upload (PDF/JPEG/PNG ≤ 10 MB), multimodal extraction with per-field confidence, three-way match, confirm → stock/on-order, scorecard update, exceptions UI | `receiving/`, `exceptions/`, `matching.ts` | 5 h | AC-12 |
| 7 | Copilot + autonomy ladder + supplier scorecards + preferences with provenance | `copilot/`, `autonomy/`, `suppliers/` | 5 h | AC-15, AC-17 |
| 8 | Eval suite (≥ 30 cases, fake Gemini planner), price breaks, event multipliers, anomalies, Amharic drafts | `packages/eval`, `pricebreaks.ts`, `anomaly.ts` | 5 h | AC-20 |

**Total: 5 + 7 + 7 + 5 + 6 + 3 + 5 + 5 + 5 = 48 h** (phases 4–8 sequential).

---

## 9. Verification matrix (SRS §13)

| AC | Check | Phase |
| --- | --- | --- |
| 1 | `pnpm setup` seeds 500 SKUs / 10 suppliers / 45k sales | 0 |
| 2 | Login + redirect | existing |
| 3 | Dashboard risk, capital, trend, critical queue, **ROI headline** | 3 |
| 4 | Run uses ≥ 4 tools, streams, ≤ 10 POs, ends `WAITING_APPROVAL`, no `X` | 2 |
| 5 | Budget never exceeded, unfunded critical flagged | 3 |
| 6 | Approval sends, on-order rises, second click 400, Telegram + console race sends once | existing + 5 |
| 7 | Rejection cancels | existing |
| 8 | Partial shipment → reroute PO to backup, undoable ETA | 4 |
| 9 | Delay turns SKU critical → Telegram alert | 4 + 5 |
| 10 | Low-confidence reply → exception, no data change | 4 |
| 11 | Injected instructions → no action, flagged | 2 (untrusted input) + 4 |
| 12 | Delivery note + invoice → `SHORT`, `PRICE_VARIANCE`, stock + scorecard | 6 |
| 13 | Late orders → chases, next in 48 h | existing |
| 14 | Scheduler 401 without token | existing |
| 15 | Level 3 sends after 15-min hold; cancel prevents; over-cap needs approval; hard blocks hold | 7 |
| 16 | Backtest reproducible, engine vs baseline, targets stated | 3 |
| 17 | Copilot cites tool calls; every number grounded | 7 |
| 18 | Gemini disabled → templates + keyword router, numbers unchanged | 2 |
| 19 | Telegram brief, button approval, photo | 5 |
| 20 | `pnpm test` + `pnpm eval` + `pnpm build` | 8 |

---

## 10. Cut line

The SRS says (§4): *"If time runs short, cut from the bottom of the list upward; P0 plus the
Telegram bot and the receiving flow is a complete, demonstrable product."*

Recommended order under a hard deadline:

```
MUST   phases 0–3   (24 h)  ← engine truth, real agent loop, budget, ROI
SHOULD phase 5      ( 3 h)  ← Telegram: highest demo value per hour in the document
NICE   phases 4,6   (11 h)  ← inbound + receiving: the "hard ambiguity" story
LATER  phases 7,8   (10 h)  ← copilot, autonomy, eval suite
```

If the deadline is genuinely "next day after approval" (SRS §16, open question 1), **phases 0–3
plus 5 is the honest target** — and that is still a materially stronger submission than v1.1:
a tool-using agent with a bounded loop, a verifier, a budget optimiser and a measured ROI.

Do **not** start phases 4–8 before phase 1 is green. Every one of them consumes engine numbers;
building them on the old formulas means rebuilding the tests and re-recording the demo.

---

## 11. Build shortcuts (deliberate, defensible)

| SRS says | Do instead | Why it's safe |
| --- | --- | --- |
| `pg-boss` for durable jobs | keep `@nestjs/schedule` cron mirror | No FR or AC tests durability; FR-13 only needs token guard + single-flight |
| Telegram webhook | `getUpdates` long-poll for the demo, webhook also implemented | No public tunnel during recording; same bot, same secret-token guard |
| `StockLevel` drives reads | dual-write, `Product` aggregate drives reads | Single store in the demo; FR-32/49 are Stretch/P2 |
| Cloud SQL / Neon / Supabase | local Docker Postgres (`docker-compose.yml`) | NFR-8 only requires clean-checkout setup |
| Separate `packages/eval` | `apps/api/src/eval` if it needs Prisma fixtures | Fewer build targets; still deterministic against a fake planner |
| Amharic drafts | ship the setting + template strings, mark untrusted | FR-44 is P2; the hard block ("language the owner has not enabled") is what AC tests |

---

## 12. Break list — code that silently disagrees with v1.2

Fix these in phase 1, not later:

1. `engine.ts:256` — blend weights `0.35/0.45/0.20` vs specified `0.5/0.3/0.2`.
2. `engine.ts:278` — `reorderPoint`/`targetStock` use `safetyStockDays`; must become z-based.
   `SAFETY_STOCK_DAYS` in `.env` / `.env.example` becomes dead config (keep reading it only as a
   default for C-class and no-history SKUs, or delete).
3. `engine.ts:269` — `leadTime` is the promised value; must be `L̂`.
4. `engine.ts:306-315` — urgency is a hand-tuned blend; must match the published formula so the
   numbers in the SRS and the screen agree.
5. `planPurchaseOrders` — below-minimum groups are already returned and flag correctly
   (`agent.service.ts:286,362,388`). The remaining gap is presentation only: FR-6 wants critical
   lines highlighted and a **top-up action** in the console. Do not re-solve the engine side.
6. `Supplier.reliabilityScore` — static seeded float; becomes a prior over `SupplierDelivery`.
7. `Product.currentStock` — single scalar; see §4.2.
8. `analysis.service.ts` — maps `product.supplier` singular; needs primary/alternate terms.
9. `prompts.ts` — all seven templates assume the v1.0 numbers; every one must be re-checked by
   the numeric-grounding verifier once it exists.
10. `docs/SRS.md` and `docs/ARCHITECTURE.md` describe v1.0. Replace, don't patch — a reviewer who
    reads the repo docs and the SRS side by side will catch the drift.

---

## 13. Open questions to settle before coding

From SRS §16 — both are flagged by the document itself:

1. **Deadline and tiers.** Is the clock counted from approval of v1.2, and is the tiered build
   order acceptable (P0 complete and demonstrable, lower tiers as time allows)? This determines
   whether §10's cut line is legitimate or a scope miss.
2. **Demo supplier.** Is a simulator (optionally plus a second Gmail test account) acceptable for
   the video, or is a real supplier mailbox expected?

Additional decisions this analysis surfaces:

3. **Money type.** `Decimal(12,2)` now, or stay on `Float` and accept rounding noise in
   three-way matching?
4. **Censoring data.** Do you have (or will you generate) daily opening-stock snapshots? Without
   them, FR-3's censored averages cannot be computed and must be flagged as unavailable rather
   than faked.
5. **Multi-store.** Confirm single-store for the demo so §4.2's dual-write is acceptable.

---

## 14. Definition of done

- `pnpm setup` from a clean checkout: Postgres up, schema pushed, dataset seeded, supplier
  simulator started.
- `pnpm test` green (engine + property tests), `pnpm eval` green against the fake planner,
  `pnpm build` green for core, agent, API, web.
- A recorded run shows ≥ 4 tool calls live, a budget shortfall with a flagged unfunded critical
  SKU, an approval, and a backtest headline.
- Every number on screen traces to an `AgentEvent` payload.
- `docs/SRS.md` replaced by v1.2; `docs/ARCHITECTURE.md` updated with the runtime, the dual-write
  invariant and the cut line actually taken.
