# StockPilot

**An AI inventory & procurement manager for small and mid-sized retailers.**

StockPilot watches a retail catalogue, predicts stockouts, recommends replenishment
quantities, drafts purchase orders and supplier emails, reads supplier replies and
delivery documents, chases late deliveries, and writes a daily briefing. It can run on
a schedule, on an inbound email, or on a Telegram command — and it only sends when a
human approves or a level-3 policy explicitly allows it.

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

The v1.2 surfaces on top of the v1.0 loop:

- **Autonomy ladder (0–3)** with hard blocks, caps, an allow-list and a cancellable
  15-minute hold on a policy-approved send.
- **Inbound triage**: supplier replies are persisted, classified, and either applied
  (ETA only), queued for approval or opened as an exception. Prompt injection is
  detected and never followed.
- **Receiving from a document**: a photographed or emulated delivery note is extracted
  with per-field confidence, unresolved SKUs need owner confirmation, and the unchanged
  three-way match decides whether stock moves.
- **Telegram**: daily brief with one-tap approvals behind a confirm step, delay alerts,
  photographed notes and plain-language questions answered by the cited copilot.
- **ROI backtest and an agent evaluation suite** with a numeric-grounding verifier.

---

## Stack

| Layer | Choice |
| --- | --- |
| Frontend | Next.js 15 (App Router), React 19, Tailwind CSS 4 |
| Backend | NestJS 11, Prisma 7 |
| Database | PostgreSQL 16 (Docker) |
| LLM | Google Gemini (`gemini-3.5-flash-lite`, configurable) |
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
pnpm run setup
pnpm dev
```

`pnpm run setup` installs dependencies, builds the core engine, starts Postgres on
`localhost:5433`, pushes the schema, and seeds the demo dataset. (Use `pnpm run setup`,
not `pnpm setup` — the bare form is a pnpm built-in and does not run the script.)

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

Expected starting point: roughly **60 critical / 70 high** SKUs and over **$140k** of
required replenishment capital. The seed is anchored to the current date, so the exact
counts drift day to day — read them from the dashboard or `GET /api/agent/status` after
seeding, and use those numbers in any demo.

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
| `/receiving` | Open orders, delivery documents, three-way match, exceptions queue |
| `/inbox` | Persisted supplier replies, classification, apply/queue/dismiss, Gmail-style ingest |
| `/copilot` | Read-only decision copilot grounded on tool results |
| `/policy` | Autonomy ladder, caps, level-3 evaluation and the cancellable hold |
| `/telegram` | The bot thread, brief/alert/photo actions and approval by command |

---

## Natural-language commands

The command box on `/agent` accepts things like:

- “Run today’s analysis”
- “Which SKUs are about to stock out?”
- “Chase the late suppliers”
- “Explain BEV-0042”
- “Write today’s report”

With a Gemini key the model chooses the tools and writes the prose; without one, a
deterministic keyword router and planner handle the same intents. Both paths share the
same verifier, policy ladder and budgets.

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
| `GEMINI_API_KEY` | empty | Empty → template mode and the deterministic planners |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model id |
| `AGENT_PLANNER` | `auto` | `auto` / `gemini` / `deterministic` |

### Google

| Variable | Purpose |
| --- | --- |
| `GOOGLE_MODE` | `auto` / `real` / `demo` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | OAuth |
| `GOOGLE_SHEET_ID`, `GOOGLE_SHEET_INVENTORY_RANGE`, `GOOGLE_SHEET_SALES_RANGE` | Sheet source |
| `GOOGLE_SHEET_EXPORT_INVENTORY_RANGE`, `GOOGLE_SHEET_EXPORT_SALES_RANGE` | Sheet export targets (default to the import ranges) |
| `GOOGLE_CALENDAR_ID` | Calendar for follow-ups |

### Scheduler

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_TIMEZONE` | `Africa/Addis_Ababa` | Business “today” |
| `SCHEDULER_ENABLED` | `true` | In-process cron |
| `SCHEDULER_CRON` | `0 7 * * *` | Daily analysis |
| `SCHEDULER_TIMEZONE` | `Africa/Addis_Ababa` | Cron zone |
| `SCHEDULER_TOKEN` | `dev-scheduler-token` | `x-scheduler-token` |
| `INBOX_POLL_ENABLED` | `true` | Cron mailbox poll for supplier replies |
| `INBOX_POLL_CRON` | `*/10 * * * *` | Poll cadence |
| `GMAIL_POLL_QUERY` | empty | Override the supplier-address search |
| `GMAIL_POLL_MARK_READ` | `true` | Mark ingested mail read |
| `SHEETS_EXPORT_ENABLED` | `false` | In-process cron that exports Postgres to Sheets |
| `SHEETS_EXPORT_CRON` | `30 7 * * *` | Export cadence when enabled |

### Policy

| Variable | Default |
| --- | --- |
| `SAFETY_STOCK_DAYS` | `3` |
| `REVIEW_PERIOD_DAYS` | `7` |
| `RISK_HORIZON_DAYS` | `14` |

Policy can also be edited live at `/settings`; changes invalidate the analysis cache.

### Channels

| Variable | Default | Purpose |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | empty | Live Bot API delivery; empty records demo messages |
| `TELEGRAM_CHAT_ID` | empty | Fallback destination chat; the console picker (Telegram → Config) overrides it |
| `TELEGRAM_WEBHOOK_SECRET` | empty | Optional `x-telegram-bot-api-secret-token` |
| `INBOUND_WEBHOOK_SECRET` | empty | Optional `x-inbound-secret` on the email ingest route |
| `GEMINI_API_KEY` | empty | Enables Gemini text and delivery-note vision |

See **`docs/INTEGRATIONS.md`** for Google OAuth setup, Cloud Scheduler wiring and the Telegram webhook.

---

## API overview

All routes are under `/api`. Everything except login, health, the OAuth callback, the
token-guarded scheduler and the two webhooks requires the `sp_token` cookie.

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
| `POST` | `/integrations/sheets/sync` | Import spreadsheet into Postgres |
| `POST` | `/integrations/sheets/export` | Export the current database to the spreadsheet |
| `POST` | `/integrations/test-email` | Send test email |
| `POST` | `/scheduler/daily-analysis` | Scheduled run (token) |
| `POST` | `/scheduler/supplier-followup` | Scheduled chase (token) |
| `POST` | `/scheduler/inbox-poll` | Scheduled Gmail mailbox read (token) |
| `POST` | `/scheduler/sheets-export` | Scheduled spreadsheet export (token) |
| `POST` | `/agent/copilot` | Grounded decision copilot |
| `POST` | `/agent/inbox/simulate` | Generate and persist a supplier reply |
| `POST` | `/agent/inbox/poll` | Read the connected Gmail mailbox now |
| `POST` | `/agent/inbox/ingest` | Gmail-shaped webhook (public; optional `x-inbound-secret`) |
| `GET` | `/agent/inbox` | Persisted inbound queue |
| `POST` | `/agent/inbox/:id/apply` | Apply the safe part or queue an approval |
| `POST` | `/agent/inbox/:id/dismiss` | Dismiss with a note |
| `GET` | `/receiving/orders` | Orders open for receiving |
| `GET` | `/receiving/orders/:id` | Receipt workspace |
| `POST` | `/receiving/orders/:id/preview` | Three-way match preview |
| `POST` | `/receiving/orders/:id/apply` | Receive and run the match |
| `POST` | `/receiving/orders/:id/documents` | Extract a delivery note (template or Gemini vision) |
| `POST` | `/receiving/documents/:id/apply` | Apply an extracted document |
| `GET` | `/receiving/exceptions` | Exceptions queue |
| `POST` | `/receiving/exceptions/:id/resolve` | Resolve with a note |
| `GET` | `/policy` | Ladder, limits and per-order evaluation |
| `PUT` | `/policy` | Set level and limits |
| `POST` | `/policy/orders/:id/send` | Level-3 send (held) |
| `POST` | `/policy/orders/:id/release` | Release a held send |
| `POST` | `/policy/orders/:id/cancel` | Cancel a held send |
| `GET` | `/telegram/status` | Mode, thread, counts |
| `GET` | `/telegram/chats` | Chats seen in the thread or via getUpdates |
| `PUT` | `/telegram/chat` | Save the delivery chat (stored in `Setting`) |
| `DELETE` | `/telegram/chat` | Drop it and fall back to `TELEGRAM_CHAT_ID` |
| `POST` | `/telegram/brief` | Send the daily brief |
| `POST` | `/telegram/alert` | Send a supplier delay alert |
| `POST` | `/telegram/inbound` | Run a bot command |
| `POST` | `/telegram/webhook` | Public Bot API webhook |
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
./scripts/verify.sh full   # core + agent + eval + schema drift
pnpm --filter @stockpilot/core test
pnpm --filter @stockpilot/agent test
pnpm eval                  # 59-case copilot/classifier evaluation
pnpm smoke                 # read-only check of a running stack (API + 13 screens)
pnpm smoke:full            # analyse → approve → inbox apply (then pnpm db:seed)
```

The core suite covers demand blending (with stockout censoring), learned lead times,
z-based safety stock, pack/MOQ rounding, the (s, S) threshold, risk boundaries, ABC
classification, supplier ranking, budget optimisation, the three-way match and the
backtest. The agent suite covers the runtime, the verifier, the policy ladder, the
copilot and the reply classifier; `pnpm eval` measures intent routing, grounding
refusals and prompt-injection detection.

---

## Deployment

The stack runs on GCP's Always Free allowance: two Cloud Run services, an external
free-tier Postgres, and Cloud Scheduler. GCP has no free Postgres (Cloud SQL starts
around $8/mo), so the database lives on Neon or Supabase.

| Piece | Where | Free allowance (verify at provisioning) |
| --- | --- | --- |
| Web console | Cloud Run | 2M req, 180k vCPU-s, 360k GiB-s per month |
| API | Cloud Run | shared with the above |
| Postgres 16 | Neon / Supabase | 0.5 GB, autosuspend when idle |
| Daily + follow-up jobs | Cloud Scheduler | 3 jobs per billing account |
| Secrets | Secret Manager | 6 versions, 10k reads per month |

A billing account is required even at $0. Set the database URL in `.env`, then:

```bash
PROJECT_ID=my-project ./scripts/deploy-gcp.sh
```

The script enables the APIs, pushes secrets from `.env` into Secret Manager, builds
both images with Cloud Build, deploys the API, redeploys the web console against the
API URL, and creates the two scheduler jobs. Add `RUN_DB_SETUP=1` to run `db:push`
and `db:seed` against the remote database in the same pass:

```bash
PROJECT_ID=my-project RUN_DB_SETUP=1 ./scripts/deploy-gcp.sh
```

To build locally instead (the image build needs the repo root as context):

```bash
docker build -f Dockerfile.api -t stockpilot-api .
docker build -f Dockerfile.web --build-arg API_INTERNAL_URL=http://localhost:4000 -t stockpilot-web .
```

### No credit card? Vercel + Render + Neon

Cloud Run requires a billing account even at $0. If you cannot attach a card, the
same code runs on three card-free tiers: Vercel Hobby (web), Render free (API,
Docker), and Neon free (Postgres). `render.yaml` provisions the API, and
`pnpm deploy:free` pushes the schema and seeds the remote database:

```bash
DATABASE_URL="postgresql://...neon.tech/neondb?sslmode=require" pnpm deploy:free
```

Both hosts sleep when idle, so the first request is slow and the daily job needs a
warm-up ping. Full runbook, env values and troubleshooting:
[docs/DEPLOY-FREE-TIER.md](docs/DEPLOY-FREE-TIER.md).

### What behaves differently in the cloud

- **`API_INTERNAL_URL` is baked at build time.** The `/api/backend` rewrite lives in
  the Next build output, so the web image must be rebuilt if the API URL changes.
  `scripts/deploy-gcp.sh` orders the two deploys to handle this. You do not need a
  rebuild for API *redeploys* — a Cloud Run URL is stable per service.
- **Cloud Run scales to zero, so the in-process cron is off.** The script sets
  `SCHEDULER_ENABLED=false` and lets Cloud Scheduler hit the token-guarded endpoints.
  The level-3 15-minute hold releases on the next request instead of exactly on time.
- **The disk is ephemeral.** Connecting Google from the console writes the refresh
  token to `.env`, which does not survive a restart. Connect locally, then put the
  token in Secret Manager (`GOOGLE_REFRESH_TOKEN`) and redeploy.
- **Two services, one origin.** Brains stay on the API; the browser only talks to the
  web service, which proxies `/api/backend/*`. Set `COOKIE_SECURE=true` (the script
  does) because both public URLs are HTTPS.
- **Connection count matters.** Each Cloud Run instance keeps its own pool, so with
  `--max-instances 4` you can open a few dozen connections. Use Neon's pooled
  connection string, or keep `max-instances` low.
- **Artifact Registry is 0.5 GB free.** Two images are roughly 350 MB compressed.
  Prune old versions if you deploy often:

  ```bash
  cat > cleanup.json <<'JSON'
  [{"name":"delete-old","action":{"type":"Delete"},"condition":{"olderThan":"14d","tagState":"any"}}]
  JSON
  gcloud artifacts repositories set-cleanup-policies stockpilot \
    --location=us-central1 --policy=cleanup.json
  ```

- **No Docker on GCP?** A single `e2-micro` VM in `us-central1` (1 GB RAM, 30 GB disk)
  is the only way to keep Postgres on GCP for free: run the compose stack plus a TLS
  proxy there. Budget for swap; Next, Nest and Postgres together are tight in 1 GB.

For a pure-portfolio demo on other free tiers, use the Vercel + Render + Neon
path above; the app code is identical, only `API_INTERNAL_URL` changes.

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
- [`docs/DEMO-READINESS.md`](docs/DEMO-READINESS.md) — verified status, credential setup, smoke tests, demo-day checklist
- [`docs/DEMO.md`](docs/DEMO.md) — the twelve-minute walkthrough
- [`docs/SUBMISSION.md`](docs/SUBMISSION.md) — what is real vs simulated, evidence, next
- [`docs/BUILD-STATE.md`](docs/BUILD-STATE.md) — live handoff, phase status and contracts
- [`docs/phases/`](docs/phases/) — one executed brief per phase
