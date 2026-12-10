# Phase 4c — Receiving, three-way match, exceptions queue

**Outcome (executed):** 🟢 The order lifecycle now closes. A receipt and its invoice are matched
against the remaining PO lines before any stock moves; a discrepancy raises a typed exception and
changes nothing. `verify.sh full` is green.

## Goal

FR-37–FR-40 / AC-12: receive goods, match PO ↔ receipt ↔ invoice, apply only a clean match, and give
the owner a queue that says what is wrong and what to do next.

## Built

1. **Schema** — `PurchaseOrderLine.receivedQuantity`, `PurchaseOrder.invoiceNumber`, and a
   `ReceivingException` table (type, evidence, expected/actual, proposed action, status, note).
2. **`ReceivingService`** — preview and apply through the core `threeWayMatch`:
   - matches against **remaining** quantity, so partial deliveries are not called short;
   - exact quantity tolerance, 0.5% unit-price tolerance, invoice-total and duplicate-invoice checks;
   - clean apply: `writeStock(onHand+, onOrder−)`, cumulative `receivedQuantity`, one
     `SupplierDelivery` record per line for learned lead time and fill rate, status `RECEIVED` or
     `PARTIALLY_RECEIVED`, `receivedValue` accumulated;
   - dirty apply: `createMany` exceptions, no stock write, no status change.
3. **Routes** — `GET /api/receiving/orders`, `GET /api/receiving/orders/:id`,
   `POST /api/receiving/orders/:id/preview`, `POST /api/receiving/orders/:id/apply`,
   `GET /api/receiving/exceptions`, `POST /api/receiving/exceptions/:id/resolve`.
4. **`/receiving` UI** — order picker, editable receipt and invoice lines, preview banner with typed
   exceptions, and the exception queue; resolving requires a note (FR-40).

## Evidence

- Dirty invoice (10 units short of FRZ-0013, price 10% above PO): preview returns `SHORT` and
  `PRICE_VARIANCE`; apply returns `applied: false`, writes 2 exception rows, and
  `GET /api/health/consistency` stays `true`.
- Clean invoice: apply returns `applied: true`, `RECEIVED`; consistency stays `true`; the order leaves
  the open list.
- `POST /exceptions/:id/resolve` stores the note and timestamp; a second resolve is rejected.
- `pnpm db:seed` restores the demo dataset.

## Decisions recorded

- The match compares remaining quantity, not the original order.
- A dirty match is a hard gate: no stock, no PO transition.
- Receipts write supplier observations directly, so lead-time learning is not a separate job.
- An invoice number is applied at most once across orders.

## Do not

- Apply a receipt before the match is clean.
- Accept a price above 0.5% or a quantity that is not exact without an exception.
- Resolve an exception without a note.

## Handoff

- Phase 5a persists inbound messages and adds the Gmail/webhook poller behind the existing tools.
- Phase 5b can add photo/PDF extraction in front of the same manual payload.
- Phase 6 exposes the level-3 hold and Telegram.
