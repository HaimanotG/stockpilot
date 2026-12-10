import { BadRequestException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  appConfig,
  hasGoogleCredentials,
  setGoogleRefreshToken,
  useRealGoogle,
} from '../config/app-config';
import { AnalysisService } from '../analysis/analysis.service';
import { getDefaultStoreId, writeStock } from '../common/stock';
import { PrismaService } from '../prisma/prisma.service';
import { DemoCalendarProvider, GoogleCalendarProvider } from './calendar.provider';
import { buildConsentUrl, exchangeCode, fetchAccountEmail, persistRefreshToken } from './google-oauth';
import { DemoMailProvider, GmailProvider } from './mail.provider';
import { createSheetsProvider } from './sheets.provider';
import type { CalendarProvider, MailProvider, SheetsProvider } from './types';

export interface IntegrationStatus {
  provider: string;
  label: string;
  status: 'CONNECTED' | 'DEMO_MODE' | 'DISCONNECTED' | 'ERROR';
  mode: 'real' | 'demo';
  detail: string;
  accountEmail?: string | null;
  lastSyncAt?: Date | null;
}

const PROVIDER_LABELS: Record<string, string> = {
  GOOGLE_SHEETS: 'Google Sheets',
  GMAIL: 'Gmail',
  GOOGLE_CALENDAR: 'Google Calendar',
  GEMINI: 'Gemini',
};

@Injectable()
export class IntegrationsService implements OnModuleInit {
  private readonly logger = new Logger(IntegrationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly analysis: AnalysisService,
  ) {}

  // Resolved per call: the in-app OAuth callback can flip demo -> real at runtime
  // without recreating the Nest provider.
  getSheets(): SheetsProvider {
    return createSheetsProvider(this.prisma, useRealGoogle());
  }

  getMail(): MailProvider {
    return useRealGoogle() ? new GmailProvider() : new DemoMailProvider();
  }

  getCalendar(): CalendarProvider {
    return useRealGoogle() ? new GoogleCalendarProvider() : new DemoCalendarProvider();
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.refreshIntegrationRows();
    } catch (error) {
      this.logger.warn(`Could not refresh integration status: ${(error as Error).message}`);
    }
  }

  get modes() {
    return {
      sheets: this.getSheets().mode,
      gmail: this.getMail().mode,
      calendar: this.getCalendar().mode,
      gemini: appConfig.gemini.apiKey ? 'gemini' : 'template',
    };
  }

  async getStatus(): Promise<IntegrationStatus[]> {
    const rows = await this.prisma.integration.findMany();
    const byProvider = new Map(rows.map((row) => [row.provider, row]));
    const sheets = this.getSheets();
    const mail = this.getMail();
    const calendar = this.getCalendar();

    const build = (
      provider: string,
      mode: 'real' | 'demo',
      connectedDetail: string,
      demoDetail: string,
      errorDetail?: string,
    ): IntegrationStatus => {
      const row = byProvider.get(provider);
      const status: IntegrationStatus['status'] =
        mode === 'demo' ? 'DEMO_MODE' : errorDetail ? 'ERROR' : 'CONNECTED';
      return {
        provider,
        label: PROVIDER_LABELS[provider] ?? provider,
        status,
        mode,
        detail: mode === 'demo' ? demoDetail : errorDetail ?? connectedDetail,
        accountEmail: row?.accountEmail ?? null,
        lastSyncAt: row?.lastSyncAt ?? null,
      };
    };

    return [
      build(
        'GOOGLE_SHEETS',
        sheets.mode,
        'Reading inventory and sales from the configured spreadsheet.',
        'Seeded Postgres is standing in for the spreadsheet. Every sync is recorded; flip GOOGLE_MODE=real to read a live sheet.',
        !appConfig.google.sheetId ? 'GOOGLE_SHEET_ID is not set.' : undefined,
      ),
      build(
        'GMAIL',
        mail.mode,
        'Supplier emails are sent through the Gmail API.',
        'Emails are composed, stored and marked sent locally. No real mail leaves the machine.',
        !hasGoogleCredentials() ? 'Google OAuth credentials are not set.' : undefined,
      ),
      build(
        'GOOGLE_CALENDAR',
        calendar.mode,
        'Delivery follow-ups are written to Google Calendar.',
        'Follow-up reminders are stored in the database instead of a live calendar.',
        !hasGoogleCredentials() ? 'Google OAuth credentials are not set.' : undefined,
      ),
      {
        provider: 'GEMINI',
        label: 'Gemini',
        status: appConfig.gemini.apiKey ? 'CONNECTED' : 'DEMO_MODE',
        mode: appConfig.gemini.apiKey ? 'real' : 'demo',
        detail: appConfig.gemini.apiKey
          ? `Reasoning via ${appConfig.gemini.model}. All quantities still come from the deterministic engine.`
          : 'No API key: narrative copy falls back to rule-based templates. Calculations are unchanged.',
        accountEmail: null,
        lastSyncAt: null,
      },
    ];
  }

  async syncSheets() {
    const startedAt = Date.now();
    const provider = this.getSheets();

    let inventoryRows = 0;
    let salesRows = 0;
    let productsUpserted = 0;
    let salesUpserted = 0;

    if (provider.mode === 'demo') {
      [inventoryRows, salesRows] = await Promise.all([
        this.prisma.product.count(),
        this.prisma.salesRecord.count(),
      ]);
      productsUpserted = inventoryRows;
      salesUpserted = salesRows;
    } else {
      const [inventory, sales] = await Promise.all([
        provider.readInventory(),
        provider.readSales(),
      ]);
      inventoryRows = inventory.length;
      salesRows = sales.length;

      const supplierIds = new Map<string, string>();
      for (const row of inventory) {
        let supplierId = supplierIds.get(row.supplierCode);
        if (!supplierId) {
          const supplier = await this.prisma.supplier.upsert({
            where: { code: row.supplierCode },
            create: {
              code: row.supplierCode,
              name: row.supplierName,
              email: row.supplierEmail,
              leadTimeDays: row.leadTimeDays,
              minOrderValue: row.minOrderValue,
            },
            update: {
              name: row.supplierName,
              email: row.supplierEmail,
              leadTimeDays: row.leadTimeDays,
              minOrderValue: row.minOrderValue,
            },
          });
          supplierId = supplier.id;
          supplierIds.set(row.supplierCode, supplierId);
        }

        const product = await this.prisma.product.upsert({
          where: { sku: row.sku },
          create: {
            sku: row.sku,
            name: row.name,
            category: row.category,
            unit: row.unit,
            unitCost: row.unitCost,
            unitPrice: row.unitPrice,
            packSize: row.packSize,
            moq: row.moq,
            supplierId,
          },
          // Stock is not written here: writeStock() owns it so the Product aggregate
          // always equals the StockLevel sum (see common/stock.ts).
          update: {
            name: row.name,
            category: row.category,
            unit: row.unit,
            unitCost: row.unitCost,
            unitPrice: row.unitPrice,
            packSize: row.packSize,
            moq: row.moq,
            supplierId,
          },
        });
        if (product.currentStock !== row.currentStock) {
          await writeStock(this.prisma, product.id, { setOnHand: row.currentStock });
        }
        productsUpserted += 1;
      }

      const products = await this.prisma.product.findMany({ select: { id: true, sku: true } });
      const productIds = new Map(products.map((product) => [product.sku, product.id]));
      const defaultStoreId = await getDefaultStoreId(this.prisma);
      const records = sales
        .map((row) => {
          const productId = productIds.get(row.sku);
          if (!productId) return null;
          return {
            productId,
            storeId: defaultStoreId,
            date: new Date(`${row.date}T00:00:00.000Z`),
            quantity: row.quantity,
            revenue: row.revenue,
            source: 'sheets',
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      for (let i = 0; i < records.length; i += 2000) {
        const chunk = records.slice(i, i + 2000);
        const result = await this.prisma.salesRecord.createMany({ data: chunk, skipDuplicates: true });
        salesUpserted += result.count;
      }
    }

    const durationMs = Date.now() - startedAt;
    await this.prisma.integration.upsert({
      where: { provider: 'GOOGLE_SHEETS' },
      create: {
        provider: 'GOOGLE_SHEETS',
        status: provider.mode === 'demo' ? 'DEMO_MODE' : 'CONNECTED',
        detail: `${inventoryRows} inventory rows, ${salesRows} sales rows`,
        lastSyncAt: new Date(),
      },
      update: {
        status: provider.mode === 'demo' ? 'DEMO_MODE' : 'CONNECTED',
        detail: `${inventoryRows} inventory rows, ${salesRows} sales rows`,
        lastSyncAt: new Date(),
      },
    });

    this.analysis.invalidate();

    return {
      mode: provider.mode,
      inventoryRows,
      salesRows,
      productsUpserted,
      salesUpserted,
      durationMs,
      message:
        provider.mode === 'demo'
          ? 'Demo adapter: the seeded spreadsheet mirror is already in sync.'
          : `Synced ${productsUpserted} products and ${salesUpserted} sales rows from Google Sheets.`,
    };
  }

  async sendTestEmail(to: string) {
    const mail = this.getMail();
    const result = await mail.send({
      to,
      subject: 'StockPilot test message',
      body: 'This is a test from StockPilot. If you can read this, the mail integration is wired correctly.',
    });
    return { ...result, mode: mail.mode };
  }

  getGoogleAuthUrl(): string {
    if (!appConfig.google.clientId || !appConfig.google.clientSecret) {
      throw new BadRequestException('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.');
    }
    return buildConsentUrl();
  }

  /**
   * Completes the in-app OAuth consent: exchanges the code, installs the refresh
   * token for the running process, saves it to .env for restarts, records the
   * account email on the integration rows, and refreshes their status.
   */
  async completeGoogleConnect(code: string): Promise<{ email: string | null; envFile: string | null }> {
    const { client, refreshToken } = await exchangeCode(code);
    setGoogleRefreshToken(refreshToken);
    const envFile = persistRefreshToken(refreshToken);
    const email = await fetchAccountEmail(client);

    if (email) {
      await this.prisma.integration.updateMany({
        where: { provider: { in: ['GOOGLE_SHEETS', 'GMAIL', 'GOOGLE_CALENDAR'] } },
        data: { accountEmail: email },
      });
    }

    await this.refreshIntegrationRows();
    this.logger.log(
      `Google account connected${email ? ` as ${email}` : ''}${envFile ? ` (token saved to ${envFile})` : ''}`,
    );
    return { email, envFile };
  }

  async refreshIntegrationRows(): Promise<void> {
    const sheets = this.getSheets();
    const mail = this.getMail();
    const calendar = this.getCalendar();
    const rows: Array<{ provider: string; status: string; detail: string }> = [
      {
        provider: 'GOOGLE_SHEETS',
        status: sheets.mode === 'demo' ? 'DEMO_MODE' : 'CONNECTED',
        detail: sheets.mode === 'demo' ? 'Seeded spreadsheet mirror' : 'Live spreadsheet',
      },
      {
        provider: 'GMAIL',
        status: mail.mode === 'demo' ? 'DEMO_MODE' : 'CONNECTED',
        detail: mail.mode === 'demo' ? 'Local outbox' : 'Gmail API',
      },
      {
        provider: 'GOOGLE_CALENDAR',
        status: calendar.mode === 'demo' ? 'DEMO_MODE' : 'CONNECTED',
        detail: calendar.mode === 'demo' ? 'Database reminders' : 'Google Calendar',
      },
    ];

    for (const row of rows) {
      await this.prisma.integration.upsert({
        where: { provider: row.provider },
        create: row,
        update: { status: row.status, detail: row.detail },
      });
    }
  }
}
