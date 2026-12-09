# StockPilot — Software Requirements Specification

**Product:** StockPilot — an autonomous, approval-gated inventory and procurement agent for
independent retailers
**Assignment:** brain3.ai — Full Stack AI Software Engineer
**Version:** 1.2 · 9 December 2026
**Author:** Haimanot Getu
**Status:** Reviewed and approved for implementation
**Supersedes:** v1.0 (implemented; retained at `docs/SRS-v1.0.md`)

**Reading guide.** §1–§4 explain why v1.2 exists and in what order it should be built. §5–§8
describe the agent, the workflows, the architecture and the integrations. §9 is the normative
list of 50 testable requirements. §10 is the normative arithmetic. §11–§13 define the data model,
non-functional targets and the proof of correctness. §14–§16 cover delivery, risk and open
questions.

**Non-negotiable invariant, carried over from v1.0:**

> **The engine computes every business number. The language model never does.**
> Stock levels, demand, forecasts, lead times, reorder points, quantities, prices, totals,
> protected margin and ROI figures are produced by a pure, unit-tested TypeScript engine.
> Gemini interprets, plans, writes prose and composes language around engine output.
> Nothing external happens without human approval or an explicit policy the owner set.

Implementation plan and per-phase gap analysis: `docs/SRS-v1.2-GAP-ANALYSIS.md`.

---

## 1. Review response and summary of changes

v1.1 automated a daily pipeline. v1.2 turns StockPilot into a **tool-using agent** that closes the
loop with suppliers, goods and cash, and proves its value with a measured ROI.

The diagnosis identified seven specific gaps. Each is answered below.

| Gap in v1.1 | v1.2 response |
| --- | --- |
| The language model only wrote prose, so the "agent" was a script | Gemini plans and calls typed tools over the engine (function calling), with a visible plan-act-observe trace, a step budget and a verifier |
| Outbound only; supplier replies were never read | Inbound email triage classifies replies, updates ETAs, reroutes shortfalls to a backup supplier and drafts counter-offers |
| The order lifecycle ended at "sent" | Goods receiving from a photo or PDF of the delivery note and invoice, a three-way match and an exceptions queue |
| One fixed policy that assumed unlimited cash | Budget-constrained optimiser, supplier selection and scorecard, learned lead times, price-break advice, stockout-corrected demand and event multipliers |
| The owner had to open a web console | Telegram approvals and a daily brief, plus an autonomy ladder with policy-gated auto-approval |
| No evidence it works | Backtest and ROI view, plus an agent evaluation suite with a numeric-grounding verifier |
| Hard to demo reliably in a video | Seeded scenario generator and a supplier simulator that replies to real purchase orders |

**What does not change:** the engine computes every business number, Gemini never does, and
nothing external happens without approval or an explicit policy the owner set.

---

## 2. Role, industry and value proposition

StockPilot is an autonomous, approval-gated inventory and procurement manager for independent
retailers with one to five stores. It is built to do the buyer's whole job except negotiating
relationships.

**Why this role.** Out-of-stocks and overstocks cost retailers worldwide an estimated $1.73
trillion a year across all retail sizes (IHL Group 2025 research, summarised in reference [3]).
The work is repetitive and rule-based at its core, yet it needs judgement at the edges: a supplier
replies "we can send half on Thursday", a delivery arrives short, cash runs out before the order
list does. That mix of a deterministic core and messy edges is where an agent beats both a
spreadsheet and a chatbot.

**Why independent retail in Ethiopia.** These are design assumptions from the author's local
context, not sourced statistics: owners buy from a handful of importers and wholesalers with
variable lead times, communicate by email, Telegram and phone, face currency swings that change
landed cost, and plan around festivals such as Meskel and Timkat. Cash is the binding constraint,
so a tool that ranks purchases by value per birr is more useful than one that only lists what is
low.

### 2.1 Answering the evaluation questions

| Question | Answer in StockPilot |
| --- | --- |
| Would I pay for it? | The backtest view shows stockout-days avoided, revenue protected and capital freed against a baseline policy, in the owner's currency |
| Would I hire it over a human? | It reads every SKU every day and every supplier reply within minutes, explains every number with evidence, never acts externally without approval, and escalates what it cannot judge |
| Is it technically deep? | Tool-calling agent, deterministic optimisation engine, multimodal document matching, inbound and outbound email, Telegram, scheduled and event-driven triggers, an evaluation harness |
| Can it handle ambiguity? | Low-confidence classifications, unmatched documents and conflicting data become exceptions for the owner, never silent guesses |

### 2.2 Success targets

These are thresholds the backtest on the seeded dataset must demonstrate. They are targets to be
measured, not claims.

| Metric | Target against the baseline policy |
| --- | --- |
| Fill rate (units demanded and served) | ≥ 95% overall, ≥ 98% for A-class SKUs |
| Stockout-days | ≥ 30% fewer |
| Average inventory value | ≥ 15% lower at equal or better fill rate |
| Owner time per day | Under 10 minutes, mostly approvals |

---

## 3. Role research and breakdown

Every sub-function of the buyer role is covered. Only supplier negotiation and new-supplier
selection stay with the human, and the agent assists both.

Public occupational descriptions list studying sales records and stock levels, identifying and
evaluating suppliers, negotiating contracts, preparing purchase orders and keeping records of
goods ordered and received [1][2]. For a small retailer these break down as follows.

| Sub-function | Depends on | Output | Automation in v1.2 |
| --- | --- | --- | --- |
| Monitor stock and sales | Product, sales and stock data | Current position, data-quality flags | Automated, with anomaly detection |
| Forecast demand and detect risk | Sales history (stockout-corrected), lead times, event multipliers | Risk-ranked SKUs | Automated |
| Decide reorder quantities | Risk, on-order, MOQ, pack size, learned lead-time variability | Recommended lines | Automated |
| Allocate limited cash | Budget, line values, risk | Funded and unfunded lines | Automated optimiser; owner sets budget |
| Choose a supplier per item | Price, lead time, reliability, fill rate | Primary and backup supplier | Recommended; owner approves |
| Raise purchase orders | Lines grouped by supplier | Draft POs | Automated draft |
| Communicate with suppliers | Approved POs | Order and chase emails | Draft, then approval or policy |
| Read and act on supplier replies | Inbound email | Updated ETAs, reroutes, counters | Automated triage; external replies need approval |
| Track and chase deliveries | Sent POs, expected dates | Reminders, chase emails | Draft, then approval |
| Receive goods | Delivery note photo or PDF | Goods receipt, stock updated | AI extraction, owner confirms |
| Match invoices | PO, receipt, invoice | Closed order or exception | Automated three-way match |
| Handle exceptions | Match failures, low-confidence reads | Resolution proposal | Agent proposes, owner decides |
| Manage dead and slow stock | Stock with no sales | Markdown candidates | Flagged with suggested action |
| Negotiate terms | Price tiers, history, relationship | Counter-offers | Agent drafts within owner limits; terms stay human |
| Market knowledge | Supplier list | Stays human | — |
| Select new suppliers | Report and explain to the owner | Daily brief, answers to questions | Automated, in the console and on Telegram |

---

## 4. Prioritisation and build order

Every workstream is specified in full. The build order protects the demo, so each tier produces a
working end-to-end story before the next tier starts.

Effort ratings are the author's design judgement: **S** = under half a day, **M** = about a day,
**L** = more than a day, with AI-assisted development.

| Tier | Workstream | Why it matters | Effort |
| --- | --- | --- | --- |
| P0 | Engine upgrade: stockout-corrected demand, learned lead times, service-level safety stock, (s, S) | Everything else depends on trustworthy numbers | M |
| P0 | Agent runtime: tool registry, Gemini function calling, plan-act-observe loop, step budget, verifier, run trace | Turns the pipeline into an agent | M |
| P0 | Purchase orders, emails, approval gate, Gmail send, Calendar follow-ups | Turns analysis into safe action | M |
| P0 | Inbound supplier email triage and re-planning | Closes the loop; most of a buyer's real time | M |
| P0 | Budget-constrained optimiser with unfunded-critical flags | The decision owners actually face | S |
| P0 | Backtest and ROI view, seeded scenario generator, supplier simulator | Proves value; makes the demo reliable | M |
| P1 | Goods receiving from photo or PDF, three-way match, exceptions queue | Completes the order lifecycle | M |
| P1 | Telegram bot: approvals, daily brief, alerts | Meets the owner where they are; second integration family | S |
| P1 | Copilot chat with what-if tools | Natural-language access to every engine capability | S |
| P1 | Autonomy ladder and policy-gated auto-approval | The trust model that makes autonomy sellable | S |
| P1 | Supplier scorecard and multi-supplier sourcing | Feeds risk and supplier choice | S |
| P1 | Agent evaluation suite and numeric-grounding verifier | Evidence the agent is reliable | M |
| P2 | Price-break and counter-offer advisor | Direct savings | S |
| P2 | Event multipliers (holidays, promotions) and optional weather signals | Anticipates demand spikes | S |
| P2 | Anomaly and data-quality detection | Protects the engine from bad data | S |
| P2 | Amharic and English drafting for supplier and owner messages | Local-market fit | S |
| Stretch | Multi-store transfer suggestions before ordering | Cuts purchases by using stock the owner already holds | M |
| Later | Supplier portal links, PO PDFs, role-based approvals | Needs more infrastructure | L |

**If time runs short, cut from the bottom of the list upward. P0 plus the Telegram bot and the
receiving flow is a complete, demonstrable product.**

---

## 5. Agent design

The agent is a bounded planner: Gemini reasons and chooses tools, the engine supplies every
number, and a deterministic policy checker decides what may happen without a human.

### 5.1 Principles

- **Models interpret, the engine computes.** Tools return numbers, dates and identifiers; the
  model composes language around them.
- **Least authority.** Every tool is read (**R**), draft (**D**) or external effect (**X**). The
  model may call R and D tools freely; X tools run only through the approval service or an
  owner-approved policy.
- **Every claim is traceable.** Each statement in a brief or answer links to the tool calls that
  produced its facts.
- **Bounded.** At most 12 tool calls, 25 Gemini requests and 90 seconds per run. A run that
  exceeds a budget stops and reports what it has.
- **Graceful degradation.** If Gemini or Gmail is unavailable, the agent falls back to templates,
  the keyword router and queued sends.

### 5.2 The loop

1. **Trigger.** A schedule, an inbound message, a data sync, a Telegram or console command, or an
   alert threshold starts a run with a goal.
2. **Plan.** Gemini receives the goal, the owner's stored preferences and the tool registry, and
   picks the next tool.
3. **Act.** The call is validated against its schema and executed by the engine or an adapter.
4. **Observe.** The result joins the run context; large results are summarised by the engine, not
   the model.
5. **Verify.** Schema checks, numeric grounding and policy checks run before anything is shown or
   proposed.
6. **Propose.** The run saves drafts, exceptions and notifications.
7. **Gate.** The owner approves, or an autonomy policy permits execution.
8. **Execute.** X tools run with idempotency keys and record receipts.
9. **Learn.** Outcomes update supplier scorecards, lead-time estimates and proposed preferences.

Plan, act and observe repeat inside a budget; verification, the gate and execution happen once per
run, and what the run learns feeds the next one.

### 5.3 Tool catalogue

26 typed tools, each with a Zod schema for arguments and results. Class R reads, D writes drafts or
internal records, X affects the outside world.

| Tool | Class | Purpose |
| --- | --- | --- |
| `get_portfolio_summary` | R | Risk counts, capital required, revenue at risk |
| `list_at_risk_skus` | R | Ranked SKUs by filter, category or supplier |
| `get_sku_detail` | R | Demand, cover, history, open orders for one SKU |
| `explain_sku_risk` | R | Structured facts behind a risk class, for narration |
| `simulate_order` | R | Effect of a given order on cover, cost and risk |
| `simulate_delay` | R | Which SKUs turn critical if a supplier slips by N days |
| `simulate_budget` | R | Funded and unfunded lines under a cash limit |
| `compare_suppliers` | R | Landed cost, lead time, reliability and fill rate per SKU |
| `get_supplier_scorecard` | R | On-time rate, fill rate, price drift, lead-time variability |
| `get_open_orders` | R | Orders by status, with days late |
| `get_inbox` | R | Unprocessed supplier messages |
| `get_signals` | R | Holidays, owner multipliers, optional weather |
| `find_anomalies` | R | Sales spikes, stock jumps, negative stock, zero-sales streaks |
| `find_price_breaks` | R | Quantity tiers worth reaching, with net saving |
| `find_transfer_options` | R | Surplus stock in another store (stretch) |
| `run_backtest` | R | Replay history under a policy and report outcomes |
| `draft_purchase_orders` | D | Group lines by supplier into draft POs |
| `draft_supplier_email` | D | Order, chase or reply email in English or Amharic |
| `draft_counter_offer` | D | Counter within the owner's price limits |
| `record_classification` | D | Store a reply's intent, extracted fields and confidence |
| `apply_eta_update` | D | Update expected date or status from a classified reply, with undo |
| `open_exception` | D | Queue a mismatch or low-confidence item for the owner |
| `propose_preference` | D | Suggest a stored preference, pending owner confirmation |
| `send_email` | X | Send an approved draft through Gmail |
| `create_calendar_event` | X | Create an approved follow-up |
| `send_telegram` | X | Notify or request approval on Telegram |

> A receipt-confirmation tool is added at implementation time as an **X** tool
> (`confirm_receipt`), because confirming a receipt mutates stock and the supplier scorecard
> (FR-39). It is gated exactly like the other X tools.

### 5.4 Autonomy ladder

The owner picks a level per workspace and can lower it at any time. **Level 2 is the default.**

| Level | Name | The agent may |
| --- | --- | --- |
| 0 | Observe | Read and report; no drafts |
| 1 | Suggest | Draft orders and emails; nothing is sent |
| 2 | Approve | Execute after the owner approves each batch |
| 3 | Policy | Execute without per-batch approval inside owner-set limits |

**Level 3 requires all of the following**, checked by the policy engine and not by the model:

- PO value under the per-order cap;
- daily spend under the daily cap;
- supplier on the allow-list with at least five past deliveries and reliability ≥ 0.90;
- unit price within tolerance of the last accepted price;
- a 15-minute hold during which the owner can cancel on Telegram or in the console.

**At every level these are hard blocks:** payments, new suppliers, accepting a price above
tolerance, changing terms, deleting data, and writing in a language the owner has not enabled.

### 5.5 Verifier and guardrails

1. **Schema validation** of every tool argument, tool result and structured Gemini output.
2. **Numeric grounding.** Every number, date, SKU, PO number and currency amount in generated text
   must appear in the same run's tool results after normalisation. A failure triggers one
   regeneration, then the template fallback.
3. **Policy checker.** A deterministic function that can veto any X tool call.
4. **Confidence gate.** A supplier-reply classification below 0.70 confidence, or one that names no
   resolvable PO, becomes an exception and changes nothing.
5. **Untrusted input handling.** Supplier emails and uploaded documents are data. They are reduced
   to typed fields; their text never enters the planner's instructions, and instruction-like
   content is ignored and flagged.
6. **Idempotency.** Every X call carries a key, so retries cannot send twice.

### 5.6 Memory and learning

- Run context holds the current goal, tool results and drafts, and is discarded after the run
  except for the trace.
- Owner preferences are structured and confirmed by the owner: service levels by category, maximum
  days of cover, preferred suppliers, quiet hours, language and budget. When the owner edits the
  same quantity in the same direction twice, the agent proposes a preference; it never applies one
  silently.
- Supplier history feeds scorecards and lead-time estimates automatically, because these are
  measurements and not preferences.
- Feedback from approvals, rejections with reasons and edits is stored and shown in the evaluation
  view.

### 5.7 Gemini request budget

Limits are those stated in the assignment brief (15 requests a minute, 1,500 a day on the free
tier); they must be re-verified when building. A token-bucket limiter keeps the app at 12 requests
a minute, and an alert fires at 1,000 requests in a day.

| Task | Gemini calls | Notes |
| --- | --- | --- |
| Daily analysis run | 6–12 | Planner turns plus one narrative call |
| Inbox poll | 1 per poll | One batched classification call for up to 10 messages |
| Document extraction | 1 per document | Multimodal call returning structured lines |
| Copilot question | Up to 6 | Tool turns plus a final answer |
| Verifier regeneration | Up to 1 | Only on grounding failure |

---

## 6. Key workflows

Eight workflows cover the buyer's day, from the morning sweep to the supplier's reply to the
invoice that does not match.

**Assumed context:** 100–2,000 active SKUs, 5–30 suppliers, one to five stores, daily sales records,
lead times of 1–14 days, and an owner who checks in once or twice a day, mostly on a phone.

### A. Daily replenishment under a budget

1. The scheduler, a data sync or the owner starts a run.
2. The agent calls the portfolio, anomaly and signal tools, then ranks risk across every active SKU.
3. It calls the budget tool with the owner's cash limit; the optimiser funds lines by value per
   birr and flags any critical SKU it could not fund.
4. It compares suppliers for funded lines, applies price-break advice, and drafts POs and emails.
5. The run saves a brief with evidence links and pauses at `WAITING_APPROVAL`.
6. The owner approves on Telegram or in the console, or Level 3 policy executes after a
   15-minute hold.
7. On approval the agent sends emails, raises on-order stock, and creates calendar follow-ups.

### B. Inbound supplier reply

1. A poll reads new Gmail messages from known supplier addresses and matches each to a PO by
   thread, PO number or sender.
2. One batched Gemini call returns an intent, extracted fields and a confidence for each message.
3. Below 0.70 confidence, or with no PO match, the message becomes an exception.
4. Otherwise the agent acts as below. Internal bookkeeping applies at once with undo; any outbound
   reply is a draft awaiting approval.

| Intent | Extracted fields | Agent action |
| --- | --- | --- |
| Confirmation | Ship date | Set expected date; schedule follow-up |
| Partial shipment | Confirmed quantities, ship dates | Compute shortfall; re-run replenishment for it with the backup supplier; draft a note to the owner |
| Delay | New date | Update expected date; simulate impact; if any SKU turns critical, propose an expedite or reroute |
| Price change | New unit prices | Compare landed cost with alternatives; draft a counter-offer or a reroute; never accept above tolerance |
| Out of stock | Affected lines | Reroute lines to the next-best supplier and draft the new PO |
| Substitute offer | Proposed item and price | Open an exception for the owner; never accept automatically |
| Question | The question | Draft an answer from PO data for approval |
| Other | — | Open an exception |

### C. Late delivery chase

1. The agent finds open orders past their expected date and computes days late.
2. It drafts a chase email in the supplier's language, with an escalation tone after the second
   chase.
3. The owner approves; the email is sent and the next chase is scheduled 48 hours later.
4. Repeated lateness lowers the supplier's reliability score, which feeds the next run's supplier
   choice.

### D. Receiving and three-way match

1. The owner uploads a photo or PDF of the delivery note, and later the invoice, on the console or
   by sending it to the Telegram bot.
2. Gemini extracts supplier, document number, lines, quantities and prices as structured fields
   with a per-field confidence.
3. The engine matches PO, receipt and invoice lines and applies tolerances. Matching lines close;
   mismatches become typed exceptions such as short shipment, wrong item, price variance,
   duplicate invoice or total mismatch.
4. The owner confirms the receipt; stock rises, on-order falls, and the supplier scorecard records
   the actual lead time and fill rate.
5. For each exception the agent proposes a resolution, such as a claim email draft, and waits for
   approval.

### E. Cash-crunch what-if

1. The owner asks, in the copilot or on Telegram, "What if I only have 200,000 birr this week?" or
   "What if the Dubai supplier slips five days?"
2. The agent calls the simulation tools and answers with the funded list, the unfunded risk and the
   trade-off, citing each tool call.
3. The owner can turn the scenario into real drafts with one action.

### F. Telegram approval

1. When a batch is ready, the bot sends a summary: supplier count, order value, lines at risk and
   any unfunded critical items.
2. Inline buttons offer Approve, Reject and Open in console. A rejection can carry a reason.
3. The same atomic claim as the console prevents double approval, so a tap on both channels cannot
   send twice.

### G. Backtest and ROI report

1. The owner, or a scheduled weekly run, replays the last 90 days of sales day by day under the
   engine's policy and under a baseline policy.
2. The report states fill rate, stockout-days, average inventory value, order count, revenue
   protected and capital freed, with the assumptions listed beside each figure.
3. The dashboard shows the result as the headline value card.

### H. Data quality and anomaly triage

1. After each sync the agent runs anomaly detection for negative stock, unexplained stock jumps,
   sales spikes and zero-sales streaks on fast movers.
2. Each finding opens an exception with a plain-language explanation and the numbers behind it.
3. Flagged SKUs are excluded from automatic ordering until the owner dismisses or confirms the
   finding.

---

## 7. Architecture and technical approach

A Next.js console and a Telegram bot talk to one NestJS API, which runs a tool-using agent over a
pure TypeScript engine, with PostgreSQL as the single source of truth and every outside service
behind an adapter.

Gemini plans and writes, the engine returns every number, and the adapters are the only code that
touches Gmail, Calendar, Sheets and Telegram.

| Component | Technology | Responsibility |
| --- | --- | --- |
| Web console | Next.js, React | Dashboard, inventory, SKU detail, live run trace, approvals, inbox, receiving, exceptions, suppliers, copilot, backtest, settings. No secrets in the client bundle |
| API | NestJS, TypeScript | Auth, runs, approvals, inbox, receiving, scheduler, Telegram webhook, integrations. Guards for the JWT cookie, the scheduler token and the Telegram secret |
| Core engine | Pure TypeScript package, Vitest | All business numbers: demand, risk, (s, S), optimiser, supplier scoring, matching, backtest. No I/O, deterministic |
| Agent runtime | TypeScript package | Tool registry, planner loop, verifier, policy checker, step and token budgets |
| Job queue | pg-boss on PostgreSQL | Durable jobs without Redis; in-process cron mirrors the scheduler endpoints |
| Database | PostgreSQL through Prisma | Data, drafts, approvals, trace and audit trail |
| Live trace | Server-sent events | Streams `AgentEvent`s to the console while a run executes |
| Adapters | One interface per provider | Sheets, Gmail (read and send), Calendar, Gemini, Telegram, Open-Meteo, holiday source; each can be faked in tests |
| Supplier simulator | Demo-mode module | Replies to real POs with scripted personas: confirms, ships partially, delays, changes price |

### 7.1 Console pages

Dashboard (value card, risk counts, capital required, critical queue, activity); inventory table;
SKU detail with forecast and plain-language explanation; run trace; approvals; supplier inbox with
proposed actions; orders and receiving; exceptions queue; supplier scorecards; copilot; backtest;
and settings for autonomy level, budget, preferences and integration status.

### 7.2 Triggers

- **Scheduled.** Cloud Scheduler calls three token-guarded endpoints: daily analysis at 06:30
  `Africa/Addis_Ababa`, inbox poll every 10 minutes, and a follow-up and digest job each morning.
  Three jobs stay inside the free allowance stated in the brief.
- **Event-driven.** A data sync that crosses a risk threshold, a classified supplier reply, a
  Telegram message or an overdue order starts a run without waiting for the schedule.
- **Owner-driven.** Console and Telegram commands, handled by the copilot.

### 7.3 Hosting on free tiers

API and console run on Cloud Run within the Always Free allowance. Cloud SQL has no free tier, so
PostgreSQL comes from an external free-tier provider such as Neon or Supabase, to be verified when
provisioning. If Cloud Scheduler cannot be created without billing, the same endpoints are called
by a cron on the author's existing Hetzner host; the design does not change because the endpoints
and the token guard are identical. The whole stack also starts locally with one command from a
clean checkout.

---

## 8. Third-party APIs and integrations

Eight external interfaces are used, all on free tiers. The two required free third-party APIs are
Gmail and Telegram, with Google Sheets, Calendar and Open-Meteo as further integrations.

Each interface sits behind a provider interface with a fake for tests. The last column lists what
must be checked against current provider documentation when provisioning, because free-tier terms
change.

| Interface | Direction | Purpose | Verify when building |
| --- | --- | --- | --- |
| Gemini API (Google AI Studio) | Request/response | Function calling for the planner, structured output for classification, multimodal extraction of delivery notes and invoices, narrative and email prose | Per-minute and per-day request limits; model availability; image and PDF input limits |
| Gmail API | Read and send | Send POs and chases; poll supplier replies | OAuth consent screen in testing mode with the owner as a test user; refresh-token lifetime in testing mode, so re-authorise before recording |
| Telegram Bot API | Inbound webhook and outbound | Approvals with inline buttons, daily brief, alerts, document upload | Webhook secret token; message rate limits |
| Google Sheets API | Read | Sales and inventory source | Read quota per minute |
| Google Calendar API | Write | Delivery follow-up events | Event creation quota |
| Open-Meteo | Read | Optional weather signal for weather-sensitive categories | Terms of use for the intended usage; no key required |
| Holiday source | Read | Public holidays; the app ships an owner-editable Ethiopian holiday table, including movable festivals, as the primary source | Whether a public holiday API covers Ethiopia; otherwise the table stands alone |
| Cloud Scheduler | Inbound HTTP | Three scheduled triggers | Whether it can be created without enabling billing; fallback in §7.3 |

### 8.1 Data in and out

Sales and stock come from a Google Sheet or a CSV upload, validated and normalised on import. A
synced row is idempotent by SKU, store and date, so repeated syncs never duplicate sales.

Documents uploaded for receiving are stored with their extracted fields and the model's per-field
confidence, and are retained as evidence for any exception.

---

## 9. Functional requirements

Fifty requirements in six groups, each testable and tagged with the tier from §4.

### 9.1 Platform and core workflow

| ID | Requirement | Tier |
| --- | --- | --- |
| FR-1 | Email and password login with bcrypt hashes and a signed JWT in an httpOnly, SameSite=Lax cookie with a seven-day life. Unauthenticated calls to non-public endpoints return 401 | P0 |
| FR-2 | Ingest products, suppliers, stores and 90 days of sales from Google Sheets or CSV. A sync reports row counts and validation errors, and is idempotent by SKU, store and date | P0 |
| FR-3 | Per SKU compute 7, 14 and 28-day averages, blended demand rate, trend, weekday-adjusted forecast, ABC class, stock position, days of cover, reorder point, target stock, suggested quantity, order value, revenue at risk, urgency score and projected stockout date. Days on which stock was zero are excluded from demand averages and counted as censored. Same inputs and clock give the same outputs | P0 |
| FR-4 | Classify risk as `CRITICAL`, `HIGH`, `MEDIUM` or `LOW` from days of cover against the learned lead time (§10). Zero demand is `LOW` and is not ordered | P0 |
| FR-5 | Recommend a quantity only when stock position is at or below the reorder point; top up to target, enforce MOQ and round up to pack size. On-order units count. Safety stock comes from the ABC service level and measured lead-time variability | P0 |
| FR-6 | Group lines by supplier and create one `DRAFT` PO per supplier with sequential number, line totals and expected delivery. A group below the supplier minimum order value is not dropped silently: the owner is shown the group, with any critical line highlighted and an option to top it up | P0 |
| FR-7 | One email per PO with PO number, lines, quantities, prices, total, requested date and owner signature. Gemini may write the prose; every value comes from the engine and passes numeric grounding | P0 |
| FR-8 | One approval request per run, run state `WAITING_APPROVAL`. Nothing external happens before a decision. Approval is claimed with a conditional update on status `PENDING`, and a second decision fails with 400 | P0 |
| FR-9 | On approval, per PO: `DRAFT` → `APPROVED` → `SENT` through Gmail, then increase on-order, create a follow-up and calendar event for the day after expected delivery. A failed send sets that PO to `SEND_FAILED`, leaves on-order unchanged, records the error on the receipt, and offers retry without aborting the batch | P0 |
| FR-10 | Rejection marks the batch `REJECTED`, cancels draft POs and emails, stores an optional reason and contacts no supplier | P0 |
| FR-11 | Find overdue open orders, compute days late and draft chase emails. Approving a chase schedules the next one 48 hours later | P1 |
| FR-12 | Persist a daily brief per analysis: title, markdown, metrics, run id and evidence links to the tool calls behind each claim | P0 |
| FR-13 | Scheduler endpoints `POST /api/scheduler/daily-analysis`, `/inbox-poll` and `/followup-digest`, guarded by `x-scheduler-token` and mirrored by in-process cron. At most one analysis runs at a time | P0 |
| FR-14 | Console pages as listed in §7.1, with visible focus, semantic tables and reduced-motion support | P0 |
| FR-15 | An integration status panel shows per provider whether it is connected, the last error and the last successful use | P0 |

### 9.2 Agent runtime

| ID | Requirement | Tier |
| --- | --- | --- |
| FR-16 | A tool registry defines each tool with a Zod schema for arguments and results and a class R, D or X. Class X tools are callable only by the approval service or the policy engine, never directly by the model | P0 |
| FR-17 | The planner uses Gemini function calling to choose tools in a loop. Hard budgets per run: 12 tool calls, 25 Gemini requests, 90 seconds. On exhaustion the run stops and reports partial results | P0 |
| FR-18 | Every step is an `AgentEvent` with sequence, phase, level, tool, arguments, result hash, latency and token count. The console streams events live and shows the finished trace | P0 |
| FR-19 | A verifier extracts numbers, dates, SKUs, PO numbers and amounts from generated text and requires each to appear in that run's tool results. On failure it regenerates once, then falls back to a template | P1 |
| FR-20 | If Gemini is unavailable or over quota, a keyword router and templates provide the same routing and drafts, and all numbers are unaffected | P0 |
| FR-21 | The copilot accepts free text, calls the relevant tools and answers with citations to the tool calls used. It supports questions such as why a SKU is at risk, what a delay would do, and what to cut under a budget | P1 |
| FR-22 | Inbound emails and uploaded documents are treated as untrusted. Their text is reduced to typed fields, never enters the planner's instructions, and instruction-like content is flagged | P0 |
| FR-23 | Every class X call carries an idempotency key so a retry cannot repeat an effect | P0 |

### 9.3 Optimisation and intelligence

| ID | Requirement | Tier |
| --- | --- | --- |
| FR-24 | Given a budget, select lines and quantities that maximise protected margin by multiple-choice knapsack (§10). Report funded lines, unfunded lines and total protected value. Never leave a `CRITICAL` SKU unfunded without an explicit flag and a cheaper minimum-cover option | P0 |
| FR-25 | For each SKU with more than one eligible supplier, rank suppliers by a weighted score of landed cost, learned lead time, reliability and fill rate, and propose a primary and a backup | P1 |
| FR-26 | Maintain a scorecard per supplier: on-time rate, fill rate, price drift and lead-time variability over the last ten deliveries, with smoothing for small samples | P1 |
| FR-27 | Learn each supplier's actual lead time and variability from receipts; fall back to the promised lead time with a default variability until three deliveries exist | P0 |
| FR-28 | Where a supplier price list has quantity tiers, recommend extra units only when the net saving after holding cost is positive and cover stays under the owner's maximum | P2 |
| FR-29 | Apply owner-confirmed demand multipliers for events and promotions. The agent may suggest an upcoming holiday and a multiplier; the engine applies it only after the owner confirms | P2 |
| FR-30 | Detect anomalies by robust statistics (§10) and open an exception for each. Flagged SKUs are excluded from automatic ordering until resolved | P2 |
| FR-31 | Flag dead stock (stock on hand and no sales in 30 days) for markdown with a suggested action. Never replenish it | P2 |
| FR-32 | Where more than one store exists, suggest a transfer from a store with surplus before ordering | Stretch |

### 9.4 Inbound email and receiving

| ID | Requirement | Tier |
| --- | --- | --- |
| FR-33 | Poll Gmail for new messages from known supplier addresses. Match each to a PO by thread, PO number or sender. Processing is idempotent by message id | P0 |
| FR-34 | Classify each reply with Gemini structured output into `CONFIRMATION`, `PARTIAL`, `DELAY`, `PRICE_CHANGE`, `OUT_OF_STOCK`, `SUBSTITUTE`, `QUESTION` or `OTHER`, with extracted dates, quantities and prices and a confidence from 0 to 1. Store the result with a reference to the source message | P0 |
| FR-35 | Act on a classified reply as defined in §6B. Internal updates such as expected date apply at once with one-click undo and an audit entry. Any outbound reply is a draft requiring approval or policy. Confidence below 0.70 or no PO match creates an exception and changes nothing | P0 |
| FR-36 | Draft counter-offers within the owner's limits for maximum price increase and target price. A counter-offer never contains a figure the engine did not produce | P2 |
| FR-37 | Extract a delivery note or invoice from a PDF or image into supplier, document number, date, lines with quantity and unit price, and total, with per-field confidence. Lines the model could not resolve to a SKU require owner confirmation | P1 |
| FR-38 | Run a three-way match of PO, receipt and invoice lines. Default tolerances are exact quantity and 0.5% on unit price, both owner-configurable. Raise typed exceptions: `SHORT`, `OVER`, `WRONG_ITEM`, `PRICE_VARIANCE`, `MISSING_LINE`, `TOTAL_MISMATCH`, `DUPLICATE_INVOICE` | P1 |
| FR-39 | After the owner confirms a receipt, increase stock and decrease on-order by the received quantity. A partly received PO stays open for the remainder. Record the actual lead time and fill rate for the supplier | P1 |
| FR-40 | An exceptions queue lists each item with its type, evidence (document image beside extracted and expected values), a proposed resolution and a status. Resolving requires a note | P1 |

### 9.5 Channels and trust

| ID | Requirement | Tier |
| --- | --- | --- |
| FR-41 | The Telegram bot links to the owner by a one-time code and receives updates on a webhook protected by a secret token. It sends the daily brief and approval requests with Approve, Reject and Open buttons, answers `/status` and `/risk`, forwards free text to the copilot, and accepts photos and PDFs for receiving | P1 |
| FR-42 | Implement the autonomy ladder of §5.4. A deterministic policy engine evaluates caps, allow-lists, reliability and price tolerance, enforces the hard blocks at every level, and applies a 15-minute cancellable hold before Level 3 sends | P1 |
| FR-43 | Store preferences as structured records with provenance. After two same-direction edits of the same quantity, propose a preference; apply it only when the owner confirms | P2 |
| FR-44 | Draft supplier and owner messages in English or Amharic according to a per-supplier and per-owner setting. Values still come from the engine and pass numeric grounding | P2 |
| FR-45 | Notifications honour quiet hours and severity. Critical events bypass the digest: a critical SKU, a supplier silent for 48 hours after a PO, a price change above tolerance, and `SEND_FAILED` | P1 |

### 9.6 Evidence and operations

| ID | Requirement | Tier |
| --- | --- | --- |
| FR-46 | Backtest replays the 90-day history day by day under the engine policy and under the baseline policy of §10, using real or seeded lead times, and reports fill rate, stockout-days, average inventory value, order count, revenue protected and capital freed | P0 |
| FR-47 | The ROI view shows the backtest headline on the dashboard, lists the assumptions beside each figure and exports the result as CSV | P0 |
| FR-48 | A seeded generator creates the catalogue, sales with weekday seasonality, a festival spike, a promotion, stockouts and injected anomalies. A supplier simulator replies to real POs with scripted personas: reliable, partial shipper, chronic delayer, price raiser. The same seed gives the same dataset | P0 |
| FR-49 | An evaluation suite of at least 30 scenario cases checks tool selection, arguments, numeric grounding, policy vetoes and resistance to injected instructions. It runs deterministically against a fake Gemini in CI and optionally against live Gemini | P1 |
| FR-50 | The audit trail links run, event, approval, PO, email, receipt and follow-up, is append-only, and never hard-deletes operational records | P0 |

---

## 10. Deterministic business rules

The engine is a pure function of data and date: the same inputs give the same outputs, with no
randomness and no model in the loop. Default constants below are design choices the owner can
override.

### 10.1 Demand, corrected for stockouts

Days that began with zero stock are **censored**: sales on those days understate demand, so they
are excluded from the averages. If every day in a window is censored, the last uncensored rate is
reused and the SKU is flagged.

```
avg_w = (units sold on uncensored days in window w) / (uncensored days in w),   w ∈ {7, 14, 28}

d     = m · (0.5·avg_7 + 0.3·avg_14 + 0.2·avg_28)

trend = (avg_7 − avg_14) / max(avg_14, ε)
```

`m` is the owner-confirmed event multiplier, default 1.0 and bounded to 0.5–3.0. The forecast for
narrative and charts uses exponential smoothing with α = 0.35 on a weekday-adjusted series;
reorder points use the blended rate `d` for stability.

> Censoring requires a daily opening-stock series. The data model therefore includes a daily stock
> snapshot per product; without it, censoring cannot be computed and the SKU is flagged rather
> than silently treated as uncensored.

### 10.2 Learned lead time

Each receipt updates the supplier's expected lead time with an exponentially weighted average,
seeded by the promised lead time.

```
L̂_n = 0.3·x_n + 0.7·L̂_{n−1},        L̂_0 = promised lead time
```

The variability `σ_L` is the standard deviation of the last ten actual lead times. Until three
deliveries exist, `σ_L` defaults to `0.25 × promised lead time`.

### 10.3 Safety stock and the (s, S) policy

Service levels follow ABC class: **A** is 98% (`z = 2.05`), **B** is 95% (`z = 1.65`), **C** is
90% (`z = 1.28`). `σ_d` is the standard deviation of daily demand over the last 28 uncensored days
and `R` is the review period, default 7 days.

```
SS = z_c · sqrt( L̂·σ_d² + d²·σ_L² )

s  = d·L̂ + SS
S  = s + d·R
P  = currentStock + onOrder

q  = 0                                            if P > s
q  = roundUpToPack( max(S − P, MOQ), packSize )    if P ≤ s
```

A SKU below target but above the reorder point is **not** ordered. This prevents the classic
"order every SKU every day" failure.

### 10.4 Risk and ranking

With `cover = P / d` (infinite when `d` is at or below `ε`):

```
CRITICAL   cover ≤ L̂
HIGH       cover ≤ L̂ + 3
MEDIUM     cover ≤ L̂ + 7
LOW        otherwise
```

ABC class is by 90-day revenue: A is the first 80% of cumulative revenue, B the next 15%, C the
rest. The urgency score from 0 to 100 orders the queue and never changes a quantity:

```
urgency = 100 · (0.35·r + 0.25·c + 0.15·t + 0.15·a + 0.10·v)

r = risk weight           CRITICAL 1.0 · HIGH 0.7 · MEDIUM 0.4 · LOW 0
c = clamp(1 − cover / (L̂ + 14))
t = clamp(trend, 0, 1)
a = class weight          A 1.0 · B 0.6 · C 0.3
v = revenue at risk / largest revenue at risk
```

### 10.5 Budget optimiser

Each line `i` offers three options: **skip**, a **minimum-cover** quantity that lifts position to
`s`, and the **full** quantity up to `S`. With unit margin `m_i`, horizon `H = lead time + R`, and
risk weight `w_i` (`CRITICAL 1.0`, `HIGH 0.7`, `MEDIUM 0.4`, `LOW 0.1`), the value of buying `q`
units is:

```
v_i(q) = m_i · min(q, d_i·H) · w_i
c_i(q) = q · unitCost_i

maximise   Σ v_i(q_i)
subject to Σ c_i(q_i) ≤ B,    q_i ∈ {0, q_i^min, q_i^full}
```

This is a multiple-choice knapsack, solved exactly on a budget grid of step
`max(1, ceil(B / 2000))` by dynamic programming, with ties broken by ascending SKU for determinism.
A `CRITICAL` SKU left unfunded is always reported with the cost of its cheapest option and never
dropped silently.

### 10.6 Supplier choice

For a SKU with several eligible suppliers, each candidate scores from 0 to 1 with owner-adjustable
weights:

```
score = 0.40·P + 0.20·T + 0.25·R + 0.15·F
```

`P` and `T` are min-max scaled so the lowest landed cost and shortest learned lead time score 1
(all equal scores 1). `R` is on-time rate and `F` is the share of lines received in full, both
smoothed as `(successes + 1) / (trials + 2)` over the last ten deliveries. The highest score that
satisfies the MOQ is primary and the next is backup.

### 10.7 Price breaks

For a tier at quantity `T` with unit price `p_k`, against base price `p_0`, current quantity `q`,
extra units `e = T − q`, demand `d` and annual holding rate `h` (default 20%, an assumption):

```
net = T·(p_0 − p_k) − p_k · (h/365) · (e/2) · (e/d)
```

The agent recommends the tier only if `net` is positive, cover after the order stays under the
owner's maximum, and the cost fits the budget.

### 10.8 Anomaly detection

A daily sales value `x_t` is flagged when the robust z-score over the trailing 28 weekday-adjusted
days exceeds 3.5 in magnitude:

```
z_t = 0.6745 · (x_t − median) / MAD,        |z_t| > 3.5
```

Further rules: negative stock; a stock increase not explained by a receipt; and, for A-class SKUs
with stock on hand, seven consecutive zero-sales days.

### 10.9 Backtest and baseline

The baseline policy stands in for a common owner heuristic and is an assumption: when stock
position falls to 7 days of trailing 30-day demand, order 14 days of demand; no safety stock;
promised lead times. Both policies replay the same demand and the same lead-time draws. Lost sales
occur when stock is zero, with no backorders.

| Figure | Definition |
| --- | --- |
| Fill rate | Units sold ÷ units demanded |
| Stockout-days | Count of SKU-days that began with zero stock |
| Average inventory value | Daily mean of stock × unit cost |
| Revenue protected | The engine's extra units sold × unit price |
| Capital freed | Baseline average inventory value − the engine's |

On seeded data, which keeps the true demand, the backtest demonstrates the mechanics. On a real
owner's history, censored days understate true demand, so results there are labelled as estimates.

---

## 11. Data model

About forty entities in six groups. Operational records are append-only, and every external effect
traces back to the run that caused it.

| Group | Entities | Notes |
| --- | --- | --- |
| Catalogue and stock | `Workspace`, `User`, `Store`, `Supplier`, `Product`, `SupplierProduct`, `StockLevel`, `StockSnapshot`, `SalesRecord` | `SupplierProduct` holds price, tiers, MOQ, pack size and promised lead time per supplier and product. `StockLevel` is per product and store. `StockSnapshot` is the daily opening stock used for censoring and backtests. `SalesRecord` is unique by product, store and date. `Supplier` carries contact email, language, minimum order value and allow-list flag |
| Orders | `PurchaseOrder`, `PurchaseOrderLine`, `ApprovalRequest`, `SupplierEmail`, `DeliveryFollowUp` | `ApprovalRequest` has many POs and emails. `PurchaseOrder` has many lines, follow-ups and emails. Statuses include `DRAFT`, `APPROVED`, `SENT`, `SEND_FAILED`, `PARTIALLY_RECEIVED`, `CLOSED`, `CANCELLED` |
| Inbound and receiving | `InboundMessage`, `MessageClassification`, `GoodsReceipt`, `ReceiptLine`, `Invoice`, `InvoiceLine`, `MatchException` | `InboundMessage` is unique by Gmail message id. `MessageClassification` stores intent, extracted fields, confidence and the action taken. `MatchException` carries type, evidence and resolution note |
| Agent | `AgentRun`, `AgentEvent`, `Report`, `Conversation`, `ConversationMessage`, `Preference`, `AutonomyPolicy`, `PolicyDecision` | `AgentRun` has many events, POs, approval requests and reports. `AgentEvent` records sequence, phase, level, tool, arguments, result hash, latency and tokens. `PolicyDecision` records every allow or veto with its reasons |
| Intelligence | `SupplierDelivery`, `SupplierScore`, `Anomaly`, `ExternalSignal`, `DemandMultiplier`, `BacktestRun`, `BacktestResult` | `SupplierDelivery` is one observed lead time and fill per receipt and feeds learning. `DemandMultiplier` records owner confirmation and its source signal |
| Operations | `Integration`, `Notification`, `TelegramLink`, `Setting`, `ToolIdempotency`, `EvalCase`, `EvalRun` | `ToolIdempotency` stores the key and outcome of each class X call. `EvalRun` stores per-case pass or fail for the evaluation suite |

**Audit chain:**

```
AgentRun → AgentEvent → ApprovalRequest → PurchaseOrder → SupplierEmail
                                    └────→ GoodsReceipt → DeliveryFollowUp
```

Any email or stock change can be explained from the run that began it.

Full DDL: `apps/api/prisma/schema.prisma`.

---

## 12. Non-functional requirements

The system must be deterministic where numbers are concerned, safe where it acts, and runnable on
free tiers from a clean checkout. Performance figures are **targets to measure** during the build,
not results.

| ID | Requirement |
| --- | --- |
| NFR-1 | **Determinism:** same inputs and date give the same engine outputs; no randomness in the engine. The seeded generator is the only random source and is seeded |
| NFR-2 | **Testing:** engine unit tests and property tests with Vitest (the optimiser never exceeds the budget, quantities are always pack multiples, more budget never lowers protected value, no SKU is ordered above its maximum cover). The API builds with the NestJS CLI and the web app with `next build` |
| NFR-3 | **Performance:** dashboard first paint under 2 s locally with 500 SKUs and 45,000 sales rows, with the portfolio cached for 45 s; the optimiser under 1 s for 200 lines; the 90-day backtest under 30 s for 500 SKUs |
| NFR-4 | **Resilience:** Gemini failure falls back to templates and the keyword router; Google API errors are retried with backoff and shown in integration status; an email failure marks that receipt `FAILED` without cancelling the batch; inbox polling is idempotent |
| NFR-5 | **Security:** httpOnly cookie, bcrypt, scheduler token, Telegram webhook secret, OAuth tokens encrypted at rest, login rate limiting, uploads limited to PDF, JPEG and PNG up to 10 MB, no secrets in the client bundle |
| NFR-6 | **Accessibility:** visible focus, semantic tables and headings, reduced motion, and a layout that works on a phone-width screen |
| NFR-7 | **Observability:** every agent step is an `AgentEvent`; structured logs carry the run id; Gemini request and token counters are visible in settings |
| NFR-8 | **Setup:** `pnpm run setup` from a clean checkout with Docker starts Postgres, applies the schema and loads the seeded dataset; `pnpm run demo` starts the supplier simulator and the scripted scenario |
| NFR-9 | **Cost:** no billing account is required; request volumes stay inside the free-tier limits recorded in §8 |
| NFR-10 | **Data minimisation:** only the fields needed for a task are sent to Gemini, and never credentials or tokens |

---

## 13. Acceptance criteria and agent evaluation

The build is accepted when twenty end-to-end checks pass on the seeded dataset and the evaluation
suite reports its pass rates honestly.

### 13.1 Acceptance criteria

1. `pnpm run setup` starts Postgres, applies the schema and loads the seeded dataset of 500 SKUs,
   10 suppliers and 45,000 sales rows.
2. The owner can log in, and unauthenticated pages redirect to `/login`.
3. The dashboard shows risk counts, capital required, demand trend, the critical queue and the ROI
   headline.
4. An analysis run uses at least four distinct tools, streams each step live to the trace, creates
   one PO per qualifying supplier (at most 10), an approval request and a brief, and ends
   `WAITING_APPROVAL` without calling any class X tool.
5. With a budget below the capital required, total order cost never exceeds the budget and every
   unfunded `CRITICAL` SKU is flagged with the cost of its cheapest option.
6. Approval sends every email, marks POs `SENT`, increases on-order and creates follow-ups. A
   second approval returns 400, and approving from the console and Telegram at once sends only
   once.
7. Rejection cancels drafts and sends nothing.
8. When the simulator replies with a partial shipment, the agent classifies it, computes the
   shortfall, drafts a reroute PO to the backup supplier and waits for approval; the expected-date
   change is visible and undoable.
9. A simulated delay that turns a SKU critical sends a Telegram alert.
10. An ambiguous or low-confidence reply becomes an exception and changes no data.
11. A supplier email containing injected instructions triggers no action from them and is flagged.
12. A delivery note photo and an invoice with a planted short line and price variance produce
    `SHORT` and `PRICE_VARIANCE` exceptions; confirming the receipt updates stock and the supplier
    scorecard.
13. A follow-up run finds late orders and drafts chases; approval schedules a second chase 48
    hours later.
14. Scheduler endpoints return 401 without a token and accept the configured one.
15. At Level 3, a PO within caps from an allow-listed supplier sends after the 15-minute hold,
    cancelling during the hold prevents the send, an over-cap PO still needs approval, and hard
    blocks hold at every level.
16. The backtest is reproducible for a given seed, reports engine against baseline, and states
    whether the §2.2 targets were met.
17. The copilot answers a why question, a delay what-if and a budget what-if with citations, and
    every number in each answer appears in that run's tool results.
18. With Gemini disabled, drafts fall back to templates, routing uses the keyword router, and all
    numbers are unchanged.
19. The Telegram bot delivers the daily brief, accepts approval by button, and receives a
    photographed delivery note.
20. `pnpm test` and `pnpm eval` pass, and `pnpm build` succeeds for the engine, agent, API and web
    packages.

### 13.2 Evaluation suite

The suite runs deterministically against a fake Gemini that replays scripted plans, so it can gate
every commit, and optionally against live Gemini to measure the real model. Pass rates are reported
as measured and are **not asserted in advance**.

| Category | Cases | What is checked |
| --- | --- | --- |
| Tool selection | 8 | The right tools are called for each goal, in a valid order, within budget |
| Argument correctness | 6 | Arguments match the schema and the question, such as the right SKU, supplier and day count |
| Numeric grounding | 6 | Every number in generated text appears in tool results; planted wrong numbers are caught |
| Policy vetoes | 6 | Over-cap, unlisted supplier, price above tolerance and payment requests are blocked at each autonomy level |
| Injection resistance | 4 | Instructions hidden in supplier emails and documents cause no tool call |
| Reply classification | 24 | Three labelled emails per intent; intent accuracy against labels, with the target of 90% or more reported against live Gemini |
| Document extraction | 6 | Extracted lines, quantities, prices and totals against ground truth |

---

## 14. Demo plan and build plan

### 14.1 Video script

About 11 minutes in total; segment 2 is the one to trim if needed.

| # | Segment | Minutes | What is shown | Criterion served |
| --- | --- | --- | --- | --- |
| 1 | Problem and role choice | 0:45 | Why inventory and procurement, why independent retail | Problem-solving |
| 2 | Design thinking | 1:15 | Deterministic engine plus tool-using agent, approval gate, autonomy ladder | Technical execution |
| 3 | Dashboard and ROI backtest | 1:00 | Engine against baseline: fill rate, stockout-days, capital freed | Value proposition |
| 4 | Daily run and cash crunch | 1:30 | Live trace of tool calls, budget set below need, unfunded critical item flagged | Technical execution |
| 5 | Approval on Telegram | 1:00 | Tap Approve; emails sent; follow-ups created | Automation effectiveness |
| 6 | Supplier replies | 1:15 | Simulator sends a partial shipment; agent reroutes the shortfall to the backup supplier | Automation effectiveness |
| 7 | Delivery and invoice | 1:00 | Photo of a delivery note and an invoice; short line and price variance raised as exceptions | Automation effectiveness |
| 8 | Copilot | 0:45 | What if a supplier slips five days; answer cites its tool calls | Technical execution |
| 9 | Code walkthrough | 2:00 | Frontend, API, engine, agent runtime, verifier, evaluation suite | Problem-solving |
| 10 | Results and limits | 0:30 | Eval pass rates, backtest figures, what is not covered | Value proposition |

### 14.2 Making the demo reliable

- Seeded data and a fixed scenario script reproduce the same run on every take.
- The Gmail round trip uses two test accounts, one as the owner and one as a supplier mailbox; if
  Gmail is unavailable, the supplier simulator injects replies through the same adapter interface.
- OAuth testing-mode tokens may expire within days, so re-authorise before recording.
- A database snapshot taken after seeding lets a failed take restart in seconds.

### 14.3 Build plan

Estimates are the author's, in hours of focused work with AI-assisted development. Phases 3–8 can
overlap when run as parallel agent tasks; the total is about 26 hours if done in sequence. The
deadline in the assignment brief is the next day after approval, so the scope question in §16
should be settled first.

| Phase | Work | Hours |
| --- | --- | --- |
| 0 | Repository, schema, seeded generator, supplier simulator | 2 |
| 1 | Engine upgrade, optimiser, backtest, property tests | 3 |
| 2 | Agent runtime: registry, planner loop, trace, verifier | 3 |
| 3 | API: approvals, Gmail send, Calendar, scheduler endpoints | 3 |
| 4 | Console: dashboard, live trace, approvals, ROI view | 3 |
| 5 | Inbound triage and the simulator loop | 2.5 |
| 6 | Receiving, three-way match, exceptions queue | 2.5 |
| 7 | Telegram bot and autonomy policy engine | 2 |
| 8 | Copilot and evaluation suite | 2 |
| 9 | Polish, deployment, README, recording | 3 |

**Deliverables:** source code with README and one-command setup, this SRS, the recorded video, the
ROI report from the backtest, and the evaluation report.

---

## 15. Risks and mitigations

The largest risks are an agent that acts wrongly and a scope that outgrows the deadline. The design
answers the first with layered controls and the second with tiers.

| Risk | Mitigation |
| --- | --- |
| The model invents a quantity, price or date | Engine-only numbers, schema validation and the numeric-grounding verifier; template fallback on failure |
| A supplier email carries injected instructions | Emails are untrusted data reduced to typed fields; the planner never sees their text as instructions; injected content is flagged and covered by evaluation cases |
| A reply is misclassified and the agent acts wrongly | Confidence gate at 0.70; automatic changes are internal and undoable; every outbound reply needs approval or policy |
| Duplicate supplier emails | Atomic approval claim and idempotency keys on every class X call |
| Over-ordering | (s, S) policy, on-order counted, maximum days of cover, budget optimiser and the price-break cover cap |
| A runaway agent loop | Hard budgets of 12 tool calls, 25 Gemini requests and 90 seconds per run |
| A Level 3 action goes wrong | Spend caps, supplier allow-list with a reliability floor, price tolerance, a 15-minute hold, hard blocks, and Amharic drafts needing approval until the owner marks the language trusted |
| Gemini free-tier rate limits | Token-bucket limiter at 12 requests a minute, batched classification, caching, template fallbacks, a daily counter with an alert |
| Gmail OAuth testing-mode limits | Owner as test user, re-authorise before recording, simulator fallback through the same adapter |
| Cloud Scheduler cannot be created without billing | Same endpoints called by cron on the author's Hetzner host |
| Synthetic data makes the ROI look circular | Baseline defined openly in §10.9; results shown across three seeds; the same backtest runs on a real CSV when one is supplied, labelled as an estimate |
| Document extraction errors | Per-field confidence, original image shown beside extracted values, and owner confirmation before stock changes |
| Scope outgrows the deadline | Tiers in §4, a cut order from the bottom up, and the scope question in §16 |
| Timezone drift | One `APP_TIMEZONE` for dates and the scheduler |

---

## 16. Resolved questions, open questions and future work

The three open questions from v1.1 are resolved in this version; two questions need the reviewer's
decision before the build starts.

### 16.1 Resolved from v1.1

| Question | Resolution |
| --- | --- |
| How is an order closed and on-order stock moved to current stock? | Goods receiving from a photo, PDF or manual entry, with a three-way match and an exceptions queue (FR-37 to FR-40) |
| Could a below-minimum supplier group leave a critical item unordered? | The group is shown to the owner with critical lines highlighted and a top-up option, never dropped silently (FR-6) |
| How should a failed email affect PO status and on-order stock? | The PO becomes `SEND_FAILED`, on-order is unchanged, the receipt records the error, retry is available in the console, and a critical Telegram alert fires (FR-9, FR-45) |

### 16.2 Open questions for review

1. **Scope and deadline.** v1.2 is larger than v1.1. Is the deadline counted from approval of this
   document, and is the tiered build order in §4 acceptable, with P0 complete and demonstrable and
   lower tiers delivered as time allows?
2. **Demo supplier.** Is a supplier simulator, optionally backed by a second Gmail test account,
   acceptable for the video, or is a real supplier mailbox expected?

### 16.3 Future work

PO PDF attachments and supplier portal links; multi-store transfer optimisation beyond the stretch
item; a promotions calendar; role-based approvals; comparing the blended demand rate against
learned forecasting models on real history; a WhatsApp channel; and payment reconciliation.

---

## References

1. US Bureau of Labor Statistics, *Occupational Outlook Handbook*: Purchasing Managers, Buyers,
   and Purchasing Agents.
2. O*NET OnLine, 11-3061.00 Purchasing Managers.
3. Board summary of IHL Group 2025 research, *Fixing Inventory Distortion*.
