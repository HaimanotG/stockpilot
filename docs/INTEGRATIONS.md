# StockPilot — Integrations

StockPilot talks to Google Sheets, Gmail, Google Calendar, Gemini, and Cloud
Scheduler. Every provider has a **real** adapter and a **demo** adapter behind the
same interface, so the app runs end-to-end with zero credentials and switches to
live services with environment variables only.

---

## 1. Modes at a glance

| Service | Real adapter | Demo adapter | Selected by |
| --- | --- | --- | --- |
| Google Sheets | Reads and rewrites a live spreadsheet | Reads seeded Postgres rows | `GOOGLE_MODE=real` + `GOOGLE_SHEET_ID` |
| Gmail | Sends via Gmail API | Records in Postgres, fake id | `GOOGLE_MODE=real` + OAuth |
| Google Calendar | Creates events | Stores follow-up rows | `GOOGLE_MODE=real` + OAuth |
| Gemini | Live API | Rule-based templates | `GEMINI_API_KEY` set |
| Cloud Scheduler | HTTP trigger | In-process cron mirror | `SCHEDULER_ENABLED` |

`GOOGLE_MODE` accepts `auto` (default), `real` or `demo`:

- **auto** — use real APIs only when all required credentials exist, otherwise demo.
- **real** — force real; missing credentials surface as `ERROR` in `/settings`.
- **demo** — force demo adapters even if credentials exist (useful for recordings).

The assignment requires **two free third-party APIs**; this build uses **four**
(Sheets, Gmail, Calendar, Gemini), with Cloud Scheduler as the proactive trigger.

---

## 2. Google OAuth setup

You need one OAuth client (type: **Web application**) with these scopes:

```
https://www.googleapis.com/auth/spreadsheets
https://www.googleapis.com/auth/gmail.send
https://www.googleapis.com/auth/gmail.readonly
https://www.googleapis.com/auth/calendar.events
https://www.googleapis.com/auth/userinfo.email
```

### 2.1 Create the client

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or
   select a project.
2. Enable **Google Sheets API**, **Gmail API** and **Google Calendar API**.
3. Go to *APIs & Services → OAuth consent screen*, choose **External**, add your
   own Google account as a **Test user**.
4. Go to *Credentials → Create credentials → OAuth client ID → Web application*.
5. Add these authorised redirect URIs:

   ```
   http://localhost:53682/oauth2callback        # CLI bootstrap (google:auth)
   http://localhost:4000/api/integrations/google/callback   # in-app Connect button
   ```

   The second URI must match `API_PUBLIC_URL`; in production use
   `https://<api-host>/api/integrations/google/callback`.

6. Copy the client id and secret into `.env`:

   ```bash
   GOOGLE_CLIENT_ID="....apps.googleusercontent.com"
   GOOGLE_CLIENT_SECRET="...."
   ```

### 2.2 Connect from the app

With the client id and secret in `.env`, restart the API once, then open
**Settings → Integrations** and click **Connect Google** on the Gmail, Sheets or
Calendar row. The same button appears on all three because they share one OAuth
token. Google returns to `GET /api/integrations/google/callback`, which:

- exchanges the code for a refresh token,
- installs it in the running process (no restart needed),
- writes `GOOGLE_REFRESH_TOKEN` into `.env` so the connection survives a restart,
- records the Google account email on the integration rows.

If the consent screen returns without a refresh token, revoke prior access at
<https://myaccount.google.com/permissions> and click Connect again.

### 2.3 CLI bootstrap (alternative)

```bash
pnpm --filter @stockpilot/api google:auth
```

The script prints a consent URL, opens a loopback server on port `53682`, exchanges
the returned code, and prints:

```
GOOGLE_REFRESH_TOKEN="1//..."
```

Paste that into `.env`, then set:

```bash
GOOGLE_MODE="real"
GOOGLE_SHEET_ID="<your spreadsheet id>"
```

Restart the API. `/settings` should now show Sheets, Gmail and Calendar as
`CONNECTED`.

> The refresh token grants long-lived access. Keep `.env` out of version control
> (it is already in `.gitignore`).

---

## 3. Google Sheets — the data mirror

The real adapter reads two ranges. The header row is normalised to lowercase
alphanumeric keys, so `Lead Time Days` → `leadtimedays`.

### 3.1 Inventory sheet (`Inventory!A1:N501` by default)

| Header (any casing/spacing) | Type | Example | Required |
| --- | --- | --- | --- |
| `sku` | string | `BEV-0042` | yes |
| `name` | string | `Cold Brew 330ml` | yes |
| `category` | string | `Beverages` | no |
| `unit` | string | `bottle` | no |
| `currentStock` | number | `48` | yes |
| `unitCost` | number | `0.82` | yes |
| `unitPrice` | number | `1.60` | yes |
| `packSize` | integer | `12` | no (default 1) |
| `moq` | integer | `24` | no (default 0) |
| `supplierCode` | string | `SUP-003` | no |
| `supplierName` | string | `Highland Beverages` | no |
| `supplierEmail` | string | `orders@highland.example` | no |
| `leadTimeDays` | integer | `4` | no (default 5) |
| `minOrderValue` | number | `250` | no |

### 3.2 Sales sheet (`Sales!A1:E20001` by default)

| Header | Type | Example |
| --- | --- | --- |
| `sku` | string | `BEV-0042` |
| `date` | ISO date | `2026-12-01` |
| `quantity` | number | `14` |
| `revenue` | number | `22.40` |

Rows missing `sku` or `date` are ignored. Numbers tolerate `$` and `,`.

### 3.3 Import (sheet → app)

```bash
curl -X POST http://localhost:4000/api/integrations/sheets/sync \
  -H "cookie: sp_token=<jwt>"
```

or click **Sync now** in `/settings`. The import:

1. Reads inventory and sales.
2. Upserts suppliers and products by code/SKU.
3. Upserts sales rows on `(productId, date)` so re-syncs never duplicate.
4. Updates `Product.currentStock` and records `lastSyncAt`.
5. Invalidates the analysis cache.

In demo mode the same interface reads the seeded Postgres tables, so the sync
endpoint is always exercisable and always reports a row count.

### 3.4 Export (app → sheet)

The export writes the current database back to the spreadsheet. It is the
reverse of the import and uses the same header contract, so a round trip is
lossless for the columns above.

```bash
curl -X POST http://localhost:4000/api/integrations/sheets/export \
  -H "cookie: sp_token=<jwt>"
```

or click **Export to sheet** in `/settings`. The export is also available as a
token-guarded scheduler target, `POST /api/scheduler/sheets-export`, and as an
opt-in in-process cron.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GOOGLE_SHEET_EXPORT_INVENTORY_RANGE` | value of `GOOGLE_SHEET_INVENTORY_RANGE` | Inventory tab written by an export |
| `GOOGLE_SHEET_EXPORT_SALES_RANGE` | value of `GOOGLE_SHEET_SALES_RANGE` | Sales tab written by an export |
| `SHEETS_EXPORT_ENABLED` | `false` | In-process export cron |
| `SHEETS_EXPORT_CRON` | `30 7 * * *` | Export cadence when enabled |

Behaviour:

1. Creates the target tab when missing and grows the grid to fit the snapshot.
2. Clears the configured export range, so removed products/sales do not linger.
3. Writes the header and then chunks of 1,000 rows, keeping each call inside the
   Sheets request limit.
4. Aggregates sales per SKU per day, matching the import contract.
5. Records the export time, shown as **last export** on `/settings`.

> An export **overwrites** the target range. Point the export ranges at
> `InventoryExport!A1:N5001` / `SalesExport!A1:E20001` if the source spreadsheet
> must keep its hand-edited values.

> Writing needs the full `spreadsheets` scope. Tokens minted before this change
> were read-only: click **Connect Google** again (or re-run
> `pnpm --filter @stockpilot/api google:auth`) and approve the new scope.

---

## 4. Gmail — supplier communication

- **Real:** builds a `text/plain` MIME message, base64url-encodes it, and calls
  `users.messages.send` as `me`. Returns the Gmail message id.
- **Demo:** returns a synthetic `demo-<timestamp>-<rand>` id. The composed email is
  still persisted on the `SupplierEmail` row (subject, body, status `SENT`,
  message id), so the UI and audit trail are complete.

Emails are only sent **after approval**. Both purchase-order emails and delivery
chase emails go through the same provider.

To test the connection from `/settings`, click **Send test email**; it posts to
`POST /api/integrations/test-email` and reports the provider and message id. The
recipient defaults to the signed-in user's email and is editable in the row. If
the row says **Connect Google**, sign in first (see §2.2) — Gmail only sends; the
read scope is requested for the future mailbox poller.

---

## 5. Google Calendar — delivery follow-ups

On approval, each purchase order gets a follow-up reminder for **expected delivery
+ 1 day**. The event is a 30-minute block at 09:00 in `APP_TIMEZONE` with a popup
reminder.

- **Real:** `events.insert` on `GOOGLE_CALENDAR_ID` (default `primary`), returns
  `eventId` and `htmlLink`.
- **Demo:** returns a synthetic `demo-event-…` id; the `DeliveryFollowUp` row still
  stores the date and status.

A chase approval schedules a second follow-up 48 hours out.

---

## 6. Gemini — interpretation and prose

### 6.1 Setup

1. Get a free key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
2. Set `GEMINI_API_KEY` and optionally `GEMINI_MODEL` (default `gemini-3.5-flash-lite`).
3. Restart the API.

No key? Everything still works — the app runs in **template mode**, where the same
structured facts are rendered by deterministic string builders.

### 6.2 What Gemini is asked to do

| Call | Input | Output | Guardrail |
| --- | --- | --- | --- |
| Command intent | Owner's free text | `{intent, sku?, question?}` | Zod enum; keyword router fallback |
| Portfolio explanation | Summary + focus SKUs | `{headline, narrative, focusOrder, risks, actions}` | `focusOrder` filtered to engine SKUs |
| Product explanation | One SKU's facts | `{summary, risks, actions}` | Numbers injected, never generated |
| Supplier emails | PO lines, totals, dates | `{poNumber, subject, body}` per order | Merged back onto engine values by PO number |
| Chase emails | Late orders, days late | `{poNumber, subject, body}` | Same merge |
| Daily report | Metrics + watchlist | `{title, markdown}` | Metrics come from engine |

### 6.3 Reliability

- One batched request per run (emails are drafted in a single call).
- Strict Zod schemas; invalid responses are discarded.
- Any failure logs `lastError` and returns the template — visible on `/agent`.
- The model never sees a request to compute a quantity; prompts contain the numbers
  as facts and ask only for language.

---

## 7. Cloud Scheduler — proactive triggers

Two token-guarded endpoints:

| Job | Endpoint | Default schedule |
| --- | --- | --- |
| Daily analysis | `POST /api/scheduler/daily-analysis` | `0 7 * * *` |
| Supplier follow-up | `POST /api/scheduler/supplier-followup` | `0 9 * * *` |

Both require the header:

```
x-scheduler-token: $SCHEDULER_TOKEN
```

and return `201` with `{ id, status }` on success, `401` without a valid token.

### 7.1 Real Cloud Scheduler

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

### 7.2 Local mirror

The API also registers the same jobs in-process with `@nestjs/schedule` when
`SCHEDULER_ENABLED=true`, using `SCHEDULER_CRON` and `SCHEDULER_TIMEZONE`. This
keeps the demo proactive without any GCP setup. Guard rails:

- A scheduled analysis is skipped if a run is already `RUNNING` or
  `WAITING_APPROVAL` in the last hour.
- A scheduled follow-up is skipped if a pending follow-up approval exists or there
  are no late orders.
- Scheduled runs sign emails as the workspace owner (first user by `createdAt`).

`GET /api/scheduler/config` returns the active config (public, no token needed).

---

## 8. Timezone

`APP_TIMEZONE` (default `Africa/Addis_Ababa`) defines what "today" means for sales
windows, stockout dates, report dates and calendar events. The scheduler uses
`SCHEDULER_TIMEZONE` for cron evaluation. Keep them aligned.

---

## 9. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Integrations show `DEMO_MODE` | Credentials incomplete | Set client id/secret/refresh token and `GOOGLE_MODE=real` |
| Sheets sync imports 0 rows | Wrong range or header row | Check `GOOGLE_SHEET_*_RANGE` and headers |
| Gmail 403 | Scope or test-user missing | Re-run `google:auth`, add yourself as a test user |
| Calendar events not appearing | Wrong calendar id | Set `GOOGLE_CALENDAR_ID` or use `primary` |
| Gemini always template | No key or invalid key | Check `GEMINI_API_KEY`; see `/agent` status |
| Scheduler returns 401 | Token mismatch | Match `x-scheduler-token` to `SCHEDULER_TOKEN` |
| "a run is already in flight" | Overlapping schedules | Wait for approval or adjust the cron |

---

## 10. Security notes

- OAuth refresh token and Gemini key live only in `.env`, never in the client.
- The browser holds an httpOnly cookie, not a bearer token.
- Scheduler endpoints are public but token-gated; rotate `SCHEDULER_TOKEN` in
  production.
- Demo mode performs no external network calls for mail or calendar.
