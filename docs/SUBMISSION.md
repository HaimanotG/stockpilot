# StockPilot — submission notes

## What this is

An AI inventory and procurement manager for a small retailer. It forecasts stockouts,
recommends replenishment, drafts purchase orders and supplier emails, reads supplier
replies and delivery documents, receives goods with a three-way match, chases late
deliveries, reports to the owner, and can approve or send inside an explicit autonomy
policy. It runs on a schedule, on an inbound email, on a Telegram command, or from the
console.

Built on NestJS 11, Next.js 15, PostgreSQL 16, Prisma 7 and a pure TypeScript engine.

## The one design rule

**The language model never computes a business number.**

Every quantity that can reach a purchase order, an approval, a receipt or a report is
produced by `packages/core` (pure, unit-tested) or by an API service that reads the
database. Gemini writes prose, routes a command, and reads a document; it cannot invent
a price, a quantity or a date. The agent runtime's verifier rejects an answer containing
a number, date, SKU or PO that is not present in a successful tool result.

## What is real, what is simulated

| Area | Real | Simulated / adapter |
| --- | --- | --- |
| Demand, forecast, safety stock, reorder point, budget, backtest | Pure engine, unit-tested | — |
| Agent runtime, tool registry, policy ladder, verifier, eval | Real, 116 agent tests + 59 eval cases | Deterministic planners when no Gemini key |
| Agent planning | Gemini function calling (analysis + copilot) with budgets, verifier and policy; deterministic fallback if the model fails | Gemini key required for live planning |
| Supplier emails | Drafted, approved, recorded, provider adapter | Local outbox unless SMTP is configured |
| Supplier replies | Classifier, decision table, persistence, apply/undo | Simulator/webhook unless Gmail OAuth is configured |
| Delivery documents | Extraction contract, confidence, SKU confirmation, three-way match | Template documents unless a Gemini key and image are supplied |
| Telegram | Commands, approvals, brief, alerts, atomic claim | Demo mode records messages unless a bot token is set |
| Google Sheets / Calendar | Adapters and sync contract | Demo adapters unless OAuth is configured |
| Database | Postgres, seeded deterministic demo | Money is `Float` (production would use `Decimal`) |

Every simulated boundary is visible in the UI (`demo` / `template` badges) and has an
honest fallback. No screen pretends an external call happened.

## Evidence

```bash
pnpm run setup          # clean checkout: install, Postgres, schema, seed
pnpm build              # core + API + web
./scripts/verify.sh full   # core, agent, eval, schema drift
```

- 500 SKUs, 10 suppliers, 45,000 sales rows, ~3,000 delivery observations, 319 zero-stock
  SKU-days for demand censoring.
- 13 screens return 200 after login.
- Analysis ends `WAITING_APPROVAL` with ≥4 tools and zero class-X calls; approval sends,
  a second approval returns 400.
- A delayed reply moves the expected date with a before/after record; a partial reply
  queues an approval; an injected instruction is an exception.
- A clean delivery document closes the order with stock moved; a price variance,
  unknown SKU and duplicate invoice each raise the typed exception.
- Level 3 can send inside the caps with a 15-minute cancellable hold; the daily cap
  blocks a second full-capital batch with a reason.
- Telegram approval uses the same atomic claim as the console.

The full script is `docs/DEMO.md`; the phase-by-phase record is `docs/BUILD-STATE.md`
and `docs/phases/`.

## Scope and non-goals

- One store, one owner role. Multi-store transfer is reported, not executed.
- Money is `Float` for demo simplicity.
- The Gmail poller and the live planner need credentials; without them the webhook,
  the simulator and the deterministic planners keep every flow working.
- Document ingestion is live through the vision path, but the console has no multipart
  upload yet; Telegram photos are filed, not extracted.
- No payment execution, supplier creation, term changes or deletes — hard-blocked at every
  autonomy level.

## What I would build next

1. Multipart document upload plus Telegram photo download into the existing vision extractor.
2. Multi-store transfers with the same match and approval discipline.
3. Per-tenant policy and RBAC.
4. A weekly backtest job that stores the ROI series and diffs it against the previous week.
