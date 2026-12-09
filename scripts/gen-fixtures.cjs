const fs = require('fs');
const path = require('path');

const days = 90;
const start = new Date('2026-09-11T00:00:00.000Z');
const dateAt = (i) => {
  const d = new Date(start.getTime() + i * 86400000);
  return d.toISOString().slice(0, 10);
};
const series = (fn) => Array.from({ length: days }, (_, i) => fn(i));

const suppliers = {
  produce: {
    id: 'sup-pro',
    name: 'Green Valley Produce',
    email: 'green.valley.produce@suppliers.example',
    leadTimeDays: 2,
    minOrderValue: 250,
    reliabilityScore: 0.95,
  },
  dairy: {
    id: 'sup-dai',
    name: 'Dairy Fields Ltd.',
    email: 'dairy.fields.ltd@suppliers.example',
    leadTimeDays: 2,
    minOrderValue: 300,
    reliabilityScore: 0.94,
  },
  pantry: {
    id: 'sup-pan',
    name: 'Meridian Foods',
    email: 'meridian.foods@suppliers.example',
    leadTimeDays: 6,
    minOrderValue: 800,
    reliabilityScore: 0.91,
  },
  beverages: {
    id: 'sup-bev',
    name: 'Highland Beverage Co.',
    email: 'highland.beverage.co@suppliers.example',
    leadTimeDays: 3,
    minOrderValue: 450,
    reliabilityScore: 0.96,
  },
};

// Observed deliveries: the measurement behind learned lead times (§10.2).
const deliveries = (promised, actuals, fills) =>
  actuals.map((actualDays, i) => ({
    promisedDays: promised,
    actualDays,
    fillRate: fills[i],
  }));

const products = [
  {
    sku: 'FAST-01',
    name: 'Bananas 1kg',
    category: 'Produce',
    unit: 'kg',
    unitCost: 1.2,
    unitPrice: 2.1,
    packSize: 10,
    moq: 20,
    currentStock: 214,
    onOrder: 0,
    supplier: suppliers.produce,
    dailySales: series((i) => 20 + (i % 7 === 5 ? 6 : 0)),
    dailyOpeningStock: series(() => 214),
    deliveries: deliveries(2, [2, 3, 2, 2, 4, 2, 3, 2, 2, 3], [1, 0.9, 1, 1, 0.8, 1, 1, 1, 0.95, 1]),
  },
  {
    sku: 'FAST-02',
    name: 'Cold Brew Coffee 1L',
    category: 'Beverages',
    unit: 'bottle',
    unitCost: 2.4,
    unitPrice: 4.2,
    packSize: 12,
    moq: 24,
    // Ends the window out of stock: last 5 openings are zero.
    currentStock: 0,
    onOrder: 36,
    supplier: suppliers.beverages,
    dailySales: series((i) => {
      if (i >= days - 5) return 0;
      const base = 10 + (i / (days - 1)) * 20;
      return Math.max(0, Math.round(base + 3 * Math.sin(i / 4)));
    }),
    dailyOpeningStock: series((i) => {
      if (i >= days - 5) return 0;
      const remaining = days - 5 - i;
      return Math.round(10 + remaining * 1.9);
    }),
    deliveries: deliveries(3, [3, 3, 4, 5, 3, 4, 3, 6, 4, 3], [1, 0.85, 1, 0.7, 1, 0.9, 1, 0.75, 1, 0.95]),
  },
  {
    sku: 'SLOW-01',
    name: 'Basmati Rice 2kg',
    category: 'Pantry',
    unit: 'pack',
    unitCost: 3.1,
    unitPrice: 5.4,
    packSize: 12,
    moq: 12,
    currentStock: 96,
    onOrder: 0,
    supplier: suppliers.pantry,
    dailySales: series((i) => Math.max(0, Math.round(3 + 1.4 * Math.sin(i / 3.2)))),
    dailyOpeningStock: series(() => 96),
    deliveries: deliveries(6, [6, 8, 7, 6, 9, 6, 7, 6, 8, 7], [1, 0.9, 1, 1, 0.8, 1, 1, 1, 0.85, 1]),
  },
  {
    sku: 'SLOW-02',
    name: 'Fabric Softener 1L',
    category: 'Household',
    unit: 'unit',
    unitCost: 2.2,
    unitPrice: 3.8,
    packSize: 8,
    moq: 16,
    currentStock: 64,
    onOrder: 0,
    supplier: suppliers.produce,
    // Sparse demand: zeros on roughly every fourth day while stock is held.
    dailySales: series((i) => (i % 4 === 1 ? 0 : 2 + (i % 3))),
    dailyOpeningStock: series(() => 64),
    deliveries: deliveries(2, [2, 3, 2, 4, 2, 3, 2, 2, 3, 2], [1, 1, 0.9, 0.9, 1, 1, 1, 0.95, 1, 1]),
  },
  {
    sku: 'DEAD-01',
    name: 'Puff Pastry 500g',
    category: 'Frozen',
    unit: 'pack',
    unitCost: 1.9,
    unitPrice: 3.3,
    packSize: 6,
    moq: 12,
    currentStock: 288,
    onOrder: 0,
    supplier: suppliers.pantry,
    // Dead stock: sales stop 45 days ago, stock stays on the shelf.
    dailySales: series((i) => (i < days - 45 ? 6 : 0)),
    dailyOpeningStock: series(() => 288),
    deliveries: deliveries(6, [6, 7, 6, 8, 7, 6, 6, 9, 7, 6], [1, 1, 0.9, 1, 0.95, 1, 1, 0.8, 1, 1]),
  },
  {
    sku: 'DEAD-02',
    name: 'Tonic Water 330ml',
    category: 'Beverages',
    unit: 'bottle',
    unitCost: 0.9,
    unitPrice: 1.7,
    packSize: 12,
    moq: 24,
    currentStock: 120,
    onOrder: 0,
    supplier: suppliers.beverages,
    // Zero demand across the whole window: d must be 0 and cover infinite.
    dailySales: series(() => 0),
    dailyOpeningStock: series(() => 120),
    deliveries: deliveries(3, [3, 3, 4, 3, 4, 3, 3, 5, 3, 4], [1, 1, 0.9, 1, 1, 1, 0.9, 0.85, 1, 1]),
  },
  {
    sku: 'CENSOR-01',
    name: 'Whole Milk 1L',
    category: 'Dairy',
    unit: 'unit',
    unitCost: 1.1,
    unitPrice: 1.9,
    packSize: 6,
    moq: 12,
    currentStock: 0,
    onOrder: 24,
    supplier: suppliers.dairy,
    // Fully censored last 10 days: opening stock is zero, so sales cannot
    // measure demand. The last 7-day window must reuse the last uncensored rate.
    dailySales: series((i) => (i >= days - 10 ? 0 : 8)),
    dailyOpeningStock: series((i) => (i >= days - 10 ? 0 : 48)),
    deliveries: deliveries(2, [2, 2, 3, 2, 3, 2, 2, 4, 2, 2], [1, 1, 0.9, 1, 1, 1, 1, 0.8, 1, 0.95]),
  },
  {
    sku: 'NEW-01',
    name: 'Greek Yogurt 500g',
    category: 'Dairy',
    unit: 'unit',
    unitCost: 1.6,
    unitPrice: 2.8,
    packSize: 6,
    moq: 12,
    currentStock: 58,
    onOrder: 0,
    supplier: suppliers.dairy,
    // Launched 12 days ago: a 28-day average must ignore the pre-launch zeros.
    dailySales: series((i) => (i < days - 12 ? 0 : 5)),
    dailyOpeningStock: series((i) => (i < days - 12 ? 0 : 58)),
    deliveries: deliveries(2, [2, 3, 2, 2, 3], [1, 0.9, 1, 1, 0.95]),
  },
].map((p) => ({ ...p, asOf: dateAt(days - 1) }));

const out = {
  $comment:
    'Input corpus for the Phase 1 engine tests: 8 SKUs x 90 days of demand, opening stock, ' +
    'supplier terms and observed deliveries. Inputs only — expected outputs live in demand.json, ' +
    'optimiser.json and backtest.json and are hand-computed from SRS §10.',
  startDate: dateAt(0),
  asOf: dateAt(days - 1),
  days,
  products,
};

fs.mkdirSync(path.join(__dirname, '..', 'packages/core/test/fixtures'), { recursive: true });
fs.writeFileSync(
  path.join(__dirname, '..', 'packages/core/test/fixtures/portfolio.json'),
  JSON.stringify(out, null, 2) + '\n',
);
console.log('wrote portfolio.json', fs.statSync(path.join(__dirname, '..', 'packages/core/test/fixtures/portfolio.json')).size, 'bytes');
