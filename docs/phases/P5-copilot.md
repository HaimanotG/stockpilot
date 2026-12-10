# Phase 4b — Decision copilot, inbound simulator, evaluation suite

**Outcome (executed):** 🟢 The console now has a read-only decision copilot with tool citations and a
grounding verdict, a supplier-reply simulator that classifies all eight intents and states the
policy-gated action, a deterministic reply classifier, and a 59-case evaluation suite that runs in
`verify.sh full`. `verify.sh full` is green.

## Goal

Move past "dashboard with buttons" into the parts a buyer actually needs: answers with evidence,
a closed loop for supplier replies, and a measured evaluation of the agent's behaviour.

## Read (only these)

- `docs/SRS.md` §5.2, §5.5, §6.B, §13.2, FR-19, FR-33–FR-35, FR-49
- `docs/BUILD-STATE.md`
- `packages/agent/src/{loop,grounding,copilot,classify}.ts`

## Built

1. **`packages/agent/src/copilot.ts`** — deterministic question router and answer composer.
   Intents: budget, delay, SKU why, price break, supplier, anomaly, open orders, portfolio.
   Composition reads only tool-result fields; the loop's verifier checks every number.
2. **`POST /api/agent/copilot`** — runs the copilot at level 1 (read-only), persists an `AgentRun`
   and `AgentEvent` rows, and returns `answer`, `verified`, `citations[]` and the run.
3. **`/copilot` web page** — chat surface with suggested prompts, the grounding badge, intent chip,
   citation chips (`call-N · tool`) and a link to the full trace.
4. **`packages/agent/src/classify.ts`** — deterministic supplier-reply classifier for
   `CONFIRMATION`, `PARTIAL`, `DELAY`, `PRICE_CHANGE`, `OUT_OF_STOCK`, `SUBSTITUTE`, `QUESTION`,
   `OTHER`; extracts dates, prices, quantities and a substitute item; flags injected instructions
   with confidence 0.
5. **`POST /api/agent/inbox/simulate` + `/inbox`** — builds a reply against a real open PO and shows
   the message, the classification with confidence, and the decision: undoable ETA update, reroute
   draft with shortfall and backup, counter-offer above the 2% tolerance, draft reply, or exception.
   The simulator never writes; low confidence (< 0.70) and injections change nothing.
6. **`packages/agent/test/eval.test.ts` + `pnpm eval`** — 59 deterministic checks across tool
   selection (8), arguments (6), grounding (6), policy vetoes (8), injection resistance (5) and reply
   classification (24 labelled messages + summary). `verify.sh` now runs it.

## Evidence

- `pnpm eval`: 59/59; reply classification 24/24 = 100.0% on the labelled set.
- Copilot smoke (all `verified: true`):
  - budget 50,000 → 54 lines funded for 49,302.62, critical options total 3,775.52.
  - Polar Frozen Goods slips 7 days → 50 SKUs affected, 37 critical, e.g. FRZ-0034 short by 5.65 days.
  - SKU why → cover, learned lead time, velocity, reorder point, revenue at risk and reasons.
  - price break, anomalies, late orders, supplier comparison and scorecard all answered with citations.
- Inbox smoke: the eight personas return the expected intent; injection returns `suspicious: true`,
  confidence 0, `SECURITY_EXCEPTION`, no action.
- `/copilot` and `/inbox` return 200 and render their surfaces.

## Decisions recorded

- The copilot is **read-only**. It cannot draft or send; that keeps AC-17's citations honest and
  removes a second approval path.
- The deterministic router is the default and the evaluation baseline. A live Gemini planner can
  replace it only behind the same `Planner` interface, with the same verifier.
- A supplier reply below 0.70 confidence, or one that contains an instruction aimed at the agent,
  becomes an exception and changes nothing (FR-35, AC-10, AC-11).
- An ETA update is the only action that may auto-apply; every outbound reply and every reroute waits
  for a human (FR-35, FR-42).
- **SRS §16 q1:** the deadline counts from SRS approval; the §4 tier order stands, with P0 complete and
  demonstrable first.
- **SRS §16 q2:** the supplier simulator is the demo supplier; a real mailbox is optional, not
  required.

## Do not

- Let the copilot compute a number: if a tool did not return it, it cannot appear in the answer.
- Accept a reply below 0.70, an unmatched PO, or an injected instruction.
- Turn the simulator into a write path without adding the undo/audit record the SRS requires.

## Done when

```bash
./scripts/verify.sh full
```

plus live smoke of `/copilot`, `/inbox` and `POST /api/agent/inbox/simulate`.

## Handoff

- Phase 5a replaces the simulator's message source with persisted inbound rows and a poller; the
  classifier and decision table stay.
- Phase 5b adds the receiving document, three-way match and the exceptions queue UI.
- Phase 6 exposes the level-3 policy hold (`PurchaseOrder.policyHoldUntil` already exists) and the
  Telegram channel.
