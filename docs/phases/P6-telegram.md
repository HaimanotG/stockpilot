# Phase 6 — Telegram channel

**Outcome (executed):** 🟢 The bot carries the daily brief, delay alerts, the approval queue, approval
by command and a photographed delivery note. With a token it delivers to the Bot API; without one it
records the exact messages and shows the same thread in the console. `verify.sh full` is green.

## Goal

SRS §6.F / AC-9, AC-19: meet the owner where the work happens, with the same atomic approval as the
console.

## Built

1. **`TelegramService`** — one handler for the webhook and `/telegram/*`. `send()` records every
   message and posts to `api.telegram.org` when `TELEGRAM_BOT_TOKEN` is set.
2. **Brief** — risk counts, capital required, pending orders and the approval id, all from the live
   portfolio.
3. **Alert** — supplier delay: affected and critical SKU counts from `riskOf`, with the first SKUs.
4. **Commands** — `/start`, `/help`, `/status`, `/approvals`, `/approve <id>`, `/reject <id> [reason]`.
   Approve calls `ApprovalsService.approve`, so the atomic claim and the console cannot double-send.
5. **Photo** — an inbound photo is filed as a `PHOTO` message and points at `/receiving`.
6. **`TelegramMessage`** — the thread the console renders; direction, kind and payload.
7. **`/telegram` UI** — the conversation, send buttons, the pending approval with Approve/Reject and
   the config panel.
8. **`send_telegram` tool** — now calls the channel; still X class and policy-gated.

## Evidence

- Brief: `61 critical and 57 high-risk SKUs · capital required 96315.61 · no approval pending`.
- Alert: `Polar Frozen Goods slips 7 days · 39 affected · 35 critical`.
- `/approvals` listed the batch id; `/approve` processed 7 lines; a second `/approve` returned
  `already been decided`.
- Photo: `Delivery note received and filed`.
- Thread: 5 inbound / 7 outbound rows.
- `/telegram` renders 200 in demo mode.

## Decisions recorded

- The simulator and the webhook share one code path; a token changes delivery only.
- Telegram approval is the console approval, not a second implementation.
- Demo mode records rather than pretends; `delivered: false` is explicit.

## Do not

- Add a second approval path for the bot.
- Deliver a brief with a number the engine did not compute.
- Require a token for the demo to work.

## Handoff

- Phase 7: Gmail/webhook ingestion and document extraction; then the recorded demo script.
