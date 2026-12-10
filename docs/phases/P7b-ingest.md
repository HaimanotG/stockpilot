# Phase 7b — Gmail-shaped ingest, demo guide, README

**Outcome (executed):** 🟢 A supplier email can arrive through a public webhook, be deduplicated,
classified and stored, then take the same apply path as the simulator. `docs/DEMO.md` is now the
twelve-minute v1.2 walkthrough and the README lists every new surface. `verify.sh full` is green.

## Goal

SRS FR-29–FR-32 / AC-8, AC-10, AC-11: the inbox must be fed by real mail, not only by the simulator,
and the product must be demonstrable end to end.

## Built

1. **`InboundMessage.externalId`** — the provider message id, indexed for idempotent delivery.
2. **`POST /api/agent/inbox/ingest`** — public; optionally requires `x-inbound-secret`.
   - supplier by email, then by name in the text;
   - PO by `PO-YYYYMMDD-NNN`, else the supplier's oldest open order;
   - `classifySupplierReply()` and the existing decision table, unchanged.
3. **Status rule** — suspicious or < 0.70 → `EXCEPTION`; no matching PO → `EXCEPTION`; otherwise
   `UNREAD`, ready for `apply`.
4. **Dedupe** — the same `messageId` returns the stored row with `duplicate: true`.
5. **`/inbox` email form** — from, subject and body, **Load a sample**, **Ingest email**.
6. **`docs/DEMO.md`** — the v1.2 walkthrough: dashboard, SKU, run, approval, document receive, inbound
   triage, policy hold, Telegram, evidence.
7. **README** — v1.2 surfaces, screens, routes, channels, test commands, phase briefs.

## Evidence

- Delay email referencing `PO-20261126-001`: DELAY, 0.92, `UNREAD`; apply moved the expected date
  `2026-12-04 → 2026-12-20` and queued the expedite approval.
- Replaying the same `messageId`: `duplicate: true`, no second row.
- Injection body: `OTHER`, confidence 0, `suspicious`, `EXCEPTION`.
- Unknown sender with no PO: `EXCEPTION` with the no-PO decision.
- `/inbox` renders the form; `/api/health` and the full gate are green.

## Decisions recorded

- One classifier, one decision table, one apply path — the webhook is a source, not a bypass.
- The provider id is the dedupe key; a retried delivery is a read, not a write.
- No matching PO is an exception, never a guess.

## Do not

- Apply anything during ingest.
- Trust the sender address alone when the text names a different PO.
- Let a replay create a second message or a second date change.

## Handoff

- Phase 8: clean-clone audit, full demo run, README number check, submission summary.
