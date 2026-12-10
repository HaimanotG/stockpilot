# Phase 7a — Delivery-note extraction

**Outcome (executed):** 🟢 A photographed, scanned or emulated delivery note becomes a stored
document with per-field confidence, then feeds the unchanged three-way match. A line the extractor
cannot resolve blocks apply until the owner maps it. `verify.sh full` is green.

## Goal

SRS FR-37, FR-40 / AC-12: the receiving flow starts at a real document, not at a hand-typed table.

## Built

1. **`ReceivingDocument`** — kind, file name, source (`TEMPLATE`/`GEMINI`), document number and date,
   supplier, total, overall confidence, `fields` and `lines` JSON, status, `applyResult`.
2. **`DocumentService.extract`** — with a Gemini key and a base64 image, the vision model reads the
   document; otherwise the simulator composes one from the purchase order. Five scenarios inject a
   single defect: `price` (+3% on one line), `unknown` (unrecognised SKU), `duplicate` (a processed
   invoice number), `total` (+25), and `clean`.
3. **Line resolution** — a raw SKU resolves only when it is on the PO. Otherwise `resolvedSku` is
   null, confidence drops to ≤ 0.4, and `needsConfirmation` lists it.
4. **`DocumentService.apply`** — refuses an unmapped line, then builds the same `ReceiveInput` and
   calls `ReceivingService.apply`. The match is unchanged; the document records `MATCHED` or
   `EXCEPTION` and the full result.
5. **Routes** — `GET/POST /api/receiving/orders/:id/documents`, `POST /api/receiving/documents/:id/apply`.
6. **`/receiving` UI** — a document panel: scenario picker, `Extract document`, confidence per field
   and line, a SKU mapper for unresolved lines, and `Apply document`.

## Evidence

- Clean document on `PO-20261209-006`: 4 lines, total 4,562.04, applied → `RECEIVED`, order closed.
- Price scenario: `PRICE_VARIANCE` on `BEV-0016` (invoice 3.12 vs PO 3.03); nothing received.
- Unknown scenario: `UNK-HOU-0001` refused with "Confirm the SKU…"; after mapping to `HOU-0001`, the
  document applied cleanly.
- Duplicate scenario: reused `INV-20261202-003` → `DUPLICATE_INVOICE`, no stock movement.
- Re-applying a processed document is rejected.

## Decisions recorded

- Extraction is an input path. It does not write stock, on-order or PO status.
- The template document is derived from the PO; a demo number always traces to a real order line.
- An unresolved SKU requires owner confirmation (FR-37); the model may not guess.
- Vision is optional. Demo mode stays offline and deterministic.

## Do not

- Let a document apply twice.
- Accept a document line whose SKU is not on the order.
- Treat a low-confidence extraction as a clean match.

## Handoff

- Phase 7b: a Gmail-shaped webhook inserts `InboundMessage` rows; the demo script runs the whole
  surface end to end and captures the numbers for the README.
