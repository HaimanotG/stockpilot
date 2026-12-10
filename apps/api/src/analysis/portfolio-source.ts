import type { Prisma } from '../generated/prisma/client';
import { addDays, toDateKey, type ProductSnapshot, type StockPoint } from '@stockpilot/core';
import { getDefaultStoreId } from '../common/stock';

/**
 * Turns the database into engine snapshots (SRS §10.1).
 *
 * This is the single place that decides which history the engine sees:
 * 90 days of sales, the matching daily opening stock (so stockout-truncated
 * sales can be censored), and each supplier's observed deliveries (so the
 * lead time is learned from what actually happened, not from the promise).
 *
 * Both the API and the seed read through it, which is what keeps the seeded
 * history numerically identical to what the dashboard shows.
 */

type Db = Prisma.TransactionClient;

export const ANALYSIS_WINDOW_DAYS = 90;

const SUPPLIER_SELECT = {
  id: true,
  name: true,
  email: true,
  leadTimeDays: true,
  minOrderValue: true,
  reliabilityScore: true,
  deliveries: {
    orderBy: { receivedAt: 'asc' },
    select: { receivedAt: true, promisedDays: true, actualDays: true, fillRate: true },
  },
} as const;

export async function loadProductSnapshots(db: Db, today: string): Promise<ProductSnapshot[]> {
  const since = addDays(today, -(ANALYSIS_WINDOW_DAYS - 1));
  const sinceDate = new Date(`${since}T00:00:00.000Z`);
  const storeId = await getDefaultStoreId(db);

  const [products, stockSnapshots] = await Promise.all([
    db.product.findMany({
      where: { isActive: true },
      include: {
        supplier: { select: SUPPLIER_SELECT },
        sales: {
          where: { date: { gte: sinceDate } },
          orderBy: { date: 'asc' },
          select: { date: true, quantity: true, revenue: true },
        },
      },
    }),
    db.stockSnapshot.findMany({
      where: { storeId, date: { gte: sinceDate } },
      orderBy: { date: 'asc' },
      select: { productId: true, date: true, onHand: true },
    }),
  ]);

  // One query for every product's opening stock, grouped in memory: cheaper
  // than 500 per-product queries and small enough (≤ 45k rows).
  const stockByProduct = new Map<string, StockPoint[]>();
  for (const snapshot of stockSnapshots) {
    const points = stockByProduct.get(snapshot.productId) ?? [];
    points.push({ date: toDateKey(snapshot.date), onHand: snapshot.onHand });
    stockByProduct.set(snapshot.productId, points);
  }

  // Lead time is learned per supplier, so every SKU of a supplier shares one
  // delivery history. Sharing the array keeps the cached portfolio small.
  const deliveriesBySupplier = new Map<string, ReturnType<typeof toDeliveryHistory>>();
  return products.map((product) => {
    let deliveries = deliveriesBySupplier.get(product.supplier.id);
    if (!deliveries) {
      deliveries = toDeliveryHistory(product.supplier.deliveries);
      deliveriesBySupplier.set(product.supplier.id, deliveries);
    }
    return toSnapshot(product, stockByProduct.get(product.id), deliveries);
  });
}

type SupplierDeliveryRow = {
  receivedAt: Date;
  promisedDays: number;
  actualDays: number;
  fillRate: number;
};

function toDeliveryHistory(deliveries: SupplierDeliveryRow[]) {
  return deliveries.map((delivery) => ({
    receivedAt: toDateKey(delivery.receivedAt),
    promisedDays: delivery.promisedDays,
    actualDays: delivery.actualDays,
    fillRate: delivery.fillRate,
  }));
}

/** Load one product (active or not) with the same history the portfolio uses. */
export async function loadProductSnapshot(
  db: Db,
  productId: string,
): Promise<ProductSnapshot | null> {
  const product = await db.product.findUnique({
    where: { id: productId },
    include: {
      supplier: { select: SUPPLIER_SELECT },
      sales: { orderBy: { date: 'asc' } },
    },
  });
  if (!product) return null;

  const stockSnapshots = await db.stockSnapshot.findMany({
    where: { productId },
    orderBy: { date: 'asc' },
    select: { date: true, onHand: true },
  });

  return toSnapshot(
    product,
    stockSnapshots.map((point) => ({ date: toDateKey(point.date), onHand: point.onHand })),
  );
}

/** Product row shape shared by the portfolio and single-product queries. */
function toSnapshot(
  product: {
    id: string;
    sku: string;
    name: string;
    category: string;
    unit: string;
    currentStock: number;
    onOrder: number;
    unitCost: number;
    unitPrice: number;
    packSize: number;
    moq: number;
    supplier: {
      id: string;
      name: string;
      email: string;
      leadTimeDays: number;
      minOrderValue: number;
      reliabilityScore: number;
      deliveries: Array<{
        receivedAt: Date;
        promisedDays: number;
        actualDays: number;
        fillRate: number;
      }>;
    };
    sales: Array<{ date: Date; quantity: number; revenue: number }>;
  },
  stockHistory: StockPoint[] | undefined,
  sharedDeliveries?: Array<{
    receivedAt: string;
    promisedDays: number;
    actualDays: number;
    fillRate: number;
  }>,
): ProductSnapshot {
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    category: product.category,
    unit: product.unit,
    currentStock: product.currentStock,
    onOrder: product.onOrder,
    unitCost: product.unitCost,
    unitPrice: product.unitPrice,
    packSize: product.packSize,
    moq: product.moq,
    supplier: {
      id: product.supplier.id,
      name: product.supplier.name,
      email: product.supplier.email,
      leadTimeDays: product.supplier.leadTimeDays,
      minOrderValue: product.supplier.minOrderValue,
      reliabilityScore: product.supplier.reliabilityScore,
      deliveries: sharedDeliveries ?? toDeliveryHistory(product.supplier.deliveries),
    },
    sales: product.sales.map((sale) => ({
      date: toDateKey(sale.date),
      quantity: sale.quantity,
      revenue: sale.revenue,
    })),
    stockHistory,
  };
}
