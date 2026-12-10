# Phase 5a — Persisted inbound triage

**Outcome (executed):** 🟢 Supplier replies are now rows, not a preview. Each is classified, stored,
and can be applied (ETA only, with a before/after record), queued for approval, dismissed or left as
an exception. `get_inbox` reads the real queue. `verify.sh full` is green.

## Goal

FR-29–FR-36 / AC-8, AC-10, AC-11: make the inbox a first-class object with an auditable lifecycle.

## Built

1. **Schema** — `InboundMessage` with intent, confidence, `suspicious`, `fields`/`decision` JSON,
   status, source, `appliedChange`, `receivedAt`/`processedAt`, and FKs to `Supplier` and
   `PurchaseOrder`.
2. **Simulator persists** — `/agent/inbox/simulate` classifies the generated reply, stores it, and
   returns `inboundId` alongside the preview. Suspicious or sub-0.70 messages are stored as
   `EXCEPTION`.
3. **Apply** — `POST /api/agent/inbox/:id/apply`:
   - `CONFIRMATION`/`DELAY` with a date → update `PurchaseOrder.expectedDelivery`, store
     `{before, after}`, mark `APPLIED`; if the decision proposed an expedite, also queue a
     `SUPPLIER_REPLY` approval;
   - every other intent → `SUPPLIER_REPLY` approval, message `QUEUED`;
   - suspicious or confidence < 0.70 → `EXCEPTION`, no change.
4. **Dismiss** — `POST /api/agent/inbox/:id/dismiss { note }`; the note is stored in `appliedChange`.
5. **Tool** — `get_inbox` now returns `UNREAD`/`EXCEPTION` rows; the stub note is gone.
6. **UI** — `/inbox` shows the persisted queue, the selected message's classification and decision,
   Apply/Dismiss, and the before → after expected date.

## Evidence

- Three simulations (DELAY, INJECTION, PARTIAL) persisted as three rows with the expected intents.
- DELAY applied `2026-12-04 → 2026-12-16` and queued an approval for the expedite.
- INJECTION applied nothing and became `EXCEPTION`.
- PARTIAL became `QUEUED` with an `approvalId`.
- Re-applying an `APPLIED`/`QUEUED` message is rejected.
- `pnpm db:seed` restores the demo dataset.

## Decisions recorded

- The date change is the only auto-applied effect; a reroute, counter-offer or reply is always an
  approval.
- One row per message; classification and decision are frozen at ingest and stored with the row, so a
  later model or rule change cannot rewrite history.
- `appliedChange` is the undo record for the internal update.

## Do not

- Apply anything from a suspicious message or one below 0.70.
- Treat a message body as an order.
- Let a second apply touch the same row.

## Handoff

- Phase 5b: the Gmail/webhook source can insert `InboundMessage` rows directly; `apply` and the
  classification table stay unchanged.
- Phase 6: autonomy ladder and Telegram.
