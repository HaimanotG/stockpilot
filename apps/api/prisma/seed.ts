/* eslint-disable no-console */
import { PrismaClient } from '@prisma/client';
import { hashSync } from 'bcryptjs';
import { addDays, analyzePortfolio, type Policy, type ProductSnapshot } from '@stockpilot/core';
import { templateDailyReport } from '../src/ai/prompts';
import '../src/config/env';

const prisma = new PrismaClient();

// ---------------------------------------------------------------------------
// Deterministic RNG so every demo run tells the same story.
// ---------------------------------------------------------------------------
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20261208);
const between = (min: number, max: number) => min + rand() * (max - min);
const randInt = (min: number, max: number) => Math.floor(between(min, max + 1));
const pick = <T>(items: T[]): T => items[Math.floor(rand() * items.length)];
function normal(): number {
  const u = Math.max(rand(), 1e-9);
  const v = Math.max(rand(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function todayKey(): string {
  const timeZone = process.env.APP_TIMEZONE || 'Africa/Addis_Ababa';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

const TODAY = todayKey();
const POLICY: Policy = {
  safetyStockDays: Number(process.env.SAFETY_STOCK_DAYS ?? 3),
  reviewPeriodDays: Number(process.env.REVIEW_PERIOD_DAYS ?? 7),
  riskHorizonDays: Number(process.env.RISK_HORIZON_DAYS ?? 14),
};

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------
interface CategorySpec {
  name: string;
  code: string;
  unit: string;
  packSize: number;
  cost: [number, number];
  velocity: number;
  weekend: number;
  sizes: string[];
  bases: string[];
}

const CATEGORIES: CategorySpec[] = [
  {
    name: 'Beverages',
    code: 'BEV',
    unit: 'bottle',
    packSize: 12,
    cost: [0.9, 4.2],
    velocity: 22,
    weekend: 1.18,
    sizes: ['330ml', '500ml', '1L', '2L', '6-pack'],
    bases: ['Sparkling Water', 'Cola', 'Orange Juice', 'Cold Brew Coffee', 'Green Tea', 'Energy Drink', 'Mineral Water', 'Lemonade', 'Iced Tea', 'Tonic Water'],
  },
  {
    name: 'Dairy',
    code: 'DAI',
    unit: 'unit',
    packSize: 6,
    cost: [1.1, 5.8],
    velocity: 16,
    weekend: 1.22,
    sizes: ['250g', '500g', '1kg', '2kg', '6-pack'],
    bases: ['Whole Milk', 'Greek Yogurt', 'Butter', 'Cheddar', 'Mozzarella', 'Cream Cheese', 'Oat Milk', 'Sour Cream', 'Cottage Cheese', 'Kefir'],
  },
  {
    name: 'Bakery',
    code: 'BAK',
    unit: 'loaf',
    packSize: 6,
    cost: [0.8, 3.4],
    velocity: 13,
    weekend: 1.45,
    sizes: ['400g', '600g', '800g', '6-pack', '12-pack'],
    bases: ['Sourdough Loaf', 'Bagels', 'Croissants', 'Whole Wheat Bread', 'Pita', 'Baguette', 'Muffins', 'Cinnamon Rolls', 'Tortillas', 'Brioche'],
  },
  {
    name: 'Pantry',
    code: 'PAN',
    unit: 'pack',
    packSize: 12,
    cost: [1.2, 7.5],
    velocity: 9,
    weekend: 1.06,
    sizes: ['400g', '500g', '1kg', '2kg', '6-pack'],
    bases: ['Olive Oil', 'Basmati Rice', 'Penne Pasta', 'Tomato Passata', 'Chickpeas', 'Red Lentils', 'Honey', 'Peanut Butter', 'Soy Sauce', 'Coffee Beans'],
  },
  {
    name: 'Frozen',
    code: 'FRZ',
    unit: 'pack',
    packSize: 6,
    cost: [1.5, 6.9],
    velocity: 11,
    weekend: 1.12,
    sizes: ['300g', '500g', '750g', '1kg', '6-pack'],
    bases: ['Frozen Peas', 'Vanilla Ice Cream', 'Frozen Berries', 'Pizza Margherita', 'Fish Fingers', 'Frozen Spinach', 'Dumplings', 'Sweet Potato Fries', 'Mango Chunks', 'Puff Pastry'],
  },
  {
    name: 'Snacks',
    code: 'SNK',
    unit: 'pack',
    packSize: 12,
    cost: [0.7, 3.9],
    velocity: 19,
    weekend: 1.28,
    sizes: ['40g', '90g', '150g', '200g', '6-pack'],
    bases: ['Sea Salt Chips', 'Dark Chocolate', 'Granola Bars', 'Mixed Nuts', 'Pretzels', 'Popcorn', 'Rice Cakes', 'Trail Mix', 'Crackers', 'Gummy Bears'],
  },
  {
    name: 'Household',
    code: 'HOU',
    unit: 'unit',
    packSize: 8,
    cost: [1.4, 8.5],
    velocity: 7,
    weekend: 0.96,
    sizes: ['500ml', '750ml', '1L', '2L', '4-pack'],
    bases: ['Dish Soap', 'Laundry Detergent', 'Paper Towels', 'Toilet Paper', 'Glass Cleaner', 'Sponges', 'Trash Bags', 'Fabric Softener', 'Bleach', 'Floor Cleaner'],
  },
  {
    name: 'Personal Care',
    code: 'PER',
    unit: 'unit',
    packSize: 6,
    cost: [1.3, 9.2],
    velocity: 6,
    weekend: 0.94,
    sizes: ['100ml', '250ml', '400ml', '500ml', '2-pack'],
    bases: ['Shampoo', 'Toothpaste', 'Body Wash', 'Deodorant', 'Hand Soap', 'Face Wash', 'Razors', 'Moisturiser', 'Conditioner', 'Cotton Pads'],
  },
  {
    name: 'Produce',
    code: 'PRO',
    unit: 'kg',
    packSize: 10,
    cost: [0.5, 3.6],
    velocity: 24,
    weekend: 1.32,
    sizes: ['500g', '1kg', '2kg', '5kg', '10kg'],
    bases: ['Bananas', 'Avocado', 'Roma Tomatoes', 'Baby Spinach', 'Carrots', 'Onions', 'Potatoes', 'Bell Peppers', 'Lemons', 'Apples'],
  },
  {
    name: 'Meat & Seafood',
    code: 'MEA',
    unit: 'kg',
    packSize: 5,
    cost: [3.2, 14.5],
    velocity: 8,
    weekend: 1.2,
    sizes: ['250g', '500g', '1kg', '2kg', '5kg'],
    bases: ['Chicken Breast', 'Ground Beef', 'Salmon Fillet', 'Pork Chops', 'Shrimp', 'Turkey Mince', 'Lamb Shoulder', 'Cod Fillet', 'Beef Steak', 'Sausages'],
  },
];

const SUPPLIERS = [
  { code: 'SUP-BEV', name: 'Highland Beverage Co.', leadTimeDays: 3, minOrderValue: 450, reliabilityScore: 0.96 },
  { code: 'SUP-DAI', name: 'Dairy Fields Ltd.', leadTimeDays: 2, minOrderValue: 300, reliabilityScore: 0.94 },
  { code: 'SUP-BAK', name: 'Golden Crust Bakery', leadTimeDays: 1, minOrderValue: 150, reliabilityScore: 0.97 },
  { code: 'SUP-PAN', name: 'Meridian Foods', leadTimeDays: 6, minOrderValue: 800, reliabilityScore: 0.91 },
  { code: 'SUP-FRZ', name: 'Polar Frozen Goods', leadTimeDays: 5, minOrderValue: 600, reliabilityScore: 0.88 },
  { code: 'SUP-SNK', name: 'Crunch Snacks Distribution', leadTimeDays: 4, minOrderValue: 400, reliabilityScore: 0.93 },
  { code: 'SUP-HOU', name: 'PureHome Supplies', leadTimeDays: 7, minOrderValue: 700, reliabilityScore: 0.9 },
  { code: 'SUP-PER', name: 'CareWell Personal', leadTimeDays: 8, minOrderValue: 550, reliabilityScore: 0.89 },
  { code: 'SUP-PRO', name: 'Green Valley Produce', leadTimeDays: 2, minOrderValue: 250, reliabilityScore: 0.95 },
  { code: 'SUP-MEA', name: 'Ocean Prime Seafood', leadTimeDays: 3, minOrderValue: 900, reliabilityScore: 0.86 },
];

const PREFIXES = ['', 'Organic ', 'Premium ', 'Family ', 'Value '];

function slugEmail(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '')}@suppliers.example`;
}

function roundPrice(value: number): number {
  return Math.max(0.49, Math.round(value) - 0.01);
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------
async function main() {
  console.log('Clearing existing demo data...');
  await prisma.agentEvent.deleteMany();
  await prisma.deliveryFollowUp.deleteMany();
  await prisma.supplierEmail.deleteMany();
  await prisma.purchaseOrderLine.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.approvalRequest.deleteMany();
  await prisma.agentRun.deleteMany();
  await prisma.report.deleteMany();
  await prisma.salesRecord.deleteMany();
  await prisma.product.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.integration.deleteMany();
  await prisma.setting.deleteMany();
  await prisma.user.deleteMany();

  const ownerEmail = (process.env.SEED_OWNER_EMAIL || 'owner@northwindmart.com').toLowerCase();
  const ownerPassword = process.env.SEED_OWNER_PASSWORD || 'demo1234';
  const owner = await prisma.user.create({
    data: {
      email: ownerEmail,
      passwordHash: hashSync(ownerPassword, 10),
      name: 'Selam Bekele',
      company: 'Northwind Mart',
      role: 'OWNER',
    },
  });

  const suppliers = [];
  for (const spec of SUPPLIERS) {
    suppliers.push(
      await prisma.supplier.create({
        data: {
          ...spec,
          email: slugEmail(spec.name),
          phone: `+251 11 ${randInt(100, 999)} ${randInt(1000, 9999)}`,
        },
      }),
    );
  }
  const supplierByCode = new Map(suppliers.map((supplier) => [supplier.code, supplier]));

  interface ProductDraft {
    sku: string;
    name: string;
    category: string;
    unit: string;
    packSize: number;
    moq: number;
    unitCost: number;
    unitPrice: number;
    supplierId: string;
    leadTimeDays: number;
    velocity: number;
    currentStock: number;
    trend: number;
    sales: Array<{ date: string; quantity: number; revenue: number }>;
  }

  const drafts: ProductDraft[] = [];
  const costMultiplier = [1, 1.2, 1.35, 0.95, 0.8];

  for (const category of CATEGORIES) {
    const supplier = supplierByCode.get(`SUP-${category.code}`)!;
    let index = 1;

    for (let baseIndex = 0; baseIndex < category.bases.length; baseIndex++) {
      for (let variant = 0; variant < 5; variant++) {
        const sku = `${category.code}-${String(index).padStart(4, '0')}`;
        const name = `${PREFIXES[variant]}${category.bases[baseIndex]} ${category.sizes[variant]}`;
        const unitCost = Number((between(category.cost[0], category.cost[1]) * costMultiplier[variant]).toFixed(2));
        const unitPrice = roundPrice(unitCost * between(1.28, 1.62));

        const velocity = Math.max(
          0.2,
          Math.min(140, category.velocity * Math.exp(normal() * 0.78) * (variant === 4 ? 1.35 : 1)),
        );
        const trend = between(-0.28, 0.38);
        const currentVelocity = velocity * (1 + trend);

        const roll = rand();
        let coverDays: number;
        if (roll < 0.015) coverDays = 0;
        else if (roll < 0.055) coverDays = supplier.leadTimeDays * between(0.1, 0.85);
        else if (roll < 0.115) coverDays = supplier.leadTimeDays + between(0, 3);
        else if (roll < 0.205) coverDays = supplier.leadTimeDays + 3 + between(0, 4);
        else coverDays = supplier.leadTimeDays + 7 + between(0, 42);

        const currentStock = Math.round(currentVelocity * coverDays);
        const packSize = category.packSize;
        const moq = packSize * randInt(1, 3);

        const sales: ProductDraft['sales'] = [];
        const isDead = rand() < 0.035;
        const isNew = rand() < 0.012;

        for (let dayOffset = 89; dayOffset >= 0; dayOffset--) {
          const date = addDays(TODAY, -dayOffset);
          const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
          const isWeekend = weekday === 0 || weekday === 6;
          const progress = (89 - dayOffset) / 89;
          const trendFactor = 1 + trend * progress;
          const seasonal = 1 + 0.07 * Math.sin(progress * Math.PI * 2);
          const noise = 0.62 + rand() * 0.76;
          const promo = rand() < 0.014 ? 1.8 + rand() * 0.8 : 1;

          let quantity = Math.round(
            velocity * (isWeekend ? category.weekend : 1) * trendFactor * seasonal * noise * promo,
          );
          if (isNew) quantity = 0;
          if (isDead && dayOffset < 30) quantity = 0;

          sales.push({
            date,
            quantity: Math.max(0, quantity),
            revenue: Number((Math.max(0, quantity) * unitPrice * (promo > 1 ? 0.9 : 1)).toFixed(2)),
          });
        }

        drafts.push({
          sku,
          name,
          category: category.name,
          unit: category.unit,
          packSize,
          moq,
          unitCost,
          unitPrice,
          supplierId: supplier.id,
          leadTimeDays: supplier.leadTimeDays,
          velocity,
          currentStock,
          trend,
          sales,
        });
        index += 1;
      }
    }
  }

  console.log(`Creating ${drafts.length} products...`);
  await prisma.product.createMany({
    data: drafts.map((draft) => ({
      sku: draft.sku,
      name: draft.name,
      category: draft.category,
      unit: draft.unit,
      currentStock: draft.currentStock,
      unitCost: draft.unitCost,
      unitPrice: draft.unitPrice,
      packSize: draft.packSize,
      moq: draft.moq,
      supplierId: draft.supplierId,
    })),
  });

  const created = await prisma.product.findMany({ select: { id: true, sku: true } });
  const idBySku = new Map(created.map((product) => [product.sku, product.id]));

  console.log('Creating 90 days of sales...');
  const salesRows = drafts.flatMap((draft) =>
    draft.sales.map((sale) => ({
      productId: idBySku.get(draft.sku)!,
      date: new Date(`${sale.date}T00:00:00.000Z`),
      quantity: sale.quantity,
      revenue: sale.revenue,
      source: 'seed',
    })),
  );
  for (let i = 0; i < salesRows.length; i += 5000) {
    await prisma.salesRecord.createMany({ data: salesRows.slice(i, i + 5000), skipDuplicates: true });
  }
  console.log(`  ${salesRows.length.toLocaleString('en-US')} sales rows inserted.`);

  // --- Analysis (used for history + report realism) ------------------------
  const snapshots: ProductSnapshot[] = drafts.map((draft) => {
    const supplier = supplierByCode.get(`SUP-${CATEGORIES.find((c) => c.name === draft.category)!.code}`)!;
    return {
      id: idBySku.get(draft.sku)!,
      sku: draft.sku,
      name: draft.name,
      category: draft.category,
      unit: draft.unit,
      currentStock: draft.currentStock,
      onOrder: 0,
      unitCost: draft.unitCost,
      unitPrice: draft.unitPrice,
      packSize: draft.packSize,
      moq: draft.moq,
      supplier: {
        id: supplier.id,
        name: supplier.name,
        email: supplier.email,
        leadTimeDays: supplier.leadTimeDays,
        minOrderValue: supplier.minOrderValue,
        reliabilityScore: supplier.reliabilityScore,
      },
      sales: draft.sales,
    };
  });
  const { summary } = analyzePortfolio(snapshots, POLICY, TODAY);

  // --- Open purchase orders ------------------------------------------------
  console.log('Creating open purchase orders...');
  const poPlans = [
    { supplierIndex: 4, daysAgo: 14, expectedOffset: -6, status: 'SENT' },
    { supplierIndex: 1, daysAgo: 9, expectedOffset: -3, status: 'SENT' },
    { supplierIndex: 6, daysAgo: 8, expectedOffset: -1, status: 'SENT' },
    { supplierIndex: 0, daysAgo: 2, expectedOffset: 2, status: 'SENT' },
    { supplierIndex: 3, daysAgo: 2, expectedOffset: 4, status: 'SENT' },
    { supplierIndex: 5, daysAgo: 1, expectedOffset: 6, status: 'SENT' },
    { supplierIndex: 8, daysAgo: 1, expectedOffset: 5, status: 'APPROVED' },
    { supplierIndex: 9, daysAgo: 12, expectedOffset: -4, status: 'RECEIVED' },
  ];

  let poCounter = 0;
  for (const plan of poPlans) {
    poCounter += 1;
    const supplier = suppliers[plan.supplierIndex];
    const supplierProducts = drafts.filter((draft) => draft.supplierId === supplier.id);
    const lineCount = randInt(3, 6);
    const lines: Array<{ draft: ProductDraft; quantity: number }> = [];
    const used = new Set<string>();

    while (lines.length < lineCount && used.size < supplierProducts.length) {
      const draft = pick(supplierProducts);
      if (used.has(draft.sku)) continue;
      used.add(draft.sku);
      const quantity = Math.max(
        draft.packSize,
        Math.round((draft.velocity * between(5, 16)) / draft.packSize) * draft.packSize,
      );
      lines.push({ draft, quantity });
    }

    const createdAt = new Date(`${addDays(TODAY, -plan.daysAgo)}T08:00:00.000Z`);
    const expectedDelivery = new Date(`${addDays(TODAY, plan.expectedOffset)}T00:00:00.000Z`);
    const totalValue = Number(
      lines.reduce((total, line) => total + line.quantity * line.draft.unitCost, 0).toFixed(2),
    );
    const poNumber = `PO-${addDays(TODAY, -plan.daysAgo).replace(/-/g, '')}-${String(poCounter).padStart(3, '0')}`;

    const po = await prisma.purchaseOrder.create({
      data: {
        poNumber,
        supplierId: supplier.id,
        status: plan.status,
        totalValue,
        expectedDelivery,
        createdAt,
        approvedAt: new Date(createdAt.getTime() + 3600_000),
        sentAt: plan.status === 'SENT' || plan.status === 'RECEIVED' ? new Date(createdAt.getTime() + 7200_000) : null,
        receivedAt: plan.status === 'RECEIVED' ? new Date(`${addDays(TODAY, -3)}T10:00:00.000Z`) : null,
        lines: {
          create: lines.map((line) => ({
            productId: idBySku.get(line.draft.sku)!,
            sku: line.draft.sku,
            name: line.draft.name,
            quantity: line.quantity,
            unitCost: line.draft.unitCost,
            lineTotal: Number((line.quantity * line.draft.unitCost).toFixed(2)),
          })),
        },
      },
    });

    if (['SENT', 'APPROVED'].includes(plan.status)) {
      for (const line of lines) {
        await prisma.product.update({
          where: { id: idBySku.get(line.draft.sku)! },
          data: { onOrder: { increment: line.quantity } },
        });
      }
    }

    if (plan.status === 'SENT' || plan.status === 'RECEIVED') {
      await prisma.supplierEmail.create({
        data: {
          supplierId: supplier.id,
          purchaseOrderId: po.id,
          toEmail: supplier.email,
          subject: `Purchase order ${poNumber} — Northwind Mart`,
          body: `Hello ${supplier.name},\n\nPlease find our purchase order ${poNumber} for ${lines.length} lines, total $${totalValue.toFixed(2)}. Requested delivery: ${addDays(TODAY, plan.expectedOffset)}.\n\nKindly confirm availability and dispatch date.\n\nBest regards,\nSelam Bekele\nNorthwind Mart`,
          status: 'SENT',
          provider: 'demo',
          providerMessageId: `demo-seed-${poCounter}`,
          sentAt: new Date(createdAt.getTime() + 7200_000),
        },
      });
    }

    if (plan.status === 'SENT' && plan.expectedOffset > 0) {
      const followUpDate = addDays(TODAY, plan.expectedOffset + 1);
      await prisma.deliveryFollowUp.create({
        data: {
          purchaseOrderId: po.id,
          scheduledFor: new Date(`${followUpDate}T09:00:00.000Z`),
          calendarEventId: `demo-event-seed-${poCounter}`,
          status: 'SCHEDULED',
          note: 'Confirm delivery window',
        },
      });
    }
  }

  // --- Historical agent runs ----------------------------------------------
  console.log('Creating agent history...');
  const runSpecs = [
    { type: 'DAILY_ANALYSIS', daysAgo: 2, status: 'COMPLETED', trigger: 'SCHEDULED' },
    { type: 'DAILY_ANALYSIS', daysAgo: 1, status: 'COMPLETED', trigger: 'SCHEDULED' },
    { type: 'SUPPLIER_FOLLOWUP', daysAgo: 1, status: 'COMPLETED', trigger: 'SCHEDULED' },
  ];

  for (const spec of runSpecs) {
    const startedAt = new Date(`${addDays(TODAY, -spec.daysAgo)}T07:00:00.000Z`);
    const run = await prisma.agentRun.create({
      data: {
        type: spec.type,
        trigger: spec.trigger,
        status: spec.status,
        startedAt,
        finishedAt: new Date(startedAt.getTime() + 42_000),
        headline:
          spec.type === 'SUPPLIER_FOLLOWUP'
            ? '3 late supplier orders chased.'
            : `${summary.criticalCount} critical SKUs flagged overnight.`,
        summary:
          spec.type === 'SUPPLIER_FOLLOWUP'
            ? 'Three overdue purchase orders were chased and a second follow-up was scheduled.'
            : `Overnight analysis covered ${summary.skuCount} SKUs and prepared ${summary.criticalCount} critical replenishments.`,
        stats: {
          skuCount: summary.skuCount,
          critical: summary.criticalCount,
          high: summary.highCount,
          capitalRequired: summary.capitalRequired,
        },
      },
    });

    const steps =
      spec.type === 'SUPPLIER_FOLLOWUP'
        ? [
            ['suppliers', '3 late purchase orders', 'PO-2026 seed orders are 1, 3 and 6 days late.'],
            ['draft', '3 follow-up emails drafted', 'Held for approval.'],
            ['approval', 'Follow-ups approved', 'Emails sent; second chase scheduled in 48 hours.'],
          ]
        : [
            ['ingest', 'Loaded the seeded spreadsheet mirror', `${summary.skuCount} SKUs and ${salesRows.length.toLocaleString('en-US')} sales rows.`],
            ['analyse', `Scored ${summary.skuCount} SKUs`, `${summary.criticalCount} critical · ${summary.highCount} high · ${summary.mediumCount} medium.`],
            ['recommend', 'Replenishment drafted', `$${summary.capitalRequired.toLocaleString('en-US')} across supplier groups.`],
            ['approval', 'Batch approved by owner', 'Purchase orders sent and follow-ups scheduled.'],
            ['report', 'Daily report ready', 'Delivered to the owner.'],
          ];

    for (let index = 0; index < steps.length; index++) {
      await prisma.agentEvent.create({
        data: {
          runId: run.id,
          seq: index + 1,
          phase: steps[index][0],
          title: steps[index][1],
          detail: steps[index][2],
          level: index === steps.length - 1 ? 'success' : 'info',
          createdAt: new Date(startedAt.getTime() + (index + 1) * 6000),
        },
      });
    }
  }

  // --- Yesterday's report --------------------------------------------------
  const report = templateDailyReport({
    company: 'Northwind Mart',
    ownerName: owner.name,
    today: addDays(TODAY, -1),
    summary,
    focus: snapshots
      .map((snapshot) => {
        const draft = drafts.find((d) => d.sku === snapshot.sku)!;
        const cover = draft.velocity > 0 ? draft.currentStock / draft.velocity : 999;
        return {
          sku: draft.sku,
          name: draft.name,
          risk: cover < snapshot.supplier.leadTimeDays ? ('CRITICAL' as const) : ('HIGH' as const),
          daysOfCover: Number(cover.toFixed(1)),
          suggestedQty: Math.round(draft.velocity * 14),
          orderValue: Number((draft.velocity * 14 * draft.unitCost).toFixed(2)),
          projectedStockoutDate: addDays(TODAY, Math.floor(cover)),
        };
      })
      .sort((a, b) => a.daysOfCover - b.daysOfCover)
      .slice(0, 6),
    plans: [],
    delayedOrders: [],
  });

  await prisma.report.create({
    data: {
      date: new Date(`${addDays(TODAY, -1)}T00:00:00.000Z`),
      type: 'DAILY',
      title: report.title,
      markdown: report.markdown,
      metrics: summary as unknown as object,
    },
  });

  // --- Settings + integrations --------------------------------------------
  // Upserts keep the seed idempotent: a live API may have already written these
  // rows (integration status is refreshed on boot) when the seed runs again.
  await prisma.setting.upsert({
    where: { key: 'inventory-policy' },
    create: { key: 'inventory-policy', value: POLICY as unknown as object },
    update: { value: POLICY as unknown as object },
  });

  const integrationMode = process.env.GOOGLE_MODE === 'real' ? 'CONNECTED' : 'DEMO_MODE';
  const integrations = [
    { provider: 'GOOGLE_SHEETS', status: integrationMode, detail: 'Seeded spreadsheet mirror', lastSyncAt: new Date() },
    { provider: 'GMAIL', status: integrationMode, detail: 'Local outbox' },
    { provider: 'GOOGLE_CALENDAR', status: integrationMode, detail: 'Database reminders' },
    { provider: 'GEMINI', status: process.env.GEMINI_API_KEY ? 'CONNECTED' : 'DEMO_MODE', detail: process.env.GEMINI_API_KEY ? 'Gemini reasoning' : 'Template narrative' },
  ];
  for (const integration of integrations) {
    await prisma.integration.upsert({
      where: { provider: integration.provider },
      create: integration,
      update: { status: integration.status, detail: integration.detail },
    });
  }

  console.log('\nSeed complete.');
  console.log(`  Owner:    ${ownerEmail} / ${ownerPassword}`);
  console.log(`  Products: ${drafts.length}`);
  console.log(`  Sales:    ${salesRows.length.toLocaleString('en-US')} rows`);
  console.log(`  Critical: ${summary.criticalCount} · High: ${summary.highCount} · Medium: ${summary.mediumCount}`);
  console.log(`  Capital required: $${summary.capitalRequired.toLocaleString('en-US')}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
