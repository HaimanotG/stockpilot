# StockPilot — Demo Guide (v1.2)

A twelve-minute walkthrough of the whole product: observe → analyse → draft → approve →
execute → receive → report, then the inbound, document, autonomy and Telegram surfaces.

Every number on screen is produced by `packages/core` or `apps/api`; the model never computes one.

> **Sequencing trap:** the level-3 autonomy demo (§7) only passes on a fresh seed
> **before** you approve the replenishment batch (§4). The daily cap counts every
> order sent today, so approving the batch first spends it. Either do §7 first,
> raise the daily cap on `/policy`, or reseed before §7.

---

## Before you start

```bash
cp .env.example .env
pnpm run setup
pnpm dev
```

- Web: http://localhost:3000
- API: http://localhost:4000/api/health
- Login: `owner@northwindmart.com` / `demo1234`

In a second terminal, `pnpm smoke` should be all green. Credential setup (Gemini,
Telegram, Google) and the full demo-day checklist are in
[`DEMO-READINESS.md`](DEMO-READINESS.md).

`/api/health` should show `"database":"up"`. `"ai":"template"` and `"google":"auto"` are fine —
the demo runs with or without external credentials.

---

## 1. The situation (≈45s) — `/dashboard`

- **Critical / high / medium counts**: SKUs whose days of cover is at or below supplier lead time.
- **Capital required**: the engine's cost to restore cover.
- **Demand trend**, **category mix** and the **critical queue**.
- The **ROI headline**: fill rate and stockout-days under the engine versus the baseline policy.

One line: *“Every figure is deterministic arithmetic, and the backtest that produced the ROI card
replays the last 90 days day by day.”*

---

## 2. One SKU, one formula (≈45s) — `/inventory` → a critical SKU

- Forecast vs the 7/14/28-day averages, with censored demand corrected for stockout days.
- **Learned lead time** from the supplier's delivery history, not just the contract value.
- **Reorder point** and **target stock**, with the exact inputs listed beside them.
- The rule-generated reasons, and **Reorder**.

---

## 3. Run the agent (≈60s) — `/agent`

Click **Run analysis** (or type *“Run today's analysis”*). Open the run.

- The trace shows each tool call, its class (R / X), duration and the fingerprint of its result.
- The run ends **WAITING_APPROVAL** with one PO per qualifying supplier, a drafted email per PO and a
  briefing. No class X tool ran.
- Point at the **budget** control: set it below capital required and re-run. Total order cost stays
  inside the budget and every unfunded critical SKU is flagged with its cheapest option.

One line: *“The agent is autonomous up to the point where money leaves the building.”*

---

## 4. Review and approve (≈75s) — `/approvals`

Open the batch.

- Supplier-grouped POs, line by line, the drafted email, and the approve/reject controls.
- **Approve**: each PO goes DRAFT → APPROVED → SENT, the email is sent (real Gmail or the demo
  outbox), on-order increases, and a delivery follow-up is booked.
- Try to approve again: **400**, atomic claim, no double send.

Optional: the same batch can be approved from `/telegram`; a tap on both channels still sends once.

---

## 5. Receiving from a document (≈90s) — `/receiving`

Pick an open order. In **Delivery document**:

1. Choose **Clean document** → **Extract document**. Show the document number, date, total and the
   per-field confidence (98%).
2. **Apply document** → the three-way match runs, stock and on-order move, the PO becomes `RECEIVED`,
   and a `SupplierDelivery` observation is recorded for the learned lead time.
3. On another order choose **Price variance** → extract → apply. The match refuses, `PRICE_VARIANCE`
   appears in the exceptions queue with expected vs actual and a proposed action, and no stock moves.
4. Choose **Unknown SKU**. The line is extracted at 40% confidence and apply is blocked until you map
   it to a real SKU (FR-37). The mapper is right there.
5. Resolve an exception with a note to close it.

One line: *“The document is an input, not a second way to move stock — the same matcher decides.”*

---

## 6. Inbound supplier triage (≈90s) — `/inbox`

Simulate a **Delay** and a **Partial**. Each row is persisted with its intent, confidence and a
decision.

- **Delay** → **Apply**: the expected date moves (before → after is shown) and, if the slip makes the
  line critical, an expedite approval is also queued.
- **Partial** → **Queue**: a `SUPPLIER_REPLY` approval, never an order.
- **Injection** → `EXCEPTION`: the message body is preserved, no instruction is followed.
- Use **Load a sample** and **Ingest email** to show the Gmail-shaped webhook
  (`POST /api/agent/inbox/ingest`). Send it twice with the same `messageId` and the second call is
  deduplicated.
- With Google OAuth connected, **Check Gmail now** reads unread supplier mail from the real mailbox
  and feeds the same queue; a delay sent from your own address moves the ETA with no simulator
  button. Without OAuth it answers `mode: "demo"` and changes nothing.

---

## 7. The autonomy ladder (≈75s) — `/policy`

- The four levels, the six limits and the hard blocks (payments, new suppliers, terms, deletes).
- Set **level 3**, then **Send in policy** on an allow-listed order inside the caps. Do this on a
  fresh seed, **before** approving a large batch: the daily cap counts every order sent today, and a
  full-capital approval fills it — the page shows that reason honestly. Raise the cap if you want to
  send afterwards.
- The order is `SENT` with a **15-minute hold**, the email is `SCHEDULED`, and a `POLICY` run records
  exactly which limits passed.
- **Cancel hold** → back to `APPROVED`, emails cancelled. Send again, then **Release now** → the mail
  provider sends and the hold clears. The one-minute cron releases an expired hold on its own.
- A 5,000+ order or a non-allow-listed supplier is blocked with the reason.

---

## 8. Telegram (≈60s) — `/telegram`

- **Daily brief**: risk counts, capital required and the pending approval, all from the live engine.
- **Delay alert**: affected and critical counts for a supplier slip.
- `/approvals`, `/approve <id>`, `/reject <id>` — the approval path is the console's atomic claim.
- **Approve / Reject / Open console** buttons on the brief; Approve asks for a second tap before
  the batch executes, so a stray tap never moves stock.
- **Ask a question** in plain language, e.g. "why is SKU-102 critical?" or "what if Polar slips
  5 days?" — the same grounded copilot answers with citations.
- **Photograph a delivery note** files it and points at `/receiving`.

Without `TELEGRAM_BOT_TOKEN` every message is recorded and shown in the thread; with a token the same
handlers deliver live.

---

## 9. Evidence it works (≈45s) — terminal

```bash
./scripts/verify.sh full   # core + agent + eval + schema drift
pnpm eval                  # the 59-case copilot/classifier suite
```

The eval suite covers intent routing, grounding refusals and prompt-injection detection. The copilot
(`/copilot`) answers only from tool results: ask it something outside the data and it says so.

---

## Reset the demo

Stop the API, then:

```bash
pnpm db:seed
```

The seed is deterministic: 500 SKUs, 10 suppliers, 45,000 sales rows and ~3,000 delivery observations.
If you received stock or ran an approval during the demo, run the seed once more so the starting risk
counts match `/dashboard`. `docker compose down -v && pnpm run setup` is the full reset.

---

## Troubleshooting on stage

| Problem | Fix |
| --- | --- |
| Dashboard 401 | Re-login; the cookie expired |
| Empty dashboard | `pnpm db:seed`; check `docker compose ps` |
| Agent run errors | Check the API log; Gemini is optional |
| Approval sends nothing | Check `/settings` integration status; demo mode still records emails |
| Level 3 button disabled | Set the level to 3 first |
| Document apply refused | Map every unresolved SKU; check the exceptions queue |
| Port 5433 busy | Change the mapping in `docker-compose.yml` and `DATABASE_URL` |
| Port 3000/4000 busy | Change the port and the Next rewrite target |
