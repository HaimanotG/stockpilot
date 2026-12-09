import { appConfig } from '../config/app-config';
import { PrismaService } from '../prisma/prisma.service';
import { sheetsClient } from './google-clients';
import type { InventoryRow, SalesRow, SheetsProvider } from './types';

type SheetRow = Record<string, string>;

function toRecords(values: string[][]): SheetRow[] {
  if (values.length < 2) return [];
  const headers = values[0].map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
  return values.slice(1).map((row) => {
    const record: SheetRow = {};
    headers.forEach((header, index) => {
      record[header] = (row[index] ?? '').trim();
    });
    return record;
  });
}

const number = (value: string | undefined, fallback = 0): number => {
  const parsed = Number(String(value ?? '').replace(/[$,]/g, ''));
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** Real Google Sheets adapter. Expects the header contract documented in docs/INTEGRATIONS.md. */
export class GoogleSheetsProvider implements SheetsProvider {
  readonly mode = 'real' as const;

  constructor(
    private readonly sheetId: string,
    private readonly inventoryRange: string,
    private readonly salesRange: string,
  ) {}

  async readInventory(): Promise<InventoryRow[]> {
    const response = await sheetsClient().spreadsheets.values.get({
      spreadsheetId: this.sheetId,
      range: this.inventoryRange,
    });
    return toRecords((response.data.values ?? []) as string[][]).map((row) => ({
      sku: row.sku,
      name: row.name,
      category: row.category || 'Uncategorised',
      unit: row.unit || 'unit',
      currentStock: number(row.currentstock),
      unitCost: number(row.unitcost),
      unitPrice: number(row.unitprice),
      packSize: Math.max(1, Math.round(number(row.packsize, 1))),
      moq: Math.max(0, Math.round(number(row.moq, 1))),
      supplierCode: row.suppliercode || 'SUP-UNKNOWN',
      supplierName: row.suppliername || 'Unknown supplier',
      supplierEmail: row.supplieremail || 'orders@example.com',
      leadTimeDays: Math.max(0, Math.round(number(row.leadtimedays, 5))),
      minOrderValue: number(row.minordervalue),
    }));
  }

  async readSales(): Promise<SalesRow[]> {
    const response = await sheetsClient().spreadsheets.values.get({
      spreadsheetId: this.sheetId,
      range: this.salesRange,
    });
    return toRecords((response.data.values ?? []) as string[][])
      .filter((row) => row.sku && row.date)
      .map((row) => ({
        sku: row.sku,
        date: row.date.slice(0, 10),
        quantity: number(row.quantity),
        revenue: number(row.revenue),
      }));
  }
}

/**
 * Demo adapter. The seeded Postgres database *is* the spreadsheet: the same
 * rows the real adapter would read are exposed here so the end-to-end flow is
 * identical with or without Google credentials.
 */
export class DatabaseSheetsProvider implements SheetsProvider {
  readonly mode = 'demo' as const;

  constructor(private readonly prisma: PrismaService) {}

  async readInventory(): Promise<InventoryRow[]> {
    const products = await this.prisma.product.findMany({ include: { supplier: true } });
    return products.map((product) => ({
      sku: product.sku,
      name: product.name,
      category: product.category,
      unit: product.unit,
      currentStock: product.currentStock,
      unitCost: product.unitCost,
      unitPrice: product.unitPrice,
      packSize: product.packSize,
      moq: product.moq,
      supplierCode: product.supplier.code,
      supplierName: product.supplier.name,
      supplierEmail: product.supplier.email,
      leadTimeDays: product.supplier.leadTimeDays,
      minOrderValue: product.supplier.minOrderValue,
    }));
  }

  async readSales(): Promise<SalesRow[]> {
    const rows = await this.prisma.salesRecord.findMany({
      include: { product: { select: { sku: true } } },
    });
    return rows.map((row) => ({
      sku: row.product.sku,
      date: row.date.toISOString().slice(0, 10),
      quantity: row.quantity,
      revenue: row.revenue,
    }));
  }
}

export function createSheetsProvider(prisma: PrismaService, useReal: boolean): SheetsProvider {
  if (useReal && appConfig.google.sheetId) {
    return new GoogleSheetsProvider(
      appConfig.google.sheetId,
      appConfig.google.inventoryRange,
      appConfig.google.salesRange,
    );
  }
  return new DatabaseSheetsProvider(prisma);
}
