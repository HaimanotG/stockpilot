# StockPilot — Demo Guide

A five-minute walkthrough that shows the full loop: observe → analyse → draft →
approve → execute → report, plus the proactive schedule.

---

## Before you start

```bash
cp .env.example .env
pnpm setup
pnpm dev
```

- Web: http://localhost:3000
- API: http://localhost:4000/api/health
- Login: `owner@northwindmart.com` / `demo1234`

If the API is already running, check health:

```bash
curl -s http://localhost:4000/api/health | jq
```

You want `"database":"up"`. `"ai":"template"` and `"google":"auto"` are fine — the
demo is designed to run with or without external credentials.

---

## 1. The situation (≈45s)

Open **/dashboard**.

Point out:

- **Critical / high / medium counts** — SKUs whose days of cover is shorter than the
  supplier lead time (or close to it).
- **Capital required** — what it costs to restore cover, computed by the engine.
- **Demand trend** and **category mix** — the catalogue shape.
- **Critical queue** — the SKUs that will run dry before a new order can land.
- **Recent activity** — the agent's last actions.

One line: *“Everything on this screen is deterministic arithmetic. The model hasn't
computed a single number.”*

---

## 2. One SKU in detail (≈45s)

Open **/inventory**, then a critical SKU.

Show:

- The forecast line vs. the 7/14/28-day averages.
- **Stock position** = on hand + on order.
- **Days of cover** vs. **lead time** — why it is critical.
- **Reorder point** and **target stock** with the exact formula.
- The rule-generated **reasons** list.
- The **Reorder** button (creates a draft / jumps to the action).

---

## 3. Run the agent (≈60s)

Go to **/agent**.

Option A — click **Run analysis**.
Option B — type a command, e.g. *“Run today's analysis”*.

Watch the run appear. Open it.

Show the **execution trace**: Ingest → Analyse → Recommend → Draft → Reason →
Approval → Report, each with a sequence number, phase and outcome. Open the
generated **briefing** on the right. Note the run is **WAITING_APPROVAL** — nothing
has been sent.

One line: *“The agent is autonomous up to the point where money leaves the
building.”*

---

## 4. Review and approve (≈75s)

Go to **/approvals**, open the pending batch.

Show:

- The supplier-grouped purchase orders, line by line, with quantities and totals.
- The drafted **supplier email** for a PO.
- The **approve** and **reject** controls.
- The “what happens on approve” list.

Click **Approve**.

Then show the receipts:

- Each PO moved **DRAFT → APPROVED → SENT**.
- Email **sent** (real Gmail or demo outbox).
- **On-order** increased so the same units are not re-ordered.
- A **delivery follow-up** booked for expected + 1 day.
- The run is now **COMPLETED**.

Optional: open the same approval and try to approve again — the API returns **400**
(atomic claim, no double send).

---

## 5. Supplier follow-ups (≈45s)

Back on **/agent**, click **Chase late suppliers** (or run *“Chase the late
suppliers”*).

The run finds the two seeded late POs, drafts chase emails with the days-late, and
again pauses for approval. Approve it to see:

- Chase emails sent.
- A second follow-up scheduled 48 hours out.

---

## 6. Reports and settings (≈45s)

Open **/reports** — the archive, with today's briefing rendered from engine metrics.
Select yesterday's report to compare.

Open **/settings**:

- **Integrations** — Sheets, Gmail, Calendar, Gemini, each with real/demo status and a
  test action.
- **Inventory policy** — drag safety stock / review period / risk horizon, save, and
  explain that the next analysis re-plans the catalogue.
- **Scheduler** — the cron, timezone and the token-guarded Cloud Scheduler target.

---

## 7. The proactive trigger (≈30s)

Show that the agent runs without a human in the loop for analysis:

```bash
curl -s -X POST http://localhost:4000/api/scheduler/daily-analysis \
  -H "x-scheduler-token: dev-scheduler-token" | jq
```

And that it rejects a bad token:

```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -X POST http://localhost:4000/api/scheduler/daily-analysis
# 401
```

In production the same endpoint is a Cloud Scheduler job. Locally, the same job also
runs in-process on `SCHEDULER_CRON`.

---

## 8. Close (≈15s)

Recap the boundary:

- **Deterministic engine** — every number, unit-tested.
- **Gemini** — language only: intent, explanation, prioritisation, prose.
- **Approval gate** — autonomous drafting, human execution.
- **Fallbacks** — templates without a key, demo adapters without OAuth, so the demo
  never dies on stage.

---

## Reset the demo

To replay from a clean dataset:

```bash
pnpm db:push --force-reset
pnpm db:seed
```

The seed is deterministic, so the story is identical every time.

---

## Troubleshooting on stage

| Problem | Fix |
| --- | --- |
| Dashboard 401 | Re-login; cookie expired |
| Empty dashboard | Run `pnpm db:seed`; check `docker compose ps` |
| Agent run errors | Check API logs; Gemini key optional |
| Approval sends nothing | Check `/settings` integration status; demo mode still records emails |
| Port 5433 busy | Change the mapping in `docker-compose.yml` and `DATABASE_URL` |
| Port 3000/4000 busy | Change `API_PORT` / the Next dev port and the rewrite target |
