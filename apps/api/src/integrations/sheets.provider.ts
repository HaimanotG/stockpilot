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

// Same header contract the reader expects; see docs/INTEGRATIONS.md §3.
const INVENTORY_HEADER = [
  'sku', 'name', 'category', 'unit', 'currentStock', 'unitCost', 'unitPrice',
  'packSize', 'moq', 'supplierCode', 'supplierName', 'supplierEmail',
  'leadTimeDays', 'minOrderValue',
] as const;

const SALES_HEADER = ['sku', 'date', 'quantity', 'revenue'] as const;

/** Sheets rejects oversized value payloads; 1,000 rows keeps each call small. */
const WRITE_CHUNK_ROWS = 1000;

/** Split `Inventory!A1:N501` (optionally quoted) into tab and A1 range. */
function splitRange(range: string): { tab: string; a1: string } {
  const bang = range.lastIndexOf('!');
  if (bang === -1) return { tab: range.trim(), a1: 'A1' };
  return { tab: range.slice(0, bang).trim(), a1: range.slice(bang + 1).trim() || 'A1' };
}

function tabTitle(tab: string): string {
  const trimmed = tab.trim();
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/** 1-based column count → letters (14 → "N"). */
function columnLetter(count: number): string {
  let label = '';
  for (let n = count; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label;
  }
  return label || 'A';
}

function columnNumber(letters: string): number {
  return letters
    .toUpperCase()
    .split('')
    .reduce((total, letter) => total * 26 + (letter.charCodeAt(0) - 64), 0);
}

/** End row/column a range needs, so the grid can be grown before clearing. */
function rangeBounds(a1: string): { rows: number; columns: number } {
  const match = a1.toUpperCase().match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
  if (!match) return { rows: 0, columns: 0 };
  return {
    rows: Number(match[4] ?? match[2]) || 0,
    columns: columnNumber(match[3] ?? match[1]),
  };
}

/**
 * Creates the target tab when missing and grows it so the configured clear
 * range and the incoming snapshot both fit. Values.update alone will not grow a
 * grid past its current row/column count.
 */
async function ensureGrid(
  spreadsheetId: string,
  range: string,
  minimumRows: number,
  minimumColumns: number,
): Promise<void> {
  const { tab, a1 } = splitRange(range);
  const title = tabTitle(tab);
  const bounds = rangeBounds(a1);
  const rows = Math.max(minimumRows, bounds.rows);
  const columns = Math.max(minimumColumns, bounds.columns);

  const meta = await sheetsClient().spreadsheets.get({
    spreadsheetId,
    fields: 'sheets.properties(sheetId,title,gridProperties)',
  });
  let properties = meta.data.sheets?.find((entry) => entry.properties?.title === title)?.properties;

  if (!properties) {
    const created = await sheetsClient().spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: [{ addSheet: { properties: { title } } }] },
    });
    properties = created.data.replies?.[0]?.addSheet?.properties ?? {
      title,
      gridProperties: { rowCount: 1000, columnCount: 26 },
    };
  }

  const currentRows = properties.gridProperties?.rowCount ?? 1000;
  const currentColumns = properties.gridProperties?.columnCount ?? 26;
  if (rows <= currentRows && columns <= currentColumns) return;

  await sheetsClient().spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          updateSheetProperties: {
            properties: {
              sheetId: properties.sheetId,
              gridProperties: {
                rowCount: Math.max(rows, currentRows),
                columnCount: Math.max(columns, currentColumns),
              },
            },
            fields: 'gridProperties.rowCount,gridProperties.columnCount',
          },
        },
      ],
    },
  });
}

/**
 * Full-snapshot write: clear the configured range, then write the header and
 * rows in chunks. Returns the number of data rows written.
 */
async function writeSnapshot(
  spreadsheetId: string,
  range: string,
  header: readonly string[],
  rows: Array<Array<string | number>>,
): Promise<number> {
  const { tab } = splitRange(range);
  await ensureGrid(spreadsheetId, range, rows.length + 1, header.length);

  const lastColumn = columnLetter(header.length);
  await sheetsClient().spreadsheets.values.clear({ spreadsheetId, range });

  for (let offset = 0; offset < rows.length; offset += WRITE_CHUNK_ROWS) {
    const chunk = rows.slice(offset, offset + WRITE_CHUNK_ROWS);
    const values: Array<Array<string | number>> =
      offset === 0 ? [[...header], ...chunk] : chunk;
    const startRow = offset === 0 ? 1 : offset + 2; // row 1 is the header
    const endRow = startRow + values.length - 1;
    await sheetsClient().spreadsheets.values.update({
      spreadsheetId,
      range: `${tab}!A${startRow}:${lastColumn}${endRow}`,
      valueInputOption: 'RAW',
      requestBody: { values },
    });
  }

  if (rows.length === 0) {
    await sheetsClient().spreadsheets.values.update({
      spreadsheetId,
      range: `${tab}!A1:${lastColumn}1`,
      valueInputOption: 'RAW',
      requestBody: { values: [[...header]] },
    });
  }

  return rows.length;
}

/** Real Google Sheets adapter. Expects the header contract documented in docs/INTEGRATIONS.md. */
export class GoogleSheetsProvider implements SheetsProvider {
  readonly mode = 'real' as const;

  constructor(
    private readonly sheetId: string,
    private readonly inventoryRange: string,
    private readonly salesRange: string,
    private readonly exportInventoryRange: string,
    private readonly exportSalesRange: string,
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

  async writeInventory(rows: InventoryRow[]): Promise<number> {
    const values = rows.map((row) => [
      row.sku,
      row.name,
      row.category,
      row.unit,
      row.currentStock,
      row.unitCost,
      row.unitPrice,
      row.packSize,
      row.moq,
      row.supplierCode,
      row.supplierName,
      row.supplierEmail,
      row.leadTimeDays,
      row.minOrderValue,
    ]);
    return writeSnapshot(this.sheetId, this.exportInventoryRange, INVENTORY_HEADER, values);
  }

  async writeSales(rows: SalesRow[]): Promise<number> {
    const values = rows.map((row) => [row.sku, row.date, row.quantity, row.revenue]);
    return writeSnapshot(this.sheetId, this.exportSalesRange, SALES_HEADER, values);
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

  /**
   * The demo "sheet" is Postgres itself, so an export is already in sync.
   * Report the row counts to keep the endpoint response identical.
   */
  async writeInventory(rows: InventoryRow[]): Promise<number> {
    return rows.length;
  }

  async writeSales(rows: SalesRow[]): Promise<number> {
    return rows.length;
  }
}

export function createSheetsProvider(prisma: PrismaService, useReal: boolean): SheetsProvider {
  if (useReal && appConfig.google.sheetId) {
    return new GoogleSheetsProvider(
      appConfig.google.sheetId,
      appConfig.google.inventoryRange,
      appConfig.google.salesRange,
      appConfig.google.exportInventoryRange,
      appConfig.google.exportSalesRange,
    );
  }
  return new DatabaseSheetsProvider(prisma);
}
