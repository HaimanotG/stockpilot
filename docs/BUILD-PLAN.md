# StockPilot v1.2 — Build Plan

How to get from the v1.0 repository to the v1.2 SRS with the fewest tokens, the fewest wasted
sessions, and a product that is demonstrable at every step.

- **Requirements:** `docs/SRS.md` (v1.2)
- **What changes and where:** `docs/SRS-v1.2-GAP-ANALYSIS.md`
- **Live status:** `docs/BUILD-STATE.md` ← read this first, update it last
- **Gate:** `./scripts/verify.sh fast | full`

---

## 1. The strategy in one sentence

**Freeze the contracts in code once, walk a vertical slice through every layer, then fan out
independent slices in parallel — and let a script, not a reviewer, decide when a phase is done.**

Three ideas carry the whole plan:

1. **Contract-first.** The expensive thing to re-derive is not code, it is *meaning*: the demand
   blend, the safety-stock formula, the tool schemas, the event shape. Write those once as types,
   Zod schemas and golden fixtures. Every later session imports them and reads a 5-line summary
   instead of the 36-page SRS.
2. **Walking skeleton.** After each phase, `pnpm dev` must start and one end-to-end path must work.
   No phase is allowed to leave the app half-wired "until integration". Integration debt is the
   main way AI-assisted builds fail late and expensively.
3. **Verify, don't review.** A model reviewing its own diff produces confident prose and burns
   tokens. `./scripts/verify.sh` produces a boolean. Iterate against the boolean.

---

## 2. The four artifacts (create these before Session 1)

| Artifact | Purpose | Size |
| --- | --- | --- |
| `docs/BUILD-STATE.md` | Handoff between sessions: what is green, what is stubbed, what to read next | ~40 lines, rewritten each session |
| `scripts/verify.sh` | The only definition of "done" | exists |
| `packages/core/test/fixtures/*.json` | Golden inputs/outputs so engine tests need no DB, no seed, no network | 3–6 files |
| `docs/phases/P<N>-<name>.md` | One brief per session: scope, frozen files, invariants, gate | ~40 lines each |

The brief is the token-saving device. A session that starts from a 40-line brief plus the SRS
section number costs a fraction of one that starts from "read the repo and the SRS and implement
inbound triage".

---

## 3. Session plan

Nine build sessions. Sessions marked **∥** can run in parallel once their dependencies are green.

| # | Session | Writes | Depends on | Gate |
| --- | --- | --- | --- | --- |
| 0 | **Foundation** — schema, dual-write helper, seed, fixtures | `schema.prisma`, `seed.ts`, `packages/core/test/fixtures/`, `BUILD-STATE` | — | `setup` + `verify.sh fast` |
| 1 | **Engine v2** — pure maths only, no I/O | `packages/core/src/*`, `test/engine.test.ts` | 0 | `verify.sh fast` (property tests green) |
| 2 | **Agent runtime** — registry, loop, verifier, policy, fake planner | `packages/agent/*` | 1 | `verify.sh full` (runtime suite green) |
| 3 | **Tools + trace + wiring** — 27 handlers, SSE, approval retry, scheduler | `apps/api/src/{tools,agent,approvals,scheduler}` | 2 | `verify.sh full` + AC-4, AC-6 |
| 4 | **Demo surface** — ROI card, live trace, approvals, budget view | `apps/web/src/app/(app)/*` | 3 | `verify.sh full` + AC-3, AC-5 |
| 5a | **Inbound triage** ∥ | `apps/api/src/inbox`, `ai/` classification | 3 | AC-8, AC-10, AC-11 |
| 5b | **Receiving + match** ∥ | `apps/api/src/{receiving,exceptions}`, `matching.ts` | 1, 3 | AC-12 |
| 6 | **Telegram + autonomy** ∥ | `apps/api/src/{telegram,autonomy}` | 3 | AC-9, AC-15, AC-19 |
| 7 | **Copilot + eval suite** | `apps/api/src/copilot`, `packages/eval` | 2, 3 | AC-17, AC-20 |

**Cut line (from the SRS itself):** sessions 0–4 plus 6 is the complete demonstrable product.
Sessions 5a, 5b and 7 are the depth layers; ship them only after the demo path is recorded.

### 3.1 Why this order

- Session 0 before anything: the schema touches every read path, and the seed is what makes the
  backtest and the demo reproducible. Doing it late means every earlier test is rewritten.
- Session 1 before the runtime: the runtime's tools are thin wrappers over engine functions. If the
  engine contracts wobble, every tool and every eval case wobbles with them.
- Session 2 before the API: the runtime is a pure package with a fake planner, so it can be tested
  in milliseconds with no Postgres, no Gemini and no HTTP. This is the single cheapest phase.
- Session 4 (web) comes before the inbound work because it is what you record. Everything after it
  is additive to a product that already demos.

### 3.2 Session brief template

Copy into `docs/phases/P<N>-<name>.md`:

```markdown
# Phase <N> — <name>

## Goal
<one sentence>

## Read (only these)
- docs/SRS.md §<sections>
- docs/phases/P<N>.md (this file)
- docs/BUILD-STATE.md
- <3–6 files, by path>

## Frozen — do not change
- apps/api/prisma/schema.prisma (unless this phase is 0)
- packages/core/src/types.ts (unless this phase is 1)
- packages/agent/src/registry.ts (unless this phase is 2)

## Build
<3–6 bullets, each one file or one function group>

## Invariants (must hold, tested)
- <formula or contract, copied from SRS §10 — not paraphrased>
- <e.g. “total cost ≤ budget for every budget”>

## Do not
- call live Gemini (use the fake planner)
- add a dependency without stating why
- touch files outside “Writes”

## Done when
./scripts/verify.sh full
<plus the one acceptance criterion id>
```

---

## 4. Twelve rules that save the most tokens

| # | Rule | Why it saves |
| --- | --- | --- |
| 1 | **One phase per session, fresh context** | Stale context is re-read every turn. A 90k-token history costs more per message than the work itself |
| 2 | **Never paste the SRS into a prompt; cite §10.x** | The doc is 25k chars. A section reference is 12 chars |
| 3 | **`verify.sh` is the feedback loop** | "Tests fail with X" costs one tool call. "Please review your changes" costs a long round trip and produces opinions |
| 4 | **Golden fixtures, not the database** | Engine tests in <1 s with no Postgres, no seed, no network. Fast loops = fewer retries |
| 5 | **Fake planner for all development; one live Gemini smoke per phase** | Live calls are slow, rate-limited and non-deterministic — three ways to waste a session |
| 6 | **Freeze contracts in code, not in prose** | `types.ts` + Zod is one source of truth. Prose contracts drift and must be re-read |
| 7 | **Diff-scope every instruction to ≤5 files** | Broad prompts make the model explore, which is the most expensive behaviour there is |
| 8 | **`BUILD-STATE.md` is the handoff** | 40 lines replace an hour of re-exploration at the start of every session |
| 9 | **grep before read; never `cat` a 500-line file** | `agent.service.ts` is 813 lines. A grep for the symbol costs ~40 tokens |
| 10 | **Generate repetition in one pass** | 27 tool files from one table, not 27 prompts. Same for the 17 web pages |
| 11 | **Parallelise only independent slices** | Two agents editing `types.ts` produce a merge conflict and a re-read of both diffs |
| 12 | **Cut at the seams, not the middle** | Dual-write stock, keep cron, long-poll Telegram, single store — each removes days without touching the demo |

### 4.1 The biggest hidden cost: re-reading the repo

A session that begins "look at the codebase and implement X" will read 8–15 files before writing a
line. The brief in §3.2 exists to prevent exactly that. If a phase needs more than six files read,
the phase is too big — split it.

### 4.2 The second hidden cost: live model calls during development

Every `pnpm dev` smoke test that hits Gemini costs quota, latency and non-determinism. Build the
`FakePlanner` in session 2 and use it for everything until the phase gate. One live run per phase,
recorded, is enough to prove the real path.

---

## 5. What to parallelise (and what never to)

**Safe in parallel** (different files, shared read-only contracts):

- Web pages: `/inbox`, `/receiving`, `/exceptions`, `/backtest`, `/suppliers/[id]` — one agent per
  page, all reading the existing API client.
- Adapters: Gmail reader, Telegram client, Open-Meteo, holiday table — each behind its own
  interface, each with its own fake.
- Eval cases: 30 scenarios are independent files against the fake planner.
- Seed persona content: simulator replies, festival table, category catalogue.

**Never in parallel:**

- `schema.prisma` — one owner, one migration.
- `packages/core/src/types.ts` — changing it invalidates every other workstream.
- `packages/agent/src/registry.ts` — the tool list is the contract between planner and API.
- `doctor`/`analysis.service.ts` snapshot mapping — every read path depends on it.

Rule of thumb: parallelise **leaves**, serialise **trunks**.

---

## 6. Quality rules that cost nothing

These are free because they are enforced by the gate, not by attention:

1. **The pure package stays pure.** `packages/core` has no imports outside itself. If a new module
   wants Prisma, it belongs in `apps/api`. This keeps every number testable without infrastructure.
2. **Every FR gets one acceptance check.** Map it in the eval suite or an API test, not in prose.
   `docs/SRS-v1.2-GAP-ANALYSIS.md` §9 already has the mapping.
3. **No number crosses from model to screen.** Tools return typed values; prose is verified by the
   grounding checker. This is the product's whole claim — test it.
4. **Determinism is a test, not an aspiration.** Same fixture + same date → identical output,
   asserted. If it fails, the bug is a `Math.random`, `Date.now()` or locale-dependent sort.
5. **The trace is the audit trail.** If a step isn't an `AgentEvent`, it didn't happen as far as the
   reviewer is concerned.
6. **Never delete an operational record.** Cancel, supersede, mark `CLOSED`. FR-50.

---

## 7. Anti-patterns to avoid

| Anti-pattern | Why it hurts here |
| --- | --- |
| "Implement the SRS" as a single prompt | Guarantees exploration, partial files and a context overflow. Split by §3 |
| Rewriting `agent.service.ts` before the runtime is tested | You lose the working v1.0 demo before the replacement exists |
| Building the UI for features whose API is not green | Two sessions of rework; the page contract changes under you |
| Calling live Gemini to debug a schema error | The error is in Zod, not the model |
| Adding `pg-boss`, a state library, or a chart library | Each adds a dependency, a build step and a debug surface for zero acceptance value |
| Chasing all 50 FRs before recording | The video only needs §14.1's ten segments. Record at the cut line, then improve |
| Letting the model "improve" the formulas | §10 is normative. If a formula looks wrong, the SRS is the bug report |

---

## 8. Per-session cost profile

Relative size of each session's context, so you can plan where to spend attention. "Read" is what
the session must load; "write" is roughly what it produces.

| Session | Read | Write | Notes |
| --- | --- | --- | --- |
| 0 Foundation | schema, seed, §4/§10/§11 | ~1,000 lines | Highest leverage; do it carefully, once |
| 1 Engine | `engine.ts`, `types.ts`, §10 | ~1,100 lines | Cheapest per unit of value; pure functions, fast tests |
| 2 Runtime | §5, registry types | ~900 lines | Self-contained; no Prisma, no HTTP |
| 3 Tools + wiring | runtime API, `agent.service.ts`, `ai.service.ts` | ~1,800 lines | Largest session; split into 3a (tools) and 3b (wiring) if needed |
| 4 Web | API payloads, `components/*` | ~1,500 lines | Parallelisable per page |
| 5a Inbound | `ai/`, Gmail adapter, §6B | ~600 lines | Keep classification prompts in `prompts.ts` only |
| 5b Receiving | `matching.ts` contract, §6D | ~800 lines | Depends on engine `matchThreeWay`, not on 5a |
| 6 Telegram + autonomy | §5.4, approvals | ~700 lines | Long-poll first; webhook is a thin add-on |
| 7 Copilot + eval | tool registry, §13.2 | ~900 lines | Fake planner makes 60 cases run in seconds |

If session 3 is attempted in one pass, expect to split it. That is not a failure; it is the
cheapest place to split.

---

## 9. Definition of a good stopping point

At the end of any session, all of these must be true:

- `./scripts/verify.sh fast` exits 0.
- `pnpm dev` starts, and the path built in this session works in the browser.
- `docs/BUILD-STATE.md` is updated with: what is green, what is stubbed, the exact next session's
  first action.
- No file outside the session's declared "Writes" was modified (check `git status` — initialise the
  repo if it is not one, so this is checkable).
- The session's SRS acceptance criterion was exercised, not assumed.

---

## 10. First action

Initialise version control (the workspace is not currently a git repository), commit the v1.0
baseline plus the three new docs, then start Session 0 with the brief in §3.2.

Suggested first commit message:

```
docs: adopt SRS v1.2; add gap analysis, build plan and verification gate

- docs/SRS.md → v1.2 (approved for implementation); v1.0 retained
- docs/SRS-v1.2-GAP-ANALYSIS.md: file-level delta and phased plan
- docs/BUILD-PLAN.md, docs/BUILD-STATE.md: session strategy and handoff
- scripts/verify.sh: deterministic gate (core tests, api build, web typecheck)
```
