# StockPilot — Demo readiness & integration runbook

This is the practical companion to `docs/DEMO.md`. It answers three questions:

1. **Is the app ready?** — the current verified status.
2. **How do I connect Gemini, Telegram, Google and the scheduler?** — exact steps.
3. **How do I prove it and run the demo without surprises?** — smoke tests, checklist, reset.

---

## 1. Status snapshot

Verified on **2026-12-10** against the running local stack (Postgres 16 in Docker,
API on `:4000`, web on `:3000`):

| Check | Result |
| --- | --- |
| `./scripts/verify.sh fast` | ✅ 66 core + 116 agent tests, API build, web typecheck |
| `pnpm smoke` (read-only) | ✅ 33 checks — health, login, 13 API reads, 13 screens |
| `pnpm smoke:full` | ✅ 45 checks — adds analyse → approve → inbox apply → copilot |
| Seed | ✅ deterministic for a given day: 500 SKUs, 60 critical / 74 high / 122 medium, capital `$149,272.70` on 2026-12-11. Counts drift with the date because the seed is anchored to today — read the live values from `/api/agent/status`. |
| Analysis run | ✅ ends `WAITING_APPROVAL`, 7 POs, 18,464 units, zero X calls |
| Approval | ✅ sends, and a second approve returns **400** (atomic claim) |
| Inbound triage | ✅ `DELAY` classified 0.92, ETA moved with before→after recorded |
| Copilot | ✅ grounded answer, `verified: true` |
| Telegram | ✅ bot token and chat verified (real delivery available; demo mode records) |
| Gemini | ✅ connected (`gemini-3.5-flash-lite`); templates when no key is set |
| Google | ✅ Gmail token valid; Calendar `calendar.events` granted. Sheets stays `DEMO_MODE` until `GOOGLE_SHEET_ID` is set |

**Bottom line:** the product is demo-ready **as-is in demo mode**. Everything a
reviewer clicks works. Credentials only change whether calls leave the machine —
they do not unlock missing screens or logic.

> **Recording from `localhost`:** point `DATABASE_URL` at the Docker Postgres
> (`localhost:5433`), set `COOKIE_SECURE=false`, and run `pnpm db:seed`
> immediately before the take. If you do not want real supplier email or calendar
> writes, set `GOOGLE_MODE=demo`; the UI labels it honestly. The seed's supplier
> addresses end in `@suppliers.example`, so real Gmail sends bounce unless you
> first set addresses you control on `/suppliers`.

Run the same checks yourself:

```bash
pnpm dev            # terminal 1
pnpm smoke          # terminal 2, read-only
pnpm smoke:full     # writes data; run pnpm db:seed afterwards
```

---

## 2. What each credential unlocks

| Credential | Without it | With it |
| --- | --- | --- |
| `GEMINI_API_KEY` | Deterministic template prose; keyword command router | Real narrative briefs, supplier email wording, free-text command interpretation, optional vision extraction |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | Messages recorded in the `/telegram` thread | The same briefs/alerts/approvals delivered to a real phone |
| Google OAuth (`GOOGLE_*`) | Seeded Postgres stands in for Sheets/Gmail/Calendar | Live sheet sync, real email send, real calendar events |
| `SCHEDULER_TOKEN` (already set) | — | External Cloud Scheduler can trigger the same jobs |

**Demo recommendation:** connect **Gemini** and **Telegram** first. They are the
cheapest to set up and the most visible. Google OAuth is the most fiddly; the demo
is fully credible without it, and `/settings` honestly shows `DEMO_MODE`.

---

## 3. Gemini (5 minutes)

1. Open <https://aistudio.google.com/apikey> and create a free API key.
2. Put it in the **root** `.env`:
   ```bash
   GEMINI_API_KEY="AIza..."
   GEMINI_MODEL="gemini-3.5-flash-lite"
   ```
3. Restart the API (`Ctrl-C` the `pnpm dev` terminal, then `pnpm dev` again).
4. Confirm the mode changed:
   ```bash
   curl -s http://localhost:4000/api/health
   # {"status":"ok", ..., "ai":"gemini", ...}
   ```
   `/settings` should show Gemini as `CONNECTED`, and `/agent` shows `gemini`.
5. Exercise it:
   - `/agent` → type **“Run today's analysis”** — the brief and supplier emails
     now come from Gemini, but every number is still engine output.
   - `/copilot` → **“Explain BEV-0042”**.
   - `/settings` → integration status should show the model id; `lastError` stays
     null if the key is valid.

If a call fails, the API logs `lastError` and silently falls back to the template.
The app never breaks because Gemini is down.

**Vision (optional, API only):** `POST /api/receiving/orders/:id/documents` accepts
`{ "imageBase64": "<base64>", "mimeType": "image/jpeg" }` and uses Gemini when a key
is present. There is no image-upload control in the console yet — for the demo use
the **Template** scenarios (`clean`, `price`, `unknown`, `duplicate`, `total`),
which exercise the same extraction contract without a photo.

---

## 4. Telegram (10 minutes)

### 4.1 Create the bot

1. In Telegram, message **@BotFather** → `/newbot` → choose a name and username.
2. Copy the token.
3. Message your new bot once (e.g. “hi”) so it has a chat with you.
4. Get your chat id:
   ```bash
   curl -s "https://api.telegram.org/bot<TOKEN>/getUpdates" | grep -o '"chat":{"id":[-0-9]*'
   ```
   The number after `"id":` is `TELEGRAM_CHAT_ID`.
5. Set both in the root `.env` and restart:
   ```bash
   TELEGRAM_BOT_TOKEN="123456:ABC..."
   TELEGRAM_CHAT_ID="123456789"
   TELEGRAM_WEBHOOK_SECRET="pick-a-random-string"
   ```
6. Verify:
   ```bash
   curl -s -b <cookie> http://localhost:4000/api/telegram/status
   # configured: true, mode: "real"
   ```
   Click **Daily brief** on `/telegram` — it should arrive in Telegram.

> Outbound (brief, alert, approval confirmation) works with the token alone.
> **Inbound commands** (`/status`, `/approvals`, `/approve <id>`) work too: the API
> long-polls `getUpdates` automatically when no webhook is registered, so no tunnel
> is needed while the API is running. Only one API instance may poll a bot token at a
> time. The console command box calls the exact same handler.

### 4.2 Optional: public webhook

Long-polling is the default and is enough for a local demo. Register a webhook only
if you need Telegram to reach a public deployment or prefer push delivery. First
remove any stale webhook or the poller will get `409 Conflict`:

```bash
curl -X POST "https://api.telegram.org/bot<TOKEN>/deleteWebhook"
```

Then use a tunnel; ngrok is simplest:

```bash
# terminal 3
ngrok http 4000
# copy the https://....ngrok-free.app URL
```

Register the webhook (note the `/api` prefix):

```bash
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -H "content-type: application/json" \
  -d '{
    "url": "https://<your-tunnel>/api/telegram/webhook",
    "secret_token": "pick-a-random-string"
  }'
```

`secret_token` must equal `TELEGRAM_WEBHOOK_SECRET`. Then in Telegram:

```
/start
/status
/approvals
/approve <approval-id>
```

The approval uses the same atomic claim as the console: approving in both places
still sends once, and the second attempt returns “already decided”.

**Tunnel caveat:** free ngrok URLs change on restart — set the webhook again each
time. For a local recording, leave the webhook unset and let long-polling run. For
any recording, only one API instance should own the bot token; a second instance
logs `Conflict: terminated by other getUpdates request`.

---

## 5. Google Sheets, Gmail and Calendar (20–30 minutes, optional)

The full walkthrough is in `docs/INTEGRATIONS.md` §2. Short version:

1. Google Cloud Console → new project → enable **Sheets**, **Gmail** and
   **Calendar** APIs.
2. OAuth consent screen → External → add your account as a **Test user**.
3. Credentials → **OAuth client ID** → **Web application** → authorised redirect:
   ```
   http://localhost:53682/oauth2callback
   ```
4. Put the id and secret in `.env`, then:
   ```bash
   pnpm --filter @stockpilot/api google:auth
   ```
   Open the printed URL, approve, and paste the printed refresh token into `.env`:
   ```bash
   GOOGLE_MODE="real"
   GOOGLE_CLIENT_ID="....apps.googleusercontent.com"
   GOOGLE_CLIENT_SECRET="...."
   GOOGLE_REFRESH_TOKEN="1//..."
   GOOGLE_SHEET_ID="<spreadsheet id>"
   GOOGLE_CALENDAR_ID="primary"
   ```
5. Create a spreadsheet with two tabs (headers are normalised, so casing/spacing
   does not matter):

   **Inventory** — `sku, name, category, unit, currentStock, unitCost, unitPrice,
   packSize, moq, supplierCode, supplierName, supplierEmail, leadTimeDays,
   minOrderValue`

   **Sales** — `sku, date, quantity, revenue`

6. Restart, open `/settings` → Sheets/Gmail/Calendar should be `CONNECTED`.
   Click **Sync now** to import the sheet, **Export to sheet** to write the
   current database back, and **Send test email** (the recipient defaults to
   your signed-in email and is editable).
7. Before approving a batch, set supplier addresses you control on `/suppliers`:
   edit one inline, or use **Set every supplier email → Apply to all**. The seed
   uses `@suppliers.example`, which bounces. Gmail plus-addressing
   (`you+sup-bev@gmail.com`) keeps the ten suppliers separable in one inbox.

If anything is incomplete, set `GOOGLE_MODE="demo"` for the recording. Nothing
breaks; the badges tell the truth.

---

## 6. Scheduler

The in-process cron is already on (`SCHEDULER_ENABLED=true`, `0 7 * * *`). To prove
the external trigger without Cloud Scheduler:

```bash
curl -i -X POST http://localhost:4000/api/scheduler/daily-analysis \
  -H "x-scheduler-token: dev-scheduler-token"
# 201 {"id":"...","status":"WAITING_APPROVAL"} — or a skip reason if a run is in flight
```

Real Cloud Scheduler:

```bash
gcloud scheduler jobs create http stockpilot-daily \
  --schedule="0 7 * * *" \
  --time-zone="Africa/Addis_Ababa" \
  --uri="https://<your-api-host>/api/scheduler/daily-analysis" \
  --http-method=POST \
  --headers="x-scheduler-token=$SCHEDULER_TOKEN" \
  --attempt-deadline=540s
```

Repeat with `0 9 * * *` and `/api/scheduler/supplier-followup`.

---

## 7. Inbound email: webhook and Gmail poller

The demo accepts a Gmail-shaped payload. With `INBOUND_WEBHOOK_SECRET` empty the
route is open locally; if set, send `x-inbound-secret`.

```bash
curl -X POST http://localhost:4000/api/agent/inbox/ingest \
  -H "content-type: application/json" \
  -d '{
    "from": "polar.frozen.goods@suppliers.example",
    "subject": "Delay on PO-20261126-001",
    "body": "The delivery for PO-20261126-001 slips 6 days; new date 2026-12-16.",
    "messageId": "demo-msg-001"
  }'
```

The response shows the classification and outcome. Send the same `messageId` again
and it returns `duplicate: true` without re-applying the date change.

With Google OAuth connected, the API also polls the real mailbox every ten minutes
(and on demand):

```bash
curl -X POST http://localhost:4000/api/agent/inbox/poll \
  -H "x-scheduler-token: dev-scheduler-token"

curl -X POST http://localhost:4000/api/scheduler/inbox-poll \
  -H "x-scheduler-token: dev-scheduler-token"
```

The inbox page's **Check Gmail now** button calls the same route. It reads unread
mail from supplier addresses, classifies it, and marks it read. Without credentials
it returns `mode: "demo"` and leaves the queue untouched.

---

## 8. Demo-day checklist

### The day before

- [ ] `cp .env.example .env` (if fresh) and add any credentials you want to show.
- [ ] `pnpm run setup` on a clean volume, or `docker compose down -v && pnpm run setup`.
- [ ] `pnpm build` and `./scripts/verify.sh full` both exit 0.
- [ ] `pnpm smoke` passes; `pnpm smoke:full` passes, then `pnpm db:seed`.
- [ ] Record a backup screencast of the twelve-minute walkthrough.
- [ ] Decide the story: **demo mode** (safe) or **live Gemini + Telegram** (impressive).

### Ten minutes before

- [ ] `docker compose up -d db` → `docker compose ps` shows healthy.
- [ ] `pnpm db:seed` to restore the starting point, then read the live counts and capital from `/api/agent/status` (they drift with the date).
- [ ] `pnpm dev`; wait for both ports.
- [ ] `curl -s http://localhost:4000/api/health` → `database: up`.
- [ ] `pnpm smoke` → all green.
- [ ] Log in once so cookies and first paint are warm.
- [ ] Open the tabs you will use: `/dashboard`, `/agent`, `/approvals`,
      `/receiving`, `/inbox`, `/policy`, `/telegram`.
- [ ] If live Telegram: send one test message and wait for the reply. Long-polling
      is automatic; only re-register a webhook if you deliberately use one.
- [ ] Mute notifications except the demo phone.

### During the demo

Follow `docs/DEMO.md`. If you want the level-3 send to pass, do `/policy` **before**
approving the replenishment batch: the daily cap counts every order sent today, and a
full-capital approval spends it. Alternatively raise the cap or reseed.

Keep one honesty line ready:

> “Simulated boundaries are labelled in the UI. With credentials, the same
> interface calls the live provider; the engine and the numbers do not change.”

### After any mutating demo

```bash
pnpm db:seed
```

The seed clears `ReceivingDocument`, `ReceivingException`, `InboundMessage` and
`TelegramMessage` first, then rebuilds the deterministic state.

---

## 9. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `/api/health` unreachable | `pnpm dev` not running; check the API terminal |
| `database: down` | `docker compose up -d db`; check port 5433 |
| Login fails | `pnpm db:seed`; credentials are `owner@northwindmart.com` / `demo1234` |
| Dashboard shows 401 | Cookie expired — log in again |
| Gemini still `template` | Key missing/blank, or API not restarted |
| Telegram `configured: false` | Token or chat id missing; restart the API |
| Telegram commands ignored | API not running, or a stale webhook owns the updates. `deleteWebhook`, or use `/telegram` |
| `Conflict: terminated by other getUpdates request` | Another API instance is polling the same bot token. Stop it, or use a separate token |
| Google shows `DEMO_MODE` | `GOOGLE_MODE=auto` with incomplete OAuth; finish §5 or set `demo` |
| Sheets sync imports 0 rows | Wrong range or header row; check `GOOGLE_SHEET_*_RANGE` |
| Scheduler 401 | `x-scheduler-token` must match `SCHEDULER_TOKEN` |
| “a run is already in flight” | Pending approval exists; decide it or reseed |
| Level-3 send disabled | Set level 3 on `/policy` first; the daily cap may already be spent |
| Document apply refused | An unknown SKU must be mapped; or a dirty match opened an exception |
| Dashboard shows 0 critical and $0 capital | The DB has already been approved/sent, or `.env` points at a used/deployed database. Point `DATABASE_URL` at Docker Postgres and run `pnpm db:seed` |
| `pnpm dev` API exits with `JavaScript heap out of memory` | The API dev script now reserves 4 GB. If it still fails, run `pnpm --filter @stockpilot/api build && node apps/api/dist/main.js` |
| Approval receipt says `FAILED` after a real Gmail send | Calendar scope or supplier address is invalid. Set `GOOGLE_MODE=demo`, or re-run `google:auth` and use addresses you control |
| Login works from curl but not Safari | `COOKIE_SECURE=true` over plain `http://localhost`; set `COOKIE_SECURE=false` for a local recording |
| Port 3000/4000/5433 busy | Change the port and the matching URL/rewrite, or stop the other process |

---

## 10. What is real vs simulated (say this accurately)

| Area | Real | Simulated boundary |
| --- | --- | --- |
| Forecast, reorder point, budget, ROI backtest | Pure unit-tested engine | — |
| Agent runtime, verifier, policy, eval | Real (116 agent tests + 59 eval cases) | Deterministic planners when no Gemini key |
| Agent planning | Gemini function calling for analysis + copilot, with budgets, verifier and policy | Gemini key required; deterministic fallback otherwise |
| Supplier emails | Draft → approve → record | Local outbox unless Google OAuth is set |
| Supplier replies | Classifier, decision table, apply/undo, Gmail poller | Traffic from the simulator or webhook unless OAuth is configured |
| Delivery documents | Extraction contract, confidence, 3-way match | Template documents unless a Gemini key + image are sent |
| Telegram | Same handlers, same atomic approval | Demo mode records unless a token is set |
| Sheets / Gmail / Calendar | Adapter contracts | Seeded Postgres unless OAuth is set |

Do not claim a live Gmail send or a real Google Sheet when the badge says `DEMO`.
The product is designed so that admission costs nothing — the same flow is shown
either way.
