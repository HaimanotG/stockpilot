# StockPilot — Software Requirements Specification

**Product:** StockPilot — an AI Inventory & Procurement Manager for independent retailers
**Assignment:** brain3.ai — Full Stack AI Software Engineer
**Version:** 1.0 · 8 December 2026
**Author:** Haimanot Getu
**Status:** Implemented and verified

---

## 1. Purpose

This document specifies the behaviour of StockPilot: an autonomous, approval-gated
inventory and procurement agent for small and mid-sized retailers. It covers the
functional requirements, the deterministic business rules that every number must obey,
the external interfaces, and the acceptance criteria used to verify the build.

The central design constraint is a hard separation of concerns:

> **The language model never computes a business number.**
> Stock levels, demand velocity, forecasts, reorder points, purchase quantities,
> stockout dates and order values are produced by a pure, unit-tested TypeScript
> engine. Gemini is used only for interpretation, prioritisation, explanation,
> supplier communication and summaries.

## 2. Scope

### 2.1 In scope

- Monitor inventory and sales for a multi-category retail catalogue.
- Detect stockout risk against supplier lead time and demand velocity.
- Recommend replenishment quantities using an (s, S) policy with MOQ/pack rounding.
- Group recommendations by supplier and draft purchase orders.
- Draft supplier emails and pause for human approval.
- On approval: send email, mark orders sent, increment on-order stock, and schedule
  delivery follow-ups in Google Calendar.
- Detect late deliveries and draft supplier chase emails.
- Produce a daily report with metrics, priorities and supplier watchlist.
- Natural-language command interface for the owner.
- Proactive scheduled runs (Cloud Scheduler HTTP target and in-process cron mirror).

### 2.2 Out of scope

- Accounting, invoicing, payments and GST/VAT filing.
- Multi-tenant billing, SSO, and role hierarchies beyond a single owner role.
- Physical stock counts, barcode scanning and warehouse robotics.
- Real-time streaming ingestion (the demo uses a 90-day batch mirror).

## 3. Users and context

| Actor | Description | Primary goals |
| --- | --- | --- |
| Owner / operator | Runs one to five stores, wears every hat | Avoid stockouts without over-ordering or babysitting spreadsheets |
| Supplier | External recipient of purchase orders and chases | Receive clear, accurate orders and answer delivery questions |
| Agent | Autonomous software actor | Sweep the catalogue, draft actions, escalate decisions |

**Assumed operating context:** 100–2,000 active SKUs, 5–30 suppliers, daily sales
records, supplier lead times between 1 and 14 days, and an owner who checks in once
or twice a day.

## 4. Definitions

| Term | Meaning |
| --- | --- |
| Stock position | `currentStock + onOrder` — what is physically or contractually available |
| Days of cover | `stockPosition / demandRate`, capped for display |
| Demand rate | Blended daily velocity from 7/14/28-day windows |
| Reorder point (s) | `demandRate × (leadTime + safetyStockDays)` |
| Target stock (S) | `demandRate × (leadTime + reviewPeriodDays + safetyStockDays)` |
| Risk | CRITICAL if cover ≤ lead time, HIGH ≤ lead + 3d, MEDIUM ≤ lead + 7d, else LOW |
| ABC class | Revenue Pareto: A ≤ 80%, B ≤ 95%, C remainder |
| Dead stock | No sales in the last 30 days while holding stock |
| Approval batch | A set of drafted purchase orders and emails awaiting one human decision |

## 5. Functional requirements

### FR-1 Authentication
The system shall authenticate an owner with email and password, issue a signed JWT in
an httpOnly, SameSite=Lax cookie, and reject unauthenticated API calls with 401.
Passwords are hashed with bcrypt. Session lifetime is seven days.

**Acceptance:** valid credentials set `sp_token` and return the user; invalid
credentials return 401; all non-public endpoints reject a missing cookie.

### FR-2 Inventory ingestion
The system shall load active products, suppliers and the last 90 days of sales. In
demo mode the Postgres seed acts as a spreadsheet mirror; in real mode the same shape
is read from Google Sheets via `POST /api/integrations/sheets/sync`.

**Acceptance:** a sync reports imported row counts and updates product stock without
creating duplicate sales rows.

### FR-3 Demand analysis
For every active SKU the system shall compute 7/14/28-day averages, a weekday-adjusted
forecast, trend, ABC class, stock position, days of cover, reorder point, target stock,
suggested quantity, order value, revenue at risk, urgency score and projected stockout
date.

**Acceptance:** the engine unit suite passes; numbers are reproducible for the same
inputs and clock.

### FR-4 Risk classification
The system shall classify each SKU as CRITICAL, HIGH, MEDIUM or LOW using cover versus
lead time as defined in §6. A SKU with zero demand is LOW and not ordered.

### FR-5 Replenishment recommendation
The system shall recommend an order only when the stock position is at or below the
reorder point, then top up to target stock, round up to pack size, and enforce MOQ.
On-order units must be counted so the same units are never ordered twice.

**Acceptance:** a SKU above its reorder point yields `suggestedQty = 0`; a SKU below it
yields enough to reach target, respecting pack size and MOQ.

### FR-6 Supplier grouping and purchase orders
The system shall group recommended lines by supplier, drop groups below the supplier
minimum order value, and create one DRAFT purchase order per supplier with sequential
PO numbers, line totals and expected delivery based on lead time.

### FR-7 Supplier communication drafting
The system shall draft one email per purchase order containing the PO number, every
line with quantity and price, the order total, requested delivery date and a signature
from the workspace owner. Gemini may write the prose; all values come from the engine.

### FR-8 Approval gate
The system shall create a single approval request per run, set the run to
`WAITING_APPROVAL`, and must not send email or schedule calendar events before a human
decision. Approving or rejecting shall be atomic: a second decision on the same batch
must fail with 400 rather than execute twice.

### FR-9 Approval execution
On approval the system shall, per purchase order: move status DRAFT → APPROVED → SENT,
send the supplier email through Gmail (or the demo outbox), increment each product's
`onOrder`, and create a delivery follow-up for the day after expected delivery with a
Google Calendar event. Failures are recorded per receipt without aborting the batch.

**Acceptance:** after approval, receipts report order status, email status and
follow-up date; products show increased on-order; the run becomes COMPLETED.

### FR-10 Rejection
On rejection the system shall mark the approval REJECTED, cancel its draft purchase
orders and emails, store an optional reason, and never contact the supplier.

### FR-11 Delivery monitoring and follow-ups
The system shall identify open orders whose expected delivery is in the past, compute
days late, and draft chase emails. A follow-up run may be triggered manually or by the
scheduler. Approving a chase schedules a second chase 48 hours later.

### FR-12 Daily report
The system shall persist a report per analysis containing title, markdown, metrics and
the originating run id. The report must be readable in the UI and API.

### FR-13 Natural-language commands
The system shall accept free-text commands and route them to: full analysis, supplier
follow-ups, single-product explanation, report-only, or a portfolio question. If Gemini
is unavailable, a deterministic keyword router must produce the same routing.

### FR-14 Proactive scheduling
The system shall expose `POST /api/scheduler/daily-analysis` and
`POST /api/scheduler/supplier-followup` guarded by `x-scheduler-token`, and run the same
jobs in-process via cron when enabled. Scheduled runs must not duplicate an in-flight
analysis and must sign emails as the workspace owner.

### FR-15 Dashboard and console
The system shall provide an operations dashboard (risk, demand trend, categories,
critical queue, activity, fast movers), a filterable inventory table, product detail
with forecast, purchase-order views, approval review, agent run trace, supplier
directory, report archive and settings.

### FR-16 Integrations status
The system shall report, per provider, whether it is connected or in demo mode, why,
and when it last synced.

## 6. Deterministic business rules

All arithmetic lives in `packages/core/src/engine.ts` and is covered by Vitest.

### 6.1 Demand

```
avg7  = units sold in last 7 days  / 7
avg14 = units sold in last 14 days / 14
avg28 = units sold in last 28 days / 28
demandRate = 0.5·avg7 + 0.3·avg14 + 0.2·avg28
trend = (avg7 − avg14) / max(avg14, ε)
```

Forecast uses simple exponential smoothing (α = 0.35) on a weekday-factor-adjusted
series, so Saturday does not look like Tuesday. The forecast is used for narrative and
charting; the reorder point uses the blended rate for stability.

### 6.2 Stock and risk

```
stockPosition = currentStock + onOrder
daysOfCover   = demandRate <= ε ? ∞ : stockPosition / demandRate
risk          = CRITICAL if cover <= leadTime
                HIGH     if cover <= leadTime + 3
                MEDIUM   if cover <= leadTime + 7
                LOW      otherwise
```

### 6.3 Replenishment — (s, S) policy

```
s = demandRate × (leadTime + safetyStockDays)
S = demandRate × (leadTime + reviewPeriodDays + safetyStockDays)

if stockPosition > s:  qtyRaw = 0
else:                  qtyRaw = max(0, S − stockPosition)

qty = max(qtyRaw, MOQ) rounded up to packSize
```

A SKU below target but above the reorder point is **not** ordered. This prevents the
classic "order every SKU every day" failure.

### 6.4 ABC classification

SKUs are ranked by 90-day revenue. A covers the first 80% of cumulative revenue, B the
next 15%, C the remainder. A-class SKUs receive a higher urgency weight.

### 6.5 Urgency score (0–100)

Weighted blend of risk level, days of cover relative to lead time, trend, ABC class and
revenue at risk. The score only orders the queue; it never changes quantities.

### 6.6 Dead stock

`deadStock = currentStock > 0 && units sold in last 30 days == 0`. Dead stock is
surfaced for markdown but never replenished.

## 7. Non-functional requirements

| ID | Requirement |
| --- | --- |
| NFR-1 | Determinism: identical inputs and date produce identical outputs; no `Math.random` in the engine |
| NFR-2 | Testability: core engine has unit tests; API builds with `tsc`; web builds with `next build` |
| NFR-3 | Performance: dashboard first paint under 2s locally with 500 SKUs and 45k sales rows; portfolio cached 45s |
| NFR-4 | Resilience: Gemini failure falls back to templates; Google failure falls back per-provider in auto mode; email failure marks the receipt FAILED without cancelling the batch |
| NFR-5 | Security: httpOnly cookie, bcrypt hashes, scheduler token, no secrets in the client bundle |
| NFR-6 | Accessibility: visible focus rings, semantic tables and headings, reduced-motion support |
| NFR-7 | Auditability: every agent step is an `AgentEvent` with sequence, phase, level and payload |
| NFR-8 | Portability: one `pnpm setup` command from a clean checkout with Docker |

## 8. External interfaces

| Interface | Direction | Purpose |
| --- | --- | --- |
| Google Sheets API | read | Sales and inventory mirror (real mode) |
| Gmail API | send | Purchase orders and supplier chases |
| Google Calendar API | write | Delivery follow-up reminders |
| Gemini API | request/response | Intent parsing, narrative, email prose |
| Cloud Scheduler | inbound HTTP | Daily analysis and follow-up triggers |
| REST API | inbound | Web console |

Details and setup: `docs/INTEGRATIONS.md`.

## 9. Data model

Entities: `User`, `Supplier`, `Product`, `SalesRecord`, `PurchaseOrder`,
`PurchaseOrderLine`, `ApprovalRequest`, `SupplierEmail`, `DeliveryFollowUp`,
`AgentRun`, `AgentEvent`, `Report`, `Integration`, `Setting`.

Key relationships:

- Supplier 1—N Product, 1—N PurchaseOrder, 1—N SupplierEmail
- Product 1—N SalesRecord, 1—N PurchaseOrderLine
- AgentRun 1—N AgentEvent, 1—N PurchaseOrder, 1—N ApprovalRequest, 1—N Report
- ApprovalRequest 1—N PurchaseOrder, 1—N SupplierEmail
- PurchaseOrder 1—N DeliveryFollowUp, 1—N SupplierEmail

Full DDL: `apps/api/prisma/schema.prisma`.

## 10. Autonomy and safety model

The agent is **autonomous in analysis and drafting, gated in execution**.

1. It may read data, compute, rank, draft and persist drafts without asking.
2. It may not send external communication or create calendar commitments without an
   explicit human approval.
3. Approval is claimed with a conditional update (`status = PENDING`), making duplicate
   sends impossible under concurrent clicks.
4. Every action is attributable: run → event → approval → purchase order → email →
   follow-up.

## 11. Acceptance criteria

The build is accepted when all of the following hold on a clean machine:

1. `pnpm setup` starts Postgres, pushes the schema, and seeds 500 SKUs, 10 suppliers,
   45,000 sales rows and historical runs.
2. Login with the seeded owner works and unauthenticated routes redirect to `/login`.
3. Dashboard shows risk counts, capital required, demand trend and a critical queue.
4. Running analysis creates 8–12 supplier purchase orders, an approval request and a
   report; the run ends `WAITING_APPROVAL`.
5. Approving sends every email, marks POs SENT, increases on-order, creates follow-ups,
   and completes the run; a second approval returns 400.
6. Rejecting cancels drafts and sends nothing.
7. Follow-up run detects late orders and drafts chases; approving schedules a 48-hour
   second chase.
8. Scheduler endpoints reject a missing token with 401 and accept the configured token.
9. `pnpm test` passes the core suite; `pnpm build` succeeds for core, API and web.
10. With no Gemini key the app remains fully functional in template mode.

## 12. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| LLM hallucinates a quantity | Model output is never used for numbers; engine values are injected into prompts and templates |
| Duplicate supplier emails | Atomic approval claim; conditional status transition |
| Over-ordering | (s, S) policy plus on-order inclusion and MOQ/pack rounding |
| Demo depends on external APIs | Per-provider demo adapters behind the same interfaces |
| Free-tier rate limits | One batched Gemini call per run; template fallbacks; 45s cache |
| Timezone drift | All "today" keys use `APP_TIMEZONE`; scheduler uses the same zone |

## 13. Future work

- Purchase-order PDF attachments and supplier portal links.
- Lead-time reliability learning from receipt history.
- Multi-store transfer suggestions before external ordering.
- Promotions calendar to pre-empt demand spikes.
- Role-based approvals for larger teams.
