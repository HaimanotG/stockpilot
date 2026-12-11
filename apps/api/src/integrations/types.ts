export interface InventoryRow {
  sku: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  unitCost: number;
  unitPrice: number;
  packSize: number;
  moq: number;
  supplierCode: string;
  supplierName: string;
  supplierEmail: string;
  leadTimeDays: number;
  minOrderValue: number;
}

export interface SalesRow {
  sku: string;
  date: string;
  quantity: number;
  revenue: number;
}

export interface SheetsProvider {
  readonly mode: 'real' | 'demo';
  readInventory(): Promise<InventoryRow[]>;
  readSales(): Promise<SalesRow[]>;
  /** Overwrite the inventory snapshot. Returns the number of data rows written. */
  writeInventory(rows: InventoryRow[]): Promise<number>;
  /** Overwrite the sales snapshot. Returns the number of data rows written. */
  writeSales(rows: SalesRow[]): Promise<number>;
}

export interface MailMessage {
  to: string;
  subject: string;
  body: string;
}

export interface MailResult {
  provider: 'gmail' | 'demo';
  messageId: string;
}

export interface MailProvider {
  readonly mode: 'real' | 'demo';
  send(message: MailMessage): Promise<MailResult>;
}

export interface CalendarReminderInput {
  title: string;
  description: string;
  /** YYYY-MM-DD */
  date: string;
}

export interface CalendarResult {
  eventId: string;
  htmlLink?: string;
}

export interface CalendarProvider {
  readonly mode: 'real' | 'demo';
  createReminder(input: CalendarReminderInput): Promise<CalendarResult>;
}
