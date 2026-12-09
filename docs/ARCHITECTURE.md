# StockPilot — Architecture

This document explains how StockPilot is built, why the boundaries are where they
are, and how the pieces talk to each other. It is meant to be read alongside
`docs/SRS.md` (what the system must do) and `docs/INTEGRATIONS.md` (how to wire the
external services).

> **Scope note.** This document describes the **v1.0 build as it exists in the repository**.
> `docs/SRS.md` is now v1.2, which adds a tool-using agent runtime, budget optimiser, inbound
> triage, receiving, Telegram and a backtest. The delta and the phased plan to reach it are in
> [`docs/SRS-v1.2-GAP-ANALYSIS.md`](SRS-v1.2-GAP-ANALYSIS.md). Sections 4–8 below remain accurate
> for the engine's current formulas; §10 of the SRS supersedes them.

---

## 1. The one rule

> **The LLM never computes a business number.**

Every quantity that can end up in a purchase order — stock position, velocity,
forecast, reorder point, target stock, suggested quantity, order value, days of
cover, stockout date — is produced by a pure, unit-tested TypeScript package:
`packages/core`.

Gemini is confined to four jobs:

1. **Interpret** a free-text owner command into an intent.
2. **Explain** the portfolio or a single SKU in plain language.
3. **Prioritise** the shortlist the engine already produced (it may reorder, never add).
4. **Write prose** — supplier emails, chase emails, daily briefings.

The API validates every model response with Zod, discards anything that fails, and
falls back to a deterministic template. A model outage degrades copy, not correctness.

---

## 2. Repository layout

```
stockpilot/
├── apps/
│   ├── api/                  NestJS 11 REST API + scheduler
│   │   ├── prisma/           schema.prisma, seed.ts
│   │   ├── scripts/          one-time Google OAuth bootstrap
│   │   └── src/
│   │       ├── agent/        orchestrator, command router, run trace
│   │       ├── ai/           Gemini client, prompts, schemas, templates
│   │       ├── analysis/     DB → engine → cached portfolio
│   │       ├── approvals/    approve / reject execution
│   │       ├── auth/         JWT cookie auth
│   │       ├── dashboard/    operations snapshot
│   │       ├── integrations/ Sheets / Gmail / Calendar (real + demo)
│   │       ├── inventory/    filterable catalogue + product detail
│   │       ├── purchase-orders/
│   │       ├── reports/      persisted briefings
│   │       ├── scheduler/    cron + token-guarded HTTP triggers
│   │       ├── settings/     inventory policy
│   │       └── suppliers/
│   └── web/                  Next.js 15 App Router console
│       └── src/
│           ├── app/          route groups: (app) + login
│           ├── components/   shell, charts, UI primitives, icons
│           └── lib/          typed API client, formatters, shared types
├── packages/
│   └── core/                 deterministic engine + Vitest suite
├── docs/                     SRS, architecture, integrations
├── docker-compose.yml        Postgres 16 on host port 5433
└── pnpm-workspace.yaml
```

A pnpm workspace with three packages keeps the boundary honest: `core` has **no
runtime dependencies** and cannot import Prisma, Nest or Gemini. That makes the
engine trivially testable and impossible to accidentally couple to I/O.

---

## 3. Request and run flow

### 3.1 Reading the dashboard

```
Browser ──GET /dashboard──▶ Next.js Server Component
                                   │  apiGet() forwards sp_token cookie
                                   ▼
                            NestJS  GET /api/dashboard
                                   │
                                   ▼
                            AnalysisService.getPortfolio()
                                   │  45s in-memory cache
                                   ▼
                       Prisma: products + suppliers + 90d sales
                                   │
                                   ▼
                       @stockpilot/core analyzePortfolio()
                                   │
                                   ▼
                            dashboard payload
```

`AnalysisService` is the only place that reads raw sales into the engine. It maps
Prisma rows to `ProductSnapshot[]`, calls `analyzePortfolio`, and caches the result
for 45 seconds. Any mutation that changes the picture (approval, receive, policy
change) calls `analysis.invalidate()`.

### 3.2 An autonomous run

```
POST /api/agent/analyze   (or the scheduler)
        │
        ▼
AgentService.executeAnalysis()
        │
        ├─ 1. INGEST     load portfolio (cached engine output)
        ├─ 2. ANALYSE    summary counts, capital required
        ├─ 3. RECOMMEND  planPurchaseOrders()  ← deterministic grouping
        ├─ 4. DRAFT      create DRAFT POs, AI drafts emails
        ├─ 5. REASON     AI explains + prioritises (optional)
        ├─ 6. APPROVAL   create ApprovalRequest, run → WAITING_APPROVAL
        └─ 7. REPORT     persist Report with metrics + markdown
```

Each step writes an `AgentEvent` row with a monotonic `seq`, a `phase`, a `level`
and an optional JSON payload. The UI renders this as the execution trace, so a run
is auditable after the fact.

Crucially, steps 1–7 **do not send anything**. Emails and calendar events are
created only after a human approves.

### 3.3 Approval execution

```
POST /api/approvals/:id/approve
        │
        ├─ atomic claim: updateMany({ id, status: PENDING } → APPROVED)
        │     count === 0 ⇒ 400 (already decided, no double send)
        │
        ├─ for each PurchaseOrder:
        │     DRAFT → APPROVED → SENT
        │     Gmail send (or demo outbox)
        │     Product.onOrder += line.quantity
        │     DeliveryFollowUp for expected + 1 day
        │     Calendar event (or demo row)
        │
        ├─ record per-order receipt (status, messageId, follow-up date)
        ├─ mark run COMPLETED
        └─ analysis.invalidate()
```

Rejection does the mirror image: `APPROVED → REJECTED`, draft POs cancelled,
emails cancelled, nothing leaves the machine.

---

## 4. The deterministic engine (`packages/core`)

`engine.ts` is a set of pure functions over plain objects. No clock, no I/O, no
randomness. `today` is always passed in as a `YYYY-MM-DD` key.

| Function | Responsibility |
| --- | --- |
| `buildDailySeries` | Expand sparse sales into a dense daily series |
| `forecastDaily` | Weekday factors + exponential smoothing (α = 0.35) |
| `classifyAbc` | Revenue Pareto: A ≤ 80%, B ≤ 95%, C rest |
| `analyzeProduct` | Velocity, cover, reorder point, target, risk, urgency, quantity |
| `analyzePortfolio` | Per-SKU analysis + portfolio summary |
| `planPurchaseOrders` | Group lines by supplier, apply MOQ, compute delivery |
| `detectSupplierDelays` | Flag open orders past expected delivery |

### 4.1 Demand

```
avg7  = units(7d)  / 7
avg14 = units(14d) / 14
avg28 = units(28d) / 28
velocity  = 0.35·avg7 + 0.45·avg14 + 0.20·avg28   (28d+ history)
demandRate = max(forecast.meanDaily, velocity × 0.35)
```

The forecast is the planning signal; the blended velocity is a floor so a very
sparse or noisy history cannot silently zero out demand.

### 4.2 Replenishment — standard (s, S)

```
s = demandRate × (leadTime + safetyStockDays)
S = demandRate × (leadTime + reviewPeriodDays + safetyStockDays)

stockPosition = currentStock + onOrder
if stockPosition > s:  qty = 0
else:                  qty = roundUpToPack(max(S − stockPosition, moq), packSize)
```

This is the important behavioural decision: **being below target is not a reason to
order.** The engine only orders when the stock position has actually fallen to the
reorder point. This prevents the "order every SKU every day" failure mode that naive
forecast-minus-stock logic produces.

### 4.3 Risk

```
daysOfCover = stockPosition / demandRate

CRITICAL  cover ≤ leadTime
HIGH      cover ≤ leadTime + 3
MEDIUM    cover ≤ leadTime + 7
LOW       otherwise
```

A SKU with zero demand is `LOW` and never ordered. Risk is driven by *cover versus
lead time*, not raw on-hand, so a high-volume SKU with 40 units on hand can be
critical while a slow mover with 4 units is fine.

### 4.4 Testing

`packages/core/test/engine.test.ts` covers 13 scenarios: demand blending, pack/MOQ
rounding, the (s, S) threshold, risk boundaries, ABC classification, PO grouping,
minimum-order filtering, dead stock, and delay detection. Run:

```bash
pnpm --filter @stockpilot/core test
```

---

## 5. Backend (`apps/api`)

### 5.1 Modules

| Module | Responsibility |
| --- | --- |
| `auth` | Login, logout, `me`; JWT in `sp_token` httpOnly cookie |
| `analysis` | DB → engine bridge with a 45s cache |
| `agent` | Orchestrator, command router, run listing/detail, status |
| `ai` | Gemini client, Zod-validated responses, template fallbacks |
| `approvals` | Atomic approve/reject and execution receipts |
| `integrations` | Sheets/Gmail/Calendar real + demo providers |
| `scheduler` | In-process cron mirror + token-guarded HTTP triggers |
| `dashboard` / `inventory` / `suppliers` / `purchase-orders` / `reports` / `settings` | Read models and mutations |

### 5.2 Auth

- `POST /api/auth/login` verifies a bcrypt hash and sets `sp_token` (httpOnly,
  SameSite=Lax, 7 days).
- A global `JwtAuthGuard` protects everything except `@Public()` routes (login,
  health, scheduler, OAuth callback).
- The browser never sees the token; Next server components forward the cookie to
  the API via `apiGet`.

### 5.3 AI guardrails

`AiService.generate()`:

1. Sends one request to Gemini (`fetch`, no SDK) with a response schema.
2. Parses and validates with Zod.
3. On network error, non-200, invalid JSON or schema failure, logs the reason and
   returns the template fallback.
4. Post-processes specific responses (e.g. the focus shortlist may be reordered but
   never expanded with SKUs the engine did not pick).

One batched call per run keeps the free tier happy. There is no retry storm; a
single transient failure simply degrades to templates.

### 5.4 Money

Prices and totals are stored as `Float`. This is a deliberate demo tradeoff,
documented in `schema.prisma`; a production build would use `Decimal(12,2)` or
integer cents. The engine rounds with `round2` at every boundary.

---

## 6. Frontend (`apps/web`)

- **Next.js 15 App Router**, React 19 server components for data, small client
  components for interaction (filters, approval decision, command composer).
- **No client-side data library.** Server components call `apiGet`; mutations call
  `apiClient` then `router.refresh()`. This keeps the bundle small and the auth
  model simple.
- **Design system** in `globals.css`: dark ink background, chartreuse `#D8FF4F`
  accent, warm off-white text, Geist Sans/Mono + Instrument Serif, custom SVG
  charts. No chart library.
- **Middleware** redirects unauthenticated page requests to `/login`; the API is
  the source of truth for 401s.
- **Command palette** (`⌘K`) is a thin router over the app's main destinations.

Pages:

| Route | Purpose |
| --- | --- |
| `/dashboard` | Risk, capital, demand trend, category mix, critical queue, activity |
| `/inventory` | Filterable catalogue with risk, cover, velocity |
| `/inventory/[id]` | Forecast, reorder maths, reasons, one-click reorder |
| `/purchase-orders` | All POs, status, value, supplier |
| `/purchase-orders/[id]` | Lines, email, receive/cancel actions |
| `/approvals` | Pending + decided batches |
| `/approvals/[id]` | Review, per-order receipts, approve/reject |
| `/agent` | Status grid, command composer, run history, guardrails |
| `/agent/runs/[id]` | Execution trace, stats, POs, approvals, report |
| `/suppliers` | Directory, lead time, reliability, open value |
| `/reports` | Archive + rendered briefing |
| `/settings` | Integrations, policy editor, scheduler config |

---

## 7. Data model

14 entities. The important relationships:

```
Supplier 1─N Product
Supplier 1─N PurchaseOrder
Product  1─N SalesRecord
Product  1─N PurchaseOrderLine
PurchaseOrder 1─N PurchaseOrderLine
PurchaseOrder 1─N DeliveryFollowUp
PurchaseOrder 1─N SupplierEmail
AgentRun 1─N AgentEvent
AgentRun 1─N PurchaseOrder
AgentRun 1─N ApprovalRequest
AgentRun 1─N Report
ApprovalRequest 1─N PurchaseOrder
ApprovalRequest 1─N SupplierEmail
```

Full DDL: `apps/api/prisma/schema.prisma`.

---

## 8. Reliability and failure modes

| Failure | Behaviour |
| --- | --- |
| Gemini down / no key | Template narrative; all numbers unchanged |
| Gemini returns bad JSON | Zod rejects; template fallback |
| Google credentials absent | `GOOGLE_MODE=auto` resolves to demo providers |
| Gmail send fails for one PO | Receipt marked `FAILED`; other orders continue |
| Double approval click | Second claim matches 0 rows → 400 |
| Duplicate scheduled run | Scheduler skips if a run is already in flight |
| Policy changed mid-day | Analysis cache invalidated on save |

---

## 9. Why these choices

- **Monorepo with a pure core package** — the business logic is the assignment's
  hardest constraint; isolating it makes it provable and portable.
- **(s, S) instead of "order up to target"** — realistic retail behaviour; avoids
  over-ordering.
- **Approval gate as a first-class entity** — demonstrates autonomous drafting with
  human control, and gives the UI a natural decision surface.
- **Demo adapters behind the same interfaces** — the app is fully demonstrable
  without OAuth setup, but flipping one env var switches to real Google APIs.
- **Server components + cookie forwarding** — no token in JavaScript, no client
  cache to invalidate.
