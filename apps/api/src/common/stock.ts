import type { Prisma } from '../generated/prisma/client';
import { round2 } from '@stockpilot/core';

/**
 * The only writer of stock.
 *
 * Invariant (enforced here, verified by GET /api/health/consistency):
 *
 *   Product.currentStock === Σ StockLevel.onHand   across stores
 *   Product.onOrder      === Σ StockLevel.onOrder  across stores
 *
 * Reads keep using the Product aggregate (fast path). Writes go through this function,
 * which updates the store-level row and then *recomputes* the aggregate from the sum.
 * Recomputing rather than incrementing means the invariant cannot drift.
 *
 * The demo runs a single store, so the aggregate is exact. Multi-store transfers (SRS
 * FR-32, stretch) need no schema change, only read-path changes.
 */

type Db = Prisma.TransactionClient;

export interface StockPatch {
  onHandDelta?: number;
  onOrderDelta?: number;
  setOnHand?: number;
  setOnOrder?: number;
}

const nonNegative = (value: number) => Math.max(0, round2(value));

export async function getDefaultStoreId(db: Db): Promise<string> {
  const store =
    (await db.store.findFirst({ where: { isDefault: true }, select: { id: true } })) ??
    (await db.store.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } }));

  if (!store) {
    throw new Error('No store configured. Run `pnpm db:seed` or create a default store.');
  }
  return store.id;
}

export async function writeStock(db: Db, productId: string, patch: StockPatch): Promise<void> {
  const storeId = await getDefaultStoreId(db);
  const current = await db.stockLevel.findUnique({
    where: { productId_storeId: { productId, storeId } },
  });

  const onHand = nonNegative(patch.setOnHand ?? (current?.onHand ?? 0) + (patch.onHandDelta ?? 0));
  const onOrder = nonNegative(
    patch.setOnOrder ?? (current?.onOrder ?? 0) + (patch.onOrderDelta ?? 0),
  );

  await db.stockLevel.upsert({
    where: { productId_storeId: { productId, storeId } },
    create: { productId, storeId, onHand, onOrder },
    update: { onHand, onOrder },
  });

  await syncProductAggregate(db, productId);
}

/** Recompute Product.currentStock/onOrder from its StockLevel rows. */
export async function syncProductAggregate(db: Db, productId: string): Promise<void> {
  const sums = await db.stockLevel.aggregate({
    where: { productId },
    _sum: { onHand: true, onOrder: true },
  });

  await db.product.update({
    where: { id: productId },
    data: {
      currentStock: round2(sums._sum.onHand ?? 0),
      onOrder: round2(sums._sum.onOrder ?? 0),
    },
  });
}

export interface StockMismatch {
  sku: string;
  currentStock: number;
  stockOnHand: number;
  onOrder: number;
  stockOnOrder: number;
}

/**
 * Compare every Product aggregate against the sum of its StockLevel rows.
 * Used by the seed (fail fast) and by GET /api/health/consistency (permanent guard).
 */
export async function checkStockConsistency(
  db: Db,
  limit = 50,
): Promise<{ checked: number; mismatches: StockMismatch[] }> {
  const [products, levels] = await Promise.all([
    db.product.findMany({
      select: { id: true, sku: true, currentStock: true, onOrder: true },
    }),
    db.stockLevel.groupBy({ by: ['productId'], _sum: { onHand: true, onOrder: true } }),
  ]);

  const sums = new Map(levels.map((row) => [row.productId, row._sum]));
  const mismatches: StockMismatch[] = [];

  for (const product of products) {
    const sum = sums.get(product.id);
    const stockOnHand = round2(sum?.onHand ?? 0);
    const stockOnOrder = round2(sum?.onOrder ?? 0);

    if (
      Math.abs(stockOnHand - product.currentStock) > 0.01 ||
      Math.abs(stockOnOrder - product.onOrder) > 0.01
    ) {
      if (mismatches.length < limit) {
        mismatches.push({
          sku: product.sku,
          currentStock: product.currentStock,
          stockOnHand,
          onOrder: product.onOrder,
          stockOnOrder,
        });
      }
    }
  }

  return { checked: products.length, mismatches };
}
