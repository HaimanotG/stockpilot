# Phase 5c — Autonomy ladder, policy center, cancellable hold

**Outcome (executed):** 🟢 The autonomy ladder is now a product surface. The owner picks level 0–3,
sets the caps, sees every open order evaluated against them, and can run a level-3 send that is held
for 15 minutes and can be cancelled or released. `verify.sh full` is green.

## Goal

SRS §5.4 / FR-42 / AC-15, AC-19: make autonomy explicit, bounded and reversible.

## Built

1. **`PolicyService`** — stores `{ level, limits }` under the `policy-center` setting, merges defaults
   from `DEFAULT_POLICY_CONFIG`, and evaluates orders with the pure `assessPolicy` at level 3.
2. **`GET /api/policy`** — ladder, limits, hard blocks, today's spend, pending approvals and one
   evaluation row per actionable order (DRAFT, PENDING_APPROVAL, APPROVED, or SENT with a hold).
3. **`PUT /api/policy`** — level 0–3 and six limits, validated with zod.
4. **`POST /api/policy/orders/:id/send`** — requires level 3; if `assessPolicy` allows, sets
   `policyHoldUntil`, status `SENT`, emails `SCHEDULED`, and writes an `AgentRun` type `POLICY` with
   the reasons. If it blocks, returns the reasons and changes nothing.
5. **`.../release` and `.../cancel`** — release sends each scheduled email through the configured
   mail provider and stamps `sentAt` + `providerMessageId`; cancel returns the order to `APPROVED`
   and cancels the emails.
6. **`@Cron` every minute** — releases any hold whose window has expired, so the 15-minute promise is
   real rather than decorative.
7. **`/policy` UI** — ladder cards, editable limits, per-order evaluation with reasons, and
   Send / Cancel hold / Release now.

## Evidence

- Level 3 send on `PO-20261209-007` (total 1,515.60, allow-listed supplier, reliability 0.97):
  `allowed: true`, hold set 15 minutes out, one email created as `SCHEDULED`.
- Cancel: `cancelled: true`, order `APPROVED`, email `CANCELLED`, no `sentAt`.
- Send + release: `released: true`, one provider message id, email `SENT`, order `SENT`, hold cleared.
- A 5,292 order is blocked by the 5,000 per-order cap; a 6,985.86 order from a non-allow-listed
  supplier is blocked on value, allow-list and reliability at once.
- `send` at level 2 is rejected before any policy check.

## Decisions recorded

- The policy is the authority; the UI only reflects it.
- A passing send is held, not sent. `SCHEDULED` is the honest state for "allowed, not yet gone".
- The cron release and the manual release use the same `dispatch()` path.
- Policy reliability is the supplier's contracted score; observed on-time history stays on the
  scorecard so the two numbers are not confused.

## Do not

- Let the page or the model change the level or limits mid-run.
- Send without a hold, or release a cancelled hold.
- Add a hard-block bypass for convenience.

## Handoff

- Phase 6: Telegram deep-links an approval or a held send into the console.
- Phase 7: the eval suite can add a case for each policy veto and each hold transition.
