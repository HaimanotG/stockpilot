# Phase 8 — Final audit

**Outcome (executed):** 🟢 A clean volume + `pnpm run setup` produces the canonical dataset, the full
gate is green, all thirteen screens return 200, the demo script was walked end to end, and the reset
path was re-verified. `docs/SUBMISSION.md` records what is real, simulated and next.

## Goal

Catch the failures a reviewer would hit first: setup commands, reset, dead routes, numbers that do
not match the dashboard, and any demo step that no longer works.

## Found and fixed

1. **`pnpm setup` never ran the workspace script.** `setup` is a built-in pnpm command (shell
   completion), so the package script was shadowed and the database was never started. Every
   instruction now says `pnpm run setup`; a clean volume was used to prove it.
2. **The seed did not clear the tables added after Phase 4.** A receipt or a Telegram thread could
   survive a reset and change the starting risk counts. `receivingDocument`, `receivingException`,
   `inboundMessage` and `telegramMessage` are now cleared first; one `pnpm db:seed` after a receiving
   demo restores `61 critical / 57 high / 134 medium / $96,315.61`.
3. **The daily cap blocks a level-3 send after a full-capital approval.** This is correct policy, not
   a bug; `docs/DEMO.md` now says to show the ladder on a fresh seed (or raise the cap), and the page
   shows the reason.

## Verified

- `docker compose down -v` → `pnpm run setup` → seed complete on an empty volume.
- `pnpm build` exits 0; `./scripts/verify.sh full` passes.
- `/dashboard /inventory /purchase-orders /approvals /agent /suppliers /reports /settings /receiving
  /inbox /copilot /policy /telegram` all return 200 after login.
- Analysis → `WAITING_APPROVAL` with 4 tools and zero X calls; approve sends 7 lines; a second approve
  returns 400.
- A delay reply applied `2026-12-04 → 2026-12-16`; a clean document closed the order and received 384
  units.
- The Telegram brief composed its counts from the live engine.

## Docs

- `docs/DEMO.md` — twelve-minute walkthrough.
- `docs/SUBMISSION.md` — real vs simulated, evidence, non-goals, next.
- `README.md` — surfaces, screens, routes, channels, tests.

## Handoff

The v1.2 scope is complete and demonstrable. The remaining backlog is listed in
`docs/SUBMISSION.md#what-i-would-build-next`; the highest-value item is a scheduled Gmail mailbox
poller (the classifier, decision table, persistence and apply path are already in place).
