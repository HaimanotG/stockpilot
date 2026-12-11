# Build state — v1.2

**Living handoff file. Read it at the start of every session; rewrite it at the end.**
Keep it short. It is context, not documentation.

**Baseline:** v1.0 is fully implemented and verified — `./scripts/verify.sh fast` passes.
**Git:** baseline `cdda102`, P0 `d7417bf`, P1 `3c83007`, P2 `f69cfc3`, P3 `0aa2173`, P4 `2ea8efa`,
P4b `e0c0460`, P4c `61b8ad9`, P5a `54b8b14`, P5c `e0fbcfb`, P6 `c730e9d`, P7a `b416c78`;
Phase 7b and the Phase 8 audit ship with this file (latest commit in `git log`).
**Current phase:** v1.2 complete and audited. Next work, if any, is the backlog in
`docs/SUBMISSION.md` — start with a scheduled Gmail mailbox poller.

---

## Phase status

| # | Session | Status | Gate |
| --- | --- | --- | --- |
| 0 | Foundation — schema, dual-write, seed, fixtures | 🟢 green | `setup` + `verify.sh fast` |
| 1 | Engine v2 — censored demand, learned leads, z safety stock | 🟢 green | `verify.sh full` |
| 2 | Agent runtime — registry, loop, verifier, policy | 🟢 green | `verify.sh full` |
| 3 | Tools + trace + approvals + scheduler wiring | 🟢 green | AC-4, AC-6, AC-7 |
| 4 | Demo surface — ROI, live trace, approvals, budget | 🟢 green | AC-3, AC-5 |
| 4b | Decision copilot, inbound simulator, eval suite | 🟢 green | AC-17, AC-11, AC-20 |
| 4c | Receiving + three-way match + exceptions queue | 🟢 green | FR-37–FR-40, AC-12 |
| 5a | Persisted inbound triage + apply/undo | 🟢 green (simulator source); Gmail/webhook next | AC-8, AC-10, AC-11 |
| 5b | Delivery-note extraction in front of the match | 🟢 green (template + optional Gemini vision) | FR-37, AC-12 |
| 5c | Autonomy ladder + policy center + 15-min hold | 🟢 green | AC-15, AC-19 |
| 6 | Telegram channel (brief, alerts, approvals, photo) | 🟢 green (demo mode); live bot needs a token | AC-9, AC-19 |
| 7 | Copilot + evaluation suite | 🟢 deterministic copilot + eval shipped; live Gemini optional | AC-17, AC-20 |
| 7a | Delivery-note extraction (template + optional vision) | 🟢 green | FR-37 |
| 7b | Gmail-shaped inbound webhook + demo guide | 🟢 green | FR-29–FR-32 |
| 8 | Clean-volume audit, reset fix, submission notes | 🟢 green | NFR-8, AC-1 |

Status values: ⬜ not started · 🟡 in progress · 🟢 green · 🔵 green but stubbed behind a fake · ⚪ cut

---

## Frozen contracts

- **`apps/api/prisma/schema.prisma`** — frozen after Phase 0. Additive changes still need a
  decision entry here; changing an existing column or relation needs a migration plan.
- **Stock aggregate invariant** — `Product.currentStock === Σ StockLevel.onHand` and
  `Product.onOrder === Σ StockLevel.onOrder`. `apps/api/src/common/stock.ts` is the only writer.
  Guarded by `GET /api/health/consistency` and asserted inside the seed.
- **`SalesRecord` uniqueness** — `@@unique([productId, storeId, date])`; every writer must supply
  `storeId` or `skipDuplicates` silently stops skipping.
- **`packages/core/src/types.ts` + `test/fixtures/*.json`** — frozen after Phase 1. Fixtures are the
  specification: when a formula and a fixture disagree, the fixture is right.
- **`apps/api/src/analysis/portfolio-source.ts`** — the only place that decides which history the
  engine sees (window, censoring, delivery history). API and seed both read through it.
- **`packages/agent` registry contract** — tools declare name, class R|D|X, zod args/result and a
  handler; the planner sees only `manifest()`. Phase 3 registers the 27 tools against it without
  changing `loop.ts`, `verifier.ts` or `policy.ts`.

Phase 3 freezes the tool registry and the `AgentStep` shape (it maps 1:1 to `AgentEvent`).

- **Tool surface** — the 27 names/classes of SRS §5.3 (16 R · 7 D · 4 X, including
  `confirm_receipt`). Later phases fill stubs behind the same names; renaming a tool breaks the
  planner script, the trace and the evaluation baseline.
- **`AgentStep` ↔ `AgentEvent`** — `sequence → seq`, `status ok|error|blocked → info/success|warn|error`,
  `args/resultHash/latencyMs/tokens` copied. `draft_purchase_orders.approvalId` is what flips the run
  to `WAITING_APPROVAL`.

Phase 4 freezes the value surface.

- **`apps/api/src/analysis/budget.ts`** — `budgetCandidates()` is the single source of planner lines
  for both the budget endpoint and `draft_purchase_orders`; adding a field here changes AC-5 output.
- **ROI is replay, not a table** — `computeRoi()` derives every figure from the cached portfolio;
  no ROI column, no stored report. `RoiReport` is the API/web contract (`apps/web/src/lib/types.ts`).
- **ROI aggregate rule** — sum units and SKU-days first, divide at the end. Never average
  per-SKU percentages (a small SKU must not weigh as much as an A-class one).
- **SSE framing** — a finished run ends with `event: done`; the browser must not reconnect to a
  terminal run.

Phase 4b freezes the intelligence surface.

- **Copilot answers are composed, not generated** — `composeCopilotAnswer()` emits only fields from
  the run's tool results; the loop's verifier must return `verified: true` before the answer is
  stored. Adding an intent means adding a composer branch and an eval case.
- **Copilot is read-only** — level 1, no D or X tool. A question may not draft, send or change data.
- **Reply classifier contract** — `{ intent, confidence, fields, suspicious, rationale }` for the
  eight SRS intents. Below `0.70`, or `suspicious`, the caller must open an exception and change
  nothing (FR-35, AC-10, AC-11). The 24 labelled eval cases are the regression baseline.
- **Evaluation gate** — `pnpm eval` runs in `verify.sh full`; a change that lowers reply accuracy
  below 90% or breaks a policy veto is a failed build, not a note.
- **Simulator writes nothing on the preview path** — since 5a it persists an `InboundMessage`, but no
  stock, PO date or email changes until `apply` is called.

---

## Decisions taken

| Date | Decision | Reason |
| --- | --- | --- |
| 2026-12-09 | Adopt SRS v1.2; v1.0 retained at `docs/SRS-v1.0.md` | Reviewer approved v1.2 |
| 2026-12-09 | Dual-write stock: `Product.currentStock/onOrder` stay as the single-store aggregate; `StockLevel` added alongside | Avoids rewriting every read path for a Stretch/P2 feature |
| 2026-12-09 | Keep `@nestjs/schedule`; do not adopt pg-boss | No FR or acceptance criterion tests durability |
| 2026-12-09 | Telegram long-poll for the demo, webhook also implemented | No public tunnel during recording |
| 2026-12-09 | Add `StockSnapshot(productId, storeId, date, onHand)` | FR-3 censoring and FR-46 backtest need opening stock; not in the SRS's own model |
| 2026-12-09 | Keep `Float` for money; do **not** move to `Decimal` | Three-way match compares inside a 0.5% tolerance, so float error is irrelevant; a migration would touch every service, schema and prompt for no acceptance gain |
| 2026-12-09 | Reset the demo database rather than write a data migration | `SalesRecord.storeId` is required; the demo data is regenerable and `docker compose down -v` is cheaper and safer |
| 2026-12-09 | Seed sales are **censored demand**: the stock walk caps sales at opening stock | Without this, sales history exceeds stock and FR-3/FR-46 have nothing real to compute against |
| 2026-12-09 | `SupplierDelivery` rows are generated by the same walk that generates snapshots | Lead-time history and stock history then describe the same events, instead of two unrelated fictions |
| 2026-12-09 | Do not add 45k snapshots to the portfolio `include` | 45,000 rows per dashboard request for a relation nothing reads yet; Phase 1 adds a targeted query |
| 2026-12-09 | Phase 1 exception: the analysis service reads opening stock and deliveries through a new `portfolio-source.ts` | Without it every product detail would claim "no opening-stock history" and ignore the seeded censoring — the phase would ship a visible regression |
| 2026-12-09 | Delivery history is shared per supplier, not per SKU | Lead time is a supplier property (SRS §10.2); 500 copies of the same 306-row array would bloat the cached portfolio |
| 2026-12-09 | The seed computes its summary **after** open POs are placed | POs change `onOrder`, which is part of the stock position; computing earlier made the seeded activity feed disagree with the dashboard ($126k vs $134k) |
| 2026-12-09 | `optimiser.json` MEDIUM line value corrected 25.2 → 14.4 | The hand calculation used the LOW risk weight; the fixture was the bug, not the DP |
| 2026-12-09 | Agent policy defaults: order cap 5,000, daily cap 15,000, reliability ≥ 0.90, ≥ 5 deliveries, 2% price tolerance, 15-minute hold | The SRS fixes the shape but not the numbers; these are demo-sized and live in one `PolicyConfig` |
| 2026-12-09 | Level ≤ 2 queues X calls as approvals; level 3 executes only with full effect facts | "Never callable by the model" means the loop must deny without a policy `allow`, not trust the planner |
| 2026-12-09 | Idempotency keys are `${runId}:${callIndex}:${tool}` | No randomness or clock: a retry of the same run reproduces the same key |
| 2026-12-09 | Result fingerprints use FNV-1a over canonical JSON, not sha256 | Keeps `packages/agent` free of Node builtins; the trace only needs a stable comparison hash |
| 2026-12-09 | `draft_purchase_orders` is the only D tool that also creates the approval, the draft emails and the POs | AC-4 needs one batch (POs + approval + brief) from a single tool result, and the run must end with zero X calls |
| 2026-12-09 | The daily run uses a deterministic `AnalysisPlanner`, not Gemini | Reproducible trace, no rate limits, and the brief is composed only from tool results so grounding always passes; the live planner can replace it behind the same interface |
| 2026-12-09 | A second analysis on the same day reuses today's pending batch when units and value match; otherwise the old batch is superseded (DRAFT POs/emails cancelled, approval `SUPERSEDED`) | Prevents duplicate supplier orders and prevents the owner approving a batch the latest portfolio no longer supports |
| 2026-12-09 | Tool registry starts at **27** names (not 26) because `confirm_receipt` is the SRS-mandated X addition; `threeWayMatch` stays a core helper, not a model tool | Matches SRS §5.3 exactly; receiving/matching are service flows (Phase 5b), not planner actions |
| 2026-12-09 | SRS §16 q1 answered: the deadline counts from SRS approval; the §4 tier order stands (P0 complete and demonstrable first) | Reviewer delegated; this is the only reading consistent with "P0 complete and demonstrable" in §4 |
| 2026-12-09 | SRS §16 q2 answered: the supplier **simulator** is the demo supplier; a real Gmail mailbox is optional, not required | Keeps the recorded demo offline and reproducible; a real mailbox would add credentials and flakiness for no acceptance gain |
| 2026-12-09 | Budget drafts take PO lines **risk-first until the cash runs out**, not "every SKU the optimiser funded" | The optimiser prices an option, a PO line is pack-rounded and can be larger; line-level admission is the only way AC-5's cap holds |
| 2026-12-09 | ROI compares revenue at **unit price** for the extra units sold (not margin) | The SRS says "revenue protected"; margin is already reflected in capital freed. Label the number as revenue |
| 2026-12-10 | The copilot is a deterministic router over read tools, not a free-form chat | Makes AC-17 citations reproducible and keeps the verifier meaningful; live Gemini can replace the `Planner` behind the same interface |
| 2026-12-10 | Copilot answers never compute a new number or percentage | Any derived figure (e.g. "12% fewer") would be ungrounded; the engine returns the raw counts and the composer prints them |
| 2026-12-10 | The reply classifier is the offline default and the eval baseline; Gemini structured output is optional | AC-18 requires the system to work with Gemini disabled, and a deterministic classifier can be measured exactly |
| 2026-12-10 | Injected instructions set confidence 0 and `intent: OTHER`; they are never applied | AC-11 is a hard rule, not a model judgement |
| 2026-12-10 | The simulator persisted no rows in 4b; since 5a every simulated reply is an `InboundMessage` with an applied-change record | Kept 4b additive; 5a added the persisted message, undo and audit trail |
| 2026-12-10 | Three-way match compares against **remaining** PO quantity, not the original order | A second partial delivery must not be reported as short against the full order |
| 2026-12-10 | A dirty match writes exceptions but no stock and no PO status change | FR-39 applies a receipt only after the owner confirms; the match is the gate |
| 2026-12-10 | Every applied receipt line records a `SupplierDelivery` | FR-39 requires the real lead time and fill rate; this feeds the learned lead time without a separate job |
| 2026-12-10 | Only an ETA change may auto-apply from an inbound reply; the commercial follow-up still needs approval | FR-35 allows internal undoable updates; an expedite, reroute or reply is outbound |
| 2026-12-10 | Inbound rows are the source of truth; the simulator writes them, `get_inbox` reads them | Keeps one path for simulator, webhook and future Gmail poller |
| 2026-12-10 | Level 3 is enforced by `assessPolicy`, not by the UI; the page only mirrors its result | The model and the click path must not be able to widen their own authority |
| 2026-12-10 | A passing level-3 send is held, not sent; `SCHEDULED` emails are released by cron or the owner | FR-42's cancellable window is real, and the demo can show both cancel and release |
| 2026-12-10 | Policy uses the supplier's contracted reliability, not the raw last-10 on-time rate | The seeded delivery history is deliberately harsh; the contract score is the commercial fact the owner set |
| 2026-12-10 | Telegram shares one handler between the webhook and the console simulator | AC-9/AC-19 can be demonstrated offline, and a real token changes delivery only, not behaviour |
| 2026-12-10 | Inbound Telegram updates use long-polling when no webhook is registered | A local API has no public URL, so the bot could send but never receive commands; polling and the webhook feed the same handler |
| 2026-12-10 | Telegram approval calls the same atomic `approve` as the console | A tap on both channels cannot send twice (AC-6) |
| 2026-12-10 | Extraction produces candidates only; the three-way match and `apply` are unchanged | FR-37 is an input path, not a second way to move stock |
| 2026-12-10 | The template document is composed from the PO, never invented | A demo price or quantity must trace to a real order line |
| 2026-12-10 | An unresolved SKU blocks apply until the owner maps it | FR-37 requires owner confirmation; guessing a SKU is a stock error |
| 2026-12-10 | Inbound ingest and the simulator share one classifier and one apply path | A webhook must not be a second, weaker way into the agent |
| 2026-12-10 | `messageId` is the dedupe key; a replay returns the stored row | Gmail retries; double-ingesting a delay could move a date twice |
| 2026-12-10 | The documented setup command is `pnpm run setup` | `pnpm setup` is a pnpm built-in and silently does not run the workspace script |
| 2026-12-10 | A full-capital approval consumes the daily level-3 cap | The cap is real money sent today, not a per-batch rule; the page shows the reason |
| 2026-12-11 | Gemini function calling is the default planner when a key exists; the deterministic planners stay as the fallback | FR-17/FR-21 ask for a model that chooses tools; a transport or parse failure must not stall the run or change a number |
| 2026-12-11 | The Gemini planner filters class-X tools from its declarations and strips `$schema`/`additionalProperties` | The loop and policy still own external effects; Gemini rejects the schema keywords Zod emits |
| 2026-12-11 | A tool that already ran twice is removed from the declaration list, and at 10 calls the planner must answer | Protects the loop's 12-call budget and prevents an evidence loop from ending the run with no brief |
| 2026-12-11 | In analysis mode, a premature final answer triggers one corrective turn forced to the next required tool | The brief cannot claim a review whose reads/drafts never ran |
| 2026-12-11 | The Gmail poller feeds `InboxSimulatorService.ingest` with the Gmail message id as `externalId` | Keeps one classifier and one apply path; the read label plus the id make replay safe |
| 2026-12-11 | One poll runs at a time; cron and the manual button share the promise | A cron tick racing a click would double-ingest before the read flag is set |

---

## Seeded dataset (deterministic, mulberry32(20261208))

| Fact | Value |
| --- | --- |
| Products / suppliers / stores | 500 / 10 / 1 (`ADD-01 Addis Main`) |
| Sales rows | 45,000 (90 days × 500) |
| Snapshots | 45,000 · 319 zero-stock SKU-days (2026-12-10 seed) |
| Supplier terms | 600 (500 primary + 100 alternates, 10 with price tiers) |
| Deliveries | 3,067 · includes planted `actualDays ≠ promisedDays` |
| Planted anomalies | 1 negative on-hand reading, 1 unexplained +40 jump, 1 A-class SKU with 7 zero-sales days |
| Summary at 2026-12-10 seed | 61 critical · 57 high · 134 medium · capital required $96,315.61 |
| Determinism | two consecutive seeds give identical counts and sums (verified) |

Seed fails loudly if the aggregate invariant drifts or fewer than 8 zero-stock days exist.

---

## Known gaps / stubs

- Telegram is fully wired in demo mode; live delivery needs `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`.
- The inbound webhook accepts Gmail-shaped payloads **and** a Gmail poller reads supplier mail every
  10 minutes (or on demand at `POST /api/agent/inbox/poll`); both need Google OAuth to reach a real
  mailbox. The simulator stays the offline path.
- `find_transfer_options` reports the single-store demo constraint.
- Extraction is live for the template path and the Gemini vision path; the console has no multipart
  upload yet and Telegram photos are filed but not downloaded. Partial receipts still go through
  supplier comms rather than a short receipt, by design.
- The autonomy ladder is exposed at `/policy` with a level-3 send and a cancellable hold.
- Runs use the Gemini function-calling planner when `GEMINI_API_KEY` is set (`AGENT_PLANNER=auto`);
  the deterministic `AnalysisPlanner`/`CopilotPlanner` remain the fallback and keep the same
  grounding/verifier path. Planner failures hand the remainder of the run to the fallback, and
  repeated tools are suppressed to protect the 12-call budget.
- `GET /api/dashboard` replays 90 days × ~500 SKUs on the request that builds the portfolio; it is
  ~20 ms warm because the portfolio is cached. If the cache is ever removed, move the replay behind it.
- `scripts/gen-fixtures.cjs` generates `packages/core/test/fixtures/portfolio.json` deterministically.
  Existing series must not change when it is re-run.

---

## Engine v2 facts (Phase 1)

`d = m(0.5·avg7 + 0.3·avg14 + 0.2·avg28)` over uncensored days · `L̂ = 0.3x + 0.7L̂` seeded by the
promise · `SS = z√(L̂σ_d² + d²σ_L²)`, z 2.05/1.65/1.28 · order only when `P ≤ s`, then
`roundUpToPack(max(S−P, MOQ), pack)` · optimiser = exact multiple-choice knapsack · backtest replays
`(s,S)` vs a cover-days baseline. Seeded dashboard: 63 critical / 58 high / 127 medium, $133,609.04.

---

## Agent runtime facts (Phase 2)

| Contract | Value |
| --- | --- |
| Budgets | 12 tool calls · 25 model requests · 90 s; injected clock |
| Entry point | `runAgent({ runId, goal, registry, planner, policy, level, budget, onStep })` |
| Planner | `next(request) → { kind: 'call' | 'final' }`; only sees `manifest()` + history |
| Step shape | `sequence, phase, level, status, tool, args, result, resultHash, latencyMs, tokens` |
| X tools | deny without a policy `allow`; `requiresApproval` produces an `AgentOutcome.approvals` entry |
| Grounding | numbers/dates/identifiers/amounts must exist in successful tool results; one regeneration, then template |
| Defaults | level 1 in the loop; app config should pass level 2 |

Tests: 36 runtime cases (`packages/agent/test/runtime.test.ts`).

---

## Tool surface facts (Phase 3)

| Contract | Value |
| --- | --- |
| Tools | 27: 16 R · 7 D · 4 X (`confirm_receipt` is the X addition) |
| Daily script | `get_portfolio_summary` → `draft_purchase_orders` → `get_open_orders` → `find_anomalies`; 4 tool calls, 5 model requests, brief verified |
| Run status | `WAITING_APPROVAL` if the draft returned an approval id, else `COMPLETED`; X tools never called at level 2 |
| Trace | every `AgentStep` is an `AgentEvent`; `GET /api/agent/runs/:id/stream?after=N` (`@Sse`) replays then tails |
| Approval | atomic `PENDING → APPROVED` claim (second call 400); sends every email, POs → `SENT`, on-order += ordered units, follow-ups scheduled |
| Supersede | stale same-day pending batch → approval `SUPERSEDED`, untouched DRAFT POs/emails `CANCELLED` |
| Scheduler | `POST /api/scheduler/{daily-analysis,supplier-followup}` 401 without `x-scheduler-token`; token from `.env` (quoted value is fine) |

Core helpers added in this phase (fixture-tested, 66 core tests): supplier score `0.40P+0.20T+0.25R+0.15F`,
price-break net benefit with cover/budget gates, robust-z anomaly flags, seven-typed three-way match.

---

## Value surface facts (Phase 4)

| Contract | Value |
| --- | --- |
| ROI endpoint | `roi` inside `GET /api/dashboard`; `GET /api/dashboard/roi.csv` downloads metric/target/assumption rows |
| Seeded ROI (2026-12-10 seed) | fill 99.74% vs 97.37% · stockout-days 39 vs 1,614 · inventory −28.2% ($378,984 → $272,080) · capital freed **$106,904.85** · revenue protected **$139,795** · 4/4 targets met. Seed-dependent; re-derive from `/api/dashboard` |
| A-class fill | 99.90% (target ≥ 98%) |
| Budget endpoint | `GET /api/analysis/budget?budget=N` → funded {count,units,value,critical}, unfunded counts, every unfunded critical SKU with cheapest option |
| Budget smoke | budget 50,000 → 57 lines, 9,204 units, **$49,297.53**, 16 critical unfunded; run drafts 6 POs at **$49,899.58** (cap holds) |
| What-if → drafts | `POST /api/agent/analyze { budget }` passes the cap into `draft_purchase_orders`; run ends `WAITING_APPROVAL` |
| Live trace | `LiveTrace` tails `/api/agent/runs/:id/stream?after=N`; `event: done` closes the `EventSource` |

Dashboard components: `apps/web/src/components/{roi-card,budget-planner,live-trace}.tsx`.

---

## Phase 4b facts (copilot + triage + eval)

| Contract | Value |
| --- | --- |
| Copilot route | `POST /api/agent/copilot { text }` → `{ intent, answer, verified, citations[], run }` |
| Copilot intents | BUDGET, DELAY, SKU_WHY, PRICE_BREAK, SUPPLIER, ANOMALY, OPEN_ORDERS, PORTFOLIO |
| Copilot safety | level 1, read tools only; answer composed from result fields; verifier must return `verified: true` |
| Reply classifier | `classifySupplierReply()` → 8 intents + `OTHER`; injection → confidence 0, `suspicious: true` |
| Inbound preview | `POST /api/agent/inbox/simulate { persona }`; 8 personas; writes nothing |
| Eval suite | `pnpm eval` → 59 deterministic checks; 24 labelled replies, 100% on the reference set |
| Eval gate | `verify.sh full` runs `pnpm eval`; reply accuracy < 90% or a broken veto fails the build |

Tests: 116 agent cases (`copilot` 21, `eval` 59, `runtime` 36).

---

## Receiving facts (Phase 4c)

| Contract | Value |
| --- | --- |
| Routes | `GET /api/receiving/orders`, `GET /api/receiving/orders/:id`, `POST .../preview`, `POST .../apply`, `GET /api/receiving/exceptions?status=`, `POST /api/receiving/exceptions/:id/resolve` |
| Match basis | remaining PO qty (ordered − received), exact quantity, 0.5% unit-price, invoice-total and duplicate-invoice checks |
| Clean apply | moves `StockLevel.onHand`, decrements `onOrder`, updates `PurchaseOrderLine.receivedQuantity`, records one `SupplierDelivery` per line, sets `RECEIVED` or `PARTIALLY_RECEIVED` |
| Dirty apply | persists one `ReceivingException` per discrepancy, writes no stock, returns `applied: false` |
| Duplicate invoice | `PurchaseOrder.invoiceNumber` is checked across orders; a repeat is rejected |
| UI | `/receiving`: order picker, editable receipt/invoice lines, preview banner, exception queue with required resolution note |

Smoke: dirty invoice (10 short + 10% price) → `SHORT` + `PRICE_VARIANCE`, `applied: false`, stock
unchanged, consistency `ok`; clean invoice → `applied: true`, `RECEIVED`, consistency still `ok`; the
order then leaves the receiving queue. `pnpm db:seed` restores the deterministic demo state.

---

## Inbound facts (Phase 5a)

| Contract | Value |
| --- | --- |
| Model | `InboundMessage`: intent, confidence, suspicious, fields/decision JSON, status, source, appliedChange |
| Statuses | `UNREAD → APPLIED \| QUEUED \| EXCEPTION \| DISMISSED` |
| Routes | `POST /api/agent/inbox/simulate`, `GET /api/agent/inbox?status=`, `POST /api/agent/inbox/:id/apply`, `POST /api/agent/inbox/:id/dismiss` |
| Safe apply | `CONFIRMATION`/`DELAY` with a date → update `PurchaseOrder.expectedDelivery`, store before/after, mark `APPLIED`; if the decision proposes an expedite, an approval is also queued |
| Everything else | approval request of type `SUPPLIER_REPLY`, message `QUEUED`; suspicious or < 0.70 → `EXCEPTION`, no change |
| Tool | `get_inbox` now reads `UNREAD`/`EXCEPTION` rows (no longer a stub) |
| UI | `/inbox`: persisted queue, classification/decision detail, Apply/Dismiss, and the before→after date |

Smoke: DELAY applied 2026-12-04 → 2026-12-16 with an approval for the expedite; INJECTION →
`EXCEPTION`, no change; PARTIAL → `QUEUED` with an approval id.

---

## Policy-center facts (Phase 5c)

| Contract | Value |
| --- | --- |
| Setting | `policy-center` `{ level, limits }`; level 0–3, defaults from `DEFAULT_POLICY_CONFIG` |
| Routes | `GET /api/policy`, `PUT /api/policy`, `POST /api/policy/orders/:id/send`, `.../release`, `.../cancel` |
| Evaluation | per open order at level 3: per-order cap, daily cap, allow-list, deliveries, reliability, price tolerance |
| Allowed send | PO `SENT`, `policyHoldUntil = now + holdMinutes`, emails `SCHEDULED`, an `AgentRun` type `POLICY` records why |
| Cancel | emails `CANCELLED`, PO back to `APPROVED`, hold cleared, `sentAt` null |
| Release | `getMail().send()` per scheduled email, status `SENT`, `sentAt` + `providerMessageId`; `@Cron` releases expired holds every minute |
| Observations | policy uses the supplier's contracted `reliabilityScore`; the observed on-time history remains on the scorecard |

Smoke: level 3 send on PO-20261209-007 → allowed, hold 15 min, one `SCHEDULED` email; cancel → back
to `APPROVED`; send + release → email `SENT` with a provider id, PO `SENT`, hold cleared.

---

## Telegram facts (Phase 6)

| Contract | Value |
| --- | --- |
| Mode | `real` with `TELEGRAM_BOT_TOKEN` and a selected chat; otherwise `demo` records every message |
| Chat | console picker (`Setting: telegram-chat`) → `TELEGRAM_CHAT_ID` → demo id; only the selected chat may run commands |
| Routes | `GET /api/telegram/status`, `GET /api/telegram/chats`, `PUT|DELETE /api/telegram/chat`, `POST /api/telegram/{brief,alert,inbound,photo}`, public `POST /api/telegram/webhook` (optional secret header) |
| Commands | `/start` `/help` `/status` `/approvals` `/approve <id>` `/reject <id> [reason]`; any other text is answered by the read-only copilot (`runCopilot`) with its tool citations |
| Buttons | The brief carries **Approve / Reject / Open console**; Approve opens a confirmation card and only **Confirm** calls `ApprovalsService.approve`, so a stray tap cannot approve |
| Approve | calls `ApprovalsService.approve`; the atomic claim makes a second tap return "already decided" |
| Alert | `POST /alert { supplierName, days }` → affected/critical counts from `riskOf` |
| Photo | records an IN `PHOTO` row and points to `/receiving` |
| Storage | `TelegramMessage` (`IN`/`OUT`, kind, payload) drives the console thread |
| Tool | `send_telegram` now calls the channel (X class, policy-gated) |

Smoke: brief and alert composed from engine numbers; `/approvals` listed the batch id; `/approve`
processed 7 lines; a second approve was refused; a photo was filed; thread shows 5 inbound / 7
outbound.

---

## Document facts (Phase 7a)

| Contract | Value |
| --- | --- |
| Model | `ReceivingDocument`: kind, fileName, source, documentNumber/date, supplier, total, confidence, fields JSON, lines JSON, status, applyResult |
| Routes | `GET/POST /api/receiving/orders/:id/documents`, `POST /api/receiving/documents/:id/apply` |
| Sources | `TEMPLATE` (composed from the PO, no image needed) or `GEMINI` (vision, when a key and base64 image are supplied) |
| Scenarios | `clean`, `price` (+3% on one line), `unknown` (one line has an unrecognised SKU), `duplicate` (reuses a processed invoice number), `total` (+25 on the total) |
| Resolution | A line resolves only when its raw SKU is on the PO; otherwise `resolvedSku: null`, confidence ≤ 0.4, and apply is refused until the owner maps it |
| Apply | Builds the same `ReceiveInput` and calls `ReceivingService.apply`; the unchanged three-way match decides. On success `MATCHED`, on a dirty match `EXCEPTION` with evidence |
| Evidence | Per-field and per-line confidence; the exceptions queue keeps the document number and the expected/actual values |

Smoke: clean document applied 4 lines and closed `PO-20261209-006` (`RECEIVED`); a +3% price
document raised `PRICE_VARIANCE`; an unknown SKU was refused until mapped, then applied; a duplicate
invoice raised `DUPLICATE_INVOICE`.

---

## Inbound ingest facts (Phase 7b)

| Contract | Value |
| --- | --- |
| Route | `POST /api/agent/inbox/ingest` — public; requires `x-inbound-secret` only when `INBOUND_WEBHOOK_SECRET` is set |
| Payload | `{ from, subject, body, messageId?, receivedAt? }` — the fields a Gmail push (or curl) provides |
| Dedupe | `InboundMessage.externalId` + `source = gmail`; a repeat returns the stored row with `duplicate: true` |
| Match | supplier by email, then by name in the text; PO by `PO-YYYYMMDD-NNN`, else the supplier's oldest open PO |
| Outcome | suspicious or < 0.70 → `EXCEPTION`; no PO → `EXCEPTION`; otherwise `UNREAD` and the normal apply path |
| UI | `/inbox` email form with **Load a sample** and **Ingest email** |
| Docs | `docs/DEMO.md` is the twelve-minute v1.2 walkthrough; README lists every new route |

Smoke: a delay email against `PO-20261126-001` classified DELAY at 0.92, applied
2026-12-04 → 2026-12-20 and queued an expedite approval; the same `messageId` returned
`duplicate: true`; an injection became `EXCEPTION`; an unknown sender with no PO became `EXCEPTION`.

---

## Audit facts (Phase 8)

| Finding | Resolution |
| --- | --- |
| `pnpm setup` is a pnpm built-in and shadowed the package script | all instructions now use `pnpm run setup`; proven on an empty volume |
| the seed did not clear `ReceivingDocument`, `ReceivingException`, `InboundMessage`, `TelegramMessage` | cleared first; one seed after a receiving demo restores 61 / 57 / 134 / 96,315.61 |
| the level-3 daily cap blocks a send after a full-capital approval | correct behaviour; DEMO.md says to show it on a fresh seed or raise the cap |

Verified: `pnpm run setup` on an empty volume, `pnpm build` exit 0, `verify.sh full` green, all 13
screens 200, analysis → approval → send → receipt, delay apply, Telegram brief.

---

## Live planner + mailbox facts (Phase 9)

| Contract | Value |
| --- | --- |
| Planner mode | `AGENT_PLANNER=auto` (Gemini when `GEMINI_API_KEY` is set) · `gemini` · `deterministic` |
| Tool declarations | Every non-X manifest entry, Zod schema sanitised to the Gemini OpenAPI subset |
| Loop guard | one tool per turn; a tool is withdrawn after two successful calls; at 10 calls the model must answer |
| Required review | `get_portfolio_summary → draft_purchase_orders → get_open_orders → find_anomalies`; a premature final text triggers one forced corrective call |
| Fallback | any HTTP/parse/timeout failure hands the rest of the run to `AnalysisPlanner`/`CopilotPlanner`; the run trace records `planner: deterministic` |
| Budgets | unchanged: 12 tool calls, 25 model requests, 90 s; the verifier still gates the final text |
| Mailbox poll | `POST /api/agent/inbox/poll`, cron `INBOX_POLL_CRON` (default `*/10 * * * *`), optional `GMAIL_POLL_QUERY` |
| Mailbox scope | unread mail from supplier addresses (`from:` OR-joined), 25 messages max, text/plain or HTML body |
| Dedupe | Gmail message id as `externalId`; a replay returns `duplicate: true`; messages are marked read after ingest |
| Without credentials | the poll returns `mode: "demo"` with a message; the simulator, webhook and console ingest still work |

Smoke: with no Google token the poller reports `mode: "demo"`; with a token the same poll lists
unread supplier mail and the inbox shows the classified rows. Planner behaviour was checked with a
stubbed Gemini transport: function call → `kind: call`, premature text → forced required tool,
required tools done → `kind: final`, transport failure → deterministic fallback, repeat burst →
tools withdrawn.

---

## Next session's first action

There is no required next phase. If continuing, pick from `docs/SUBMISSION.md`: multipart document
upload plus Telegram photo ingest, multi-store transfer, or tenant policy/RBAC. Gate for any of
them: `./scripts/verify.sh full` + `pnpm build`.
