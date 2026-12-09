# Phase 0 — Foundation

## Goal

Land the one schema change every later phase depends on, prove the seeded dataset is
deterministic, and leave the app fully working end-to-end on the new schema.

This phase writes **no features**. It changes storage shape, adds the stock write path, and
produces the golden fixtures that Phase 1's tests will use.

---

## Read (only these)

- `docs/SRS.md` §10.1 (censoring), §11 (data model), §13.1 AC-1
- `docs/BUILD-PLAN.md` §4.2, §9
- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/seed.ts`
- `apps/api/src/analysis/analysis.service.ts` (only the `products.map(...)` block)
- `apps/api/src/common/` (add a file here)

Do **not** read `agent.service.ts`, the web app, or the integration providers in this session.

---

## Frozen

Nothing is frozen yet. At the end of this phase, freeze:

- `apps/api/prisma/schema.prisma` (further changes need a decision entry)
- the aggregate invariant in §3 below

---

## 1. Schema additions

Add to `apps/api/prisma/schema.prisma`. Follow the file's existing comment style; put a short
comment above each new model explaining *why* it exists, not what it is.

```prisma
model Store {
  id        String   @id @default(cuid())
  code      String   @unique
  name      String
  timezone  String   @default("Africa/Addis_Ababa")
  isDefault Boolean  @default(false)
  createdAt DateTime @default(now())

  stockLevels StockLevel[]
  stockSnapshots StockSnapshot[]
  sales       SalesRecord[]
}

model StockLevel {
  id        String   @id @default(cuid())
  productId String
  storeId   String
  onHand    Float    @default(0)
  onOrder   Float    @default(0)
  updatedAt DateTime @updatedAt

  product Product @relation(fields: [productId], references: [id], onDelete: Cascade)
  store   Store   @relation(fields: [storeId], references: [id], onDelete: Cascade)

  @@unique([productId, storeId])
  @@index([storeId])
}

/// Daily opening stock. Required by demand censoring (SRS §10.1) and the backtest (FR-46):
/// SalesRecord cannot express "stock began at zero today".
model StockSnapshot {
  id        String   @id @default(cuid())
  productId String
  storeId   String
  date      DateTime @db.Date
  onHand    Float
  onOrder   Float    @default(0)

  product Product @relation(fields: [productId], references: [id], onDelete: Cascade)
  store   Store   @relation(fields: [storeId], references: [id], onDelete: Cascade)

  @@unique([productId, storeId, date])
  @@index([date])
}

/// Commercial terms per supplier per product. Product keeps the primary supplier's terms
/// denormalised; this table holds alternates, price tiers and learned lead times.
model SupplierProduct {
  id           String  @id @default(cuid())
  productId    String
  supplierId   String
  unitCost     Float
  moq          Int     @default(1)
  packSize     Int     @default(1)
  leadTimeDays Int     @default(5)
  priceTiers   Json?
  isPrimary    Boolean @default(false)
  isActive     Boolean @default(true)
  createdAt    DateTime @default(now())

  product  Product  @relation(fields: [productId], references: [id], onDelete: Cascade)
  supplier Supplier @relation(fields: [supplierId], references: [id], onDelete: Cascade)

  @@unique([productId, supplierId])
  @@index([supplierId])
}
```

Extend existing models **additively only**:

| Model | Add |
| --- | --- |
| `Product` | relations: `stockLevels`, `stockSnapshots`, `supplierProducts` |
| `Supplier` | `language String @default("en")`, `allowListed Boolean @default(false)`, `priceTolerancePct Float @default(2)`, relation `supplierProducts`, relation `deliveries` |
| `SalesRecord` | `storeId String` + relation; change `@@unique([productId, date])` → `@@unique([productId, storeId, date])`, add `@@index([storeId])` |
| `AgentEvent` | `tool String?`, `args Json?`, `resultHash String?`, `latencyMs Int?`, `tokens Int?` |
| `PurchaseOrder` | `policyHoldUntil DateTime?`, `receivedValue Float @default(0)` |
| `SupplierDelivery` | **new**: `id`, `supplierId`, `productId String?`, `purchaseOrderId String?`, `promisedDays Int`, `actualDays Int`, `fillRate Float`, `receivedAt DateTime`, `createdAt`; indexes on `supplierId` and `receivedAt` |

**Do not** remove `Product.currentStock`, `Product.onOrder`, `Product.unitCost`,
`Product.moq`, `Product.packSize` or `Product.supplierId`. See §3.

### Money stays `Float`

v1.2 keeps `Float`, with `round2` at every boundary. Reason: three-way matching compares inside a
0.5% tolerance, not by equality, so float error is orders of magnitude below the tolerance; a
`Decimal` migration would touch every service, every Zod schema and every prompt for no
acceptance-criterion gain. Record this in `docs/BUILD-STATE.md`.

### Applying it

`SalesRecord.storeId` is required, and `db push` cannot add a required column to a populated table.
Reset the demo database — it is regenerable and this is cheaper than a data migration:

```bash
pnpm db:down && docker compose down -v && pnpm db:up && sleep 3
pnpm db:push
```

---

## 2. Stock write path — the invariant

**Invariant:**

```
Product.currentStock ≡ Σ StockLevel.onHand   for all stores
Product.onOrder      ≡ Σ StockLevel.onOrder  for all stores
```

Single store in the demo, so the aggregate is exact. Reads keep using the aggregate; writes go
through one helper that updates both.

Create `apps/api/src/common/stock.ts`:

```ts
import type { Prisma } from '@prisma/client';

export interface StockPatch {
  onHandDelta?: number;
  onOrderDelta?: number;
  setOnHand?: number;
  setOnOrder?: number;
}

/**
 * The only writer of stock. Updates the default store's StockLevel and the Product
 * aggregate in one transaction, preserving:
 *   Product.currentStock === Σ StockLevel.onHand
 *   Product.onOrder      === Σ StockLevel.onOrder
 * Reads use the aggregate; this function keeps it true.
 */
export async function writeStock(
  tx: Prisma.TransactionClient,
  productId: string,
  patch: StockPatch,
): Promise<void> { /* resolve default store, upsert StockLevel, recompute aggregate */ }
```

Rules:

- Clamp at zero (`Math.max(0, ...)`) exactly as the current call sites do.
- Resolve the store once per call (`isDefault: true`), cache nothing.
- Never `increment` on `Product` directly. Recompute the aggregate from the `StockLevel` sum so the
  invariant cannot drift.
- `round2` the aggregate to keep `Float` noise out of the UI.

**Replace exactly three call sites** (grep confirms there are no others):

| File | Line | Before | After |
| --- | --- | --- | --- |
| `apps/api/src/approvals/approvals.service.ts` | 195 | `onOrder: { increment: line.quantity }` | `writeStock(tx, line.productId, { onOrderDelta: line.quantity })` |
| `apps/api/src/purchase-orders/purchase-orders.service.ts` | 100–101 | `currentStock += qty; onOrder -= qty` | `writeStock(tx, productId, { onHandDelta: qty, onOrderDelta: -qty })` |
| `apps/api/src/purchase-orders/purchase-orders.service.ts` | 159 | `onOrder: max(0, onOrder - qty)` | `writeStock(tx, productId, { onOrderDelta: -qty })` |

Both services already run inside `prisma.$transaction`, or can be wrapped; do not introduce a new
transaction boundary.

---

## 3. Seed changes (`apps/api/prisma/seed.ts`)

Keep `mulberry32(20261208)` and the existing helpers. Determinism is part of the acceptance.

1. **Store.** Create one `Store` (`code: "ADD-01"`, `name: "Addis Main"`, `isDefault: true`).
   Set `storeId` on every `SalesRecord`.
2. **Stock levels.** After products are created, create one `StockLevel` per product from the
   seeded `currentStock` / `onOrder`, so the invariant holds from row one.
3. **Stock snapshots.** For each product, walk the 90-day window backwards from today and emit a
   `StockSnapshot` per day. Opening stock for day `t` = currentStock + units sold after `t` − units
   received after `t`. Seed receipts from `SupplierDelivery` rows so the walk is not just
   "stock + sales".
   Deliberately force **zero opening stock** on 8–12 SKU-days across 3–4 fast movers, so Phase 1's
   censoring test has real data and the backtest has stockout-days to count.
4. **Supplier products.** For every A-class candidate SKU (revenue top 20%), create a second
   `SupplierProduct` from a different supplier with a different `unitCost`, `leadTimeDays` and
   `moq`. Mark the original terms row `isPrimary: true`. Add `priceTiers` to ~10 rows:
   `[{ "minQty": 50, "unitCost": <base * 0.95> }, { "minQty": 200, "unitCost": <base * 0.9> }]`.
5. **Delivery history.** 5–10 `SupplierDelivery` rows per supplier, with `actualDays` drawn
   around `leadTimeDays ± 2` (chronic delayers skew +2 to +5), `fillRate` 0.6–1.0. This gives
   Phase 1 non-trivial learned lead times and σ.
6. **Anomalies for Phase 7** (cheap to seed now, expensive to fake later): one product with
   negative `onHand` in snapshots, one unexplained stock jump with no receipt, one A-class product
   with seven consecutive zero-sales days while holding stock.
7. **Festival spike.** Add a Meskel-window demand bump and one promotion window to the sales
   generator (deterministic, from the existing seed).

Acceptance for the seed:

- `pnpm db:seed` twice in a row produces identical row counts and identical
  `Σ(quantity)`, `Σ(currentStock)`, and `COUNT(StockSnapshot)`.
- `Product.currentStock` equals the `StockLevel` sum for every product.
- 500 products, 10 suppliers, ~45,000 sales rows (keep the existing targets).

---

## 4. Golden fixtures

Create `packages/core/test/fixtures/`. These are Phase 1's inputs; keep them small and hand-checked.

| File | Contents |
| --- | --- |
| `portfolio.json` | 8 products: 2 fast movers, 2 slow, 2 dead stock, 1 zero-demand, 1 with a fully censored window. Each with 90 days of sales, stock history, suppliers and terms |
| `demand.json` | 3 window cases: full history, sparse history, fully censored last 7 days — with expected `avg_7/14/28`, `d` and `trend` |
| `optimiser.json` | 6 lines, one budget, expected funded/unfunded split and total cost |
| `backtest.json` | 1 product, 30 days, expected fill rate and stockout-days under both policies |

`packages/core/test/fixtures/README.md`: one paragraph stating fixtures are **normative**
expectations computed by hand from SRS §10, not snapshots of current output.

> Do not generate fixtures by running the new code and pasting the output. That produces tests that
> assert the implementation, not the specification. Compute the expected numbers by hand from the
> formulas and write those.

---

## 5. Wire-up checks

- `analysis.service.ts`: leave the portfolio query alone. It is tempting to add `stockSnapshots`
  and `supplierProducts` to the `include` "for later", but the snapshot relation is 45,000 rows per
  request and nothing reads it in this phase. Phase 1 adds a targeted per-product query instead.
  Reading stock still uses `Product.currentStock/onOrder`, so Phase 0 is a no-op for every existing
  feature.
- `integrations.service.ts` (Sheets sync / CSV import) is the only other stock writer. It currently
  does `product.upsert({ ... currentStock: row.currentStock })` at line ~185, which bypasses the
  invariant. Change it to:
  1. upsert the product **without** `currentStock` (create with the default `0`);
  2. `writeStock(tx, product.id, { setOnHand: row.currentStock })` inside a transaction.
  Also add `storeId` (the default store) to every row sent to `salesRecord.createMany` at
  line ~230, and select the default store id once before the loop.
- Add `GET /api/health/consistency` (public or guarded like health): returns
  `{ ok, checked, mismatches[] }` comparing `Product` aggregates to `StockLevel` sums. This is the
  cheap permanent guard against drift.

---

## Do not

- Build any v1.2 feature (no tools, no optimiser, no Telegram, no receiving).
- Change `packages/core/src/types.ts` — Phase 1 owns it.
- Change `ProductSnapshot` mapping semantics.
- Add a dependency.
- Add a migration directory; this project uses `db push`.
- Rename or delete any existing column.
- Call Gemini.

---

## Done when

```bash
pnpm db:down && docker compose down -v && pnpm db:up && sleep 3
pnpm db:push && pnpm db:seed
./scripts/verify.sh fast
```

all pass, plus:

| Check | Expected |
| --- | --- |
| AC-1 | 500 products, 10 suppliers, ~45,000 sales rows, 1 store |
| Invariant | `Product.currentStock === Σ StockLevel.onHand` for all 500 products |
| Invariant | `Product.onOrder === Σ StockLevel.onOrder` for all products |
| `/api/health/consistency` | `ok: true`, `mismatches: []` |
| Determinism | two consecutive seeds give identical counts and sums |
| Censoring data | ≥ 8 SKU-days with `onHand = 0` in `StockSnapshot` |
| Alternates | ≥ 100 `SupplierProduct` rows, second supplier present on all A-class SKUs |
| History | ≥ 50 `SupplierDelivery` rows with `actualDays ≠ promisedDays` |
| App | `pnpm dev` starts; dashboard, inventory, POs and approvals still render |
| Verification | `./scripts/verify.sh fast` exits 0 |

---

## Handoff — write these into `docs/BUILD-STATE.md`

- Phase 0 status → 🟢
- Frozen: `schema.prisma`; aggregate invariant; `writeStock()` is the only stock writer
- Decisions: `Float` retained (with reason); demo DB reset instead of a data migration
- Next session's first action: `docs/phases/P1-engine.md` — start with `demand.ts` and
  `demand.json`, because censoring is the change that invalidates the most existing expectations
- Known stubs: `StockSnapshot` and `SupplierProduct` are populated but unused by any read path
  (by design)

---

## Risk notes

- **The seed walk is the subtle part.** Opening stock must reconcile with sales and receipts, or
  the backtest will show impossible inventory. Assert the reconciliation inside the seed:
  `Σ(opening) − Σ(sold) + Σ(received) ≈ Σ(closing)` at the end, and throw if it drifts.
- **`SalesRecord` gains a required `storeId`, so every insert needs it.** There is no
  `salesRecord.upsert`; the only writer is `integrations.service.ts:230`
  (`createMany({ skipDuplicates: true })`). `skipDuplicates` relies on the unique index, so the
  index must become `@@unique([productId, storeId, date])` **and** every row must carry the same
  default `storeId` or re-syncs will duplicate rows instead of skipping them.
- **500 products × 90 snapshots = 45,000 snapshot rows.** Use `createMany` in batches of 5,000,
  the same pattern the seed already uses for sales.
