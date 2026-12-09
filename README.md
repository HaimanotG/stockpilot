# StockPilot

**An AI inventory & procurement manager for small and mid-sized retailers.**

StockPilot watches a retail catalogue, predicts stockouts, recommends replenishment
quantities, drafts purchase orders and supplier emails, chases late deliveries, and
writes a daily briefing. It runs on a schedule, and it **never sends anything without
a human approval**.

Built for the brain3.ai Full Stack AI Engineer assignment.

---

## Why it is different

> **The language model never computes a business number.**

Every quantity that can end up in a purchase order is produced by a pure,
unit-tested TypeScript engine (`packages/core`): demand velocity, forecast, stock
position, days of cover, reorder point, target stock, suggested quantity, order
value and stockout date.

Gemini is used only for what it is good at:

- interpreting a free-text owner command,
- explaining the portfolio and prioritising the queue,
- writing supplier emails and the daily briefing.

If the model is unavailable, the app falls back to deterministic templates and
remains fully functional. The numbers are identical either way.

---

## Stack

| Layer | Choice |
| --- | --- |
| Frontend | Next.js 15 (App Router), React 19, Tailwind CSS 4 |
| Backend | NestJS 11, Prisma 6 |
| Database | PostgreSQL 16 (Docker) |
| LLM | Google Gemini (`gemini-2.5-flash`) |
| Integrations | Google Sheets, Gmail, Google Calendar |
| Scheduling | Cloud Scheduler HTTP target + in-process cron mirror |
| Language | TypeScript 5.9, Zod 4 |
| Tests | Vitest (deterministic engine) |

---

## Quick start

### Prerequisites

- Node.js ≥ 20.9
- pnpm 10 (`corepack enable` will provide it)
- Docker (for Postgres)

### One command

```bash
git clone <repo> stockpilot && cd stockpilot
cp .env.example .env
pnpm setup
pnpm dev
```

`pnpm setup` installs dependencies, builds the core engine, starts Postgres on
`localhost:5433`, pushes the schema, and seeds the demo dataset.

Then open **http://localhost:3000** and sign in:

```
Email:    owner@northwindmart.com
Password: demo1234
```

> The API runs on **http://localhost:4000** (global prefix `/api`). The web app
> proxies `/api/backend/*` to it.

### Manual steps

```bash
pnpm install            # install workspace deps, builds core on prepare
pnpm db:up              # docker compose up -d db
pnpm db:push            # prisma db push
pnpm db:seed            # 500 SKUs, 10 suppliers, 45k sales, demo runs
pnpm dev                # core build + api + web in parallel
```

### Verify the build

```bash
pnpm test               # 13 deterministic engine tests
pnpm build              # core + api + web
```

---

## The demo dataset

The seed is deterministic (seeded PRNG), so every demo tells the same story:

- **500 SKUs** across grocery/FMCG categories, with pack sizes and MOQs
- **10 suppliers** with different lead times, minimum order values and reliability
- **45,000 sales rows** over 90 days with weekday seasonality and trends
- **8 purchase orders**, including two deliberately late deliveries
- Historical agent runs, a yesterday report, settings and integration rows

Expected starting point: roughly **33 critical / 28 high / 35 medium** SKUs and
about **$50k** of required replenishment capital.

---

## How a run works

```
Ingest → Analyse → Recommend → Draft → Approve → Execute → Report
```

1. **Ingest** — load products, suppliers and 90 days of sales.
2. **Analyse** — per-SKU velocity, forecast, ABC class, cover, reorder point.
3. **Recommend** — suggested quantity, supplier grouping, MOQ/pack rounding.
4. **Draft** — create DRAFT purchase orders and draft supplier emails.
5. **Approve** — the run pauses at `WAITING_APPROVAL`.
6. **Execute** — on approval: send email, mark PO SENT, add on-order stock,
   book a delivery follow-up in Calendar.
7. **Report** — persist the daily briefing.

Each step writes an `AgentEvent`, so the run detail page is a complete audit trail.

### Replenishment policy

StockPilot uses a standard **(s, S)** policy:

```
s = demandRate × (leadTime + safetyStockDays)
S = demandRate × (leadTime + reviewPeriodDays + safetyStockDays)

if stockPosition > s:  order nothing
else:                  order up to S, rounded to pack size, at least MOQ
```

It only orders when the stock position has actually fallen to the reorder point —
being below target alone is not a reason to order. This avoids the over-ordering
trap of naive "target minus stock" logic.

Risk is based on **days of cover versus lead time**, not raw on-hand:

| Risk | Condition |
| --- | --- |
| CRITICAL | cover ≤ lead time |
| HIGH | cover ≤ lead time + 3 |
| MEDIUM | cover ≤ lead time + 7 |
| LOW | otherwise |

---

## Screens

| Route | What you see |
| --- | --- |
| `/dashboard` | Risk counts, capital required, demand trend, category mix, critical queue |
| `/inventory` | Filterable catalogue: risk, cover, velocity, ABC |
| `/inventory/[id]` | Forecast chart, reorder maths, reasons, one-click reorder |
| `/purchase-orders` | Every PO with status, value and supplier |
| `/purchase-orders/[id]` | Lines, supplier email, receive/cancel |
| `/approvals` | Pending and decided batches |
| `/approvals/[id]` | Review the batch, approve or reject, see per-order receipts |
| `/agent` | Agent status, natural-language command box, run history |
| `/agent/runs/[id]` | Execution trace, stats, POs, approvals, report |
| `/suppliers` | Directory with lead time, reliability, open value |
| `/reports` | Daily report archive and rendered briefing |
| `/settings` | Integrations, inventory policy, scheduler config |

---

## Natural-language commands

The command box on `/agent` accepts things like:

- “Run today’s analysis”
- “Which SKUs are about to stock out?”
- “Chase the late suppliers”
- “Explain BEV-0042”
- “Write today’s report”

A deterministic keyword router handles the same intents when Gemini is unavailable.

---

## Configuration

Everything is environment-driven. Copy `.env.example` to `.env`.

### Core

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://stockpilot:stockpilot@localhost:5433/stockpilot` | Postgres |
| `API_PORT` | `4000` | API port |
| `WEB_PUBLIC_URL` | `http://localhost:3000` | CORS / links |
| `JWT_SECRET` | dev value | Cookie signing |
| `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` | demo login | Seeded owner |

### Gemini

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | empty | Empty → template mode |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Model id |

### Google

| Variable | Purpose |
| --- | --- |
| `GOOGLE_MODE` | `auto` / `real` / `demo` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | OAuth |
| `GOOGLE_SHEET_ID`, `GOOGLE_SHEET_INVENTORY_RANGE`, `GOOGLE_SHEET_SALES_RANGE` | Sheet source |
| `GOOGLE_CALENDAR_ID` | Calendar for follow-ups |

### Scheduler

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_TIMEZONE` | `Africa/Addis_Ababa` | Business “today” |
| `SCHEDULER_ENABLED` | `true` | In-process cron |
| `SCHEDULER_CRON` | `0 7 * * *` | Daily analysis |
| `SCHEDULER_TIMEZONE` | `Africa/Addis_Ababa` | Cron zone |
| `SCHEDULER_TOKEN` | `dev-scheduler-token` | `x-scheduler-token` |

### Policy

| Variable | Default |
| --- | --- |
| `SAFETY_STOCK_DAYS` | `3` |
| `REVIEW_PERIOD_DAYS` | `7` |
| `RISK_HORIZON_DAYS` | `14` |

Policy can also be edited live at `/settings`; changes invalidate the analysis cache.

See **`docs/INTEGRATIONS.md`** for Google OAuth setup and Cloud Scheduler wiring.

---

## API overview

All routes are under `/api`. Everything except login, health, the OAuth callback and
the token-guarded scheduler requires the `sp_token` cookie.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/auth/login` | Sign in |
| `POST` | `/auth/logout` | Sign out |
| `GET` | `/auth/me` | Current user |
| `GET` | `/dashboard` | Operations snapshot |
| `GET` | `/inventory` | Filterable catalogue |
| `GET` | `/inventory/:id` | Product analysis |
| `GET` | `/suppliers` | Supplier directory |
| `GET` | `/purchase-orders` | List POs |
| `GET` | `/purchase-orders/:id` | PO detail |
| `POST` | `/purchase-orders/:id/receive` | Receive stock |
| `POST` | `/purchase-orders/:id/cancel` | Cancel PO |
| `GET` | `/approvals` | List approvals |
| `GET` | `/approvals/:id` | Approval detail |
| `POST` | `/approvals/:id/approve` | Execute batch |
| `POST` | `/approvals/:id/reject` | Reject batch |
| `POST` | `/agent/commands` | Natural-language command |
| `POST` | `/agent/analyze` | Run analysis |
| `POST` | `/agent/follow-ups` | Chase late orders |
| `GET` | `/agent/runs` | Run history |
| `GET` | `/agent/runs/:id` | Run trace |
| `GET` | `/agent/status` | Agent + integration status |
| `GET` | `/reports` | Report archive |
| `GET` | `/reports/:id` | Report detail |
| `GET` | `/settings/policy` | Read policy |
| `PUT` | `/settings/policy` | Update policy |
| `GET` | `/integrations` | Provider status |
| `POST` | `/integrations/sheets/sync` | Sync spreadsheet |
| `POST` | `/integrations/test-email` | Send test email |
| `POST` | `/scheduler/daily-analysis` | Scheduled run (token) |
| `POST` | `/scheduler/supplier-followup` | Scheduled chase (token) |
| `GET` | `/health` | Liveness + DB + modes |

---

## Project layout

```
apps/api        NestJS API, Prisma schema + seed, scheduler
apps/web        Next.js console (server components + small client islands)
packages/core   Pure deterministic engine + Vitest suite
docs            SRS, architecture, integrations
```

See `docs/ARCHITECTURE.md` for the full design and `docs/SRS.md` for requirements.

---

## Testing

```bash
pnpm --filter @stockpilot/core test
```

The suite covers demand blending, pack/MOQ rounding, the (s, S) threshold, risk
boundaries, ABC classification, supplier grouping, minimum-order filtering, dead
stock and delay detection.

---

## Notes and tradeoffs

- **Money is `Float`** for demo simplicity; production would use `Decimal(12,2)` or
  integer cents.
- **Demo adapters** are intentional. The app is fully demonstrable without OAuth;
  set `GOOGLE_MODE=real` to use live Google APIs with no code changes.
- **Single owner role.** The assignment scope is an owner-operated retailer; RBAC is
  listed as future work in the SRS.
- **The agent is autonomous in analysis and drafting, gated in execution.** That
  boundary is the product.

---

## Documentation

- [`docs/SRS.md`](docs/SRS.md) — requirements v1.2 (approved for implementation)
- [`docs/SRS-v1.0.md`](docs/SRS-v1.0.md) — requirements v1.0, the implemented baseline
- [`docs/SRS-v1.2-GAP-ANALYSIS.md`](docs/SRS-v1.2-GAP-ANALYSIS.md) — v1.0 → v1.2 delta and build plan
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system design and flows (v1.0 as built)
- [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md) — Google, Gemini, Scheduler setup
- [`docs/DEMO.md`](docs/DEMO.md) — a five-minute walkthrough
