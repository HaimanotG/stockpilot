import { loadEnv } from './env';

loadEnv();

const num = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const bool = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
};

const str = (value: string | undefined, fallback = ''): string => (value ?? '').trim() || fallback;

export type GoogleMode = 'auto' | 'demo' | 'real';
export type PlannerMode = 'auto' | 'gemini' | 'deterministic';

// Sheet imports and exports default to the same tabs; export ranges can be
// pointed at separate tabs when the source must stay hand-editable.
const inventoryRange = str(process.env.GOOGLE_SHEET_INVENTORY_RANGE, 'Inventory!A1:J501');
const salesRange = str(process.env.GOOGLE_SHEET_SALES_RANGE, 'Sales!A1:E20001');

export const appConfig = {
  // API_PORT wins locally; managed platforms (Cloud Run, Render, Fly) inject PORT.
  port: num(process.env.API_PORT ?? process.env.PORT, 4000),
  webUrl: str(process.env.WEB_PUBLIC_URL, 'http://localhost:3000'),
  // Render injects RENDER_EXTERNAL_URL, so the Google OAuth callback URL is
  // correct without an extra dashboard step.
  apiUrl:
    str(process.env.API_PUBLIC_URL) ||
    str(process.env.RENDER_EXTERNAL_URL, 'http://localhost:4000'),
  jwtSecret: str(process.env.JWT_SECRET, 'stockpilot-development-secret-change-me'),
  cookieSecure: bool(process.env.COOKIE_SECURE, false),
  cookieName: 'sp_token',

  seed: {
    email: str(process.env.SEED_OWNER_EMAIL, 'owner@northwindmart.com'),
    password: str(process.env.SEED_OWNER_PASSWORD, 'demo1234'),
  },

  gemini: {
    apiKey: str(process.env.GEMINI_API_KEY),
    model: str(process.env.GEMINI_MODEL, 'gemini-3.5-flash-lite'),
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },

  agent: {
    // auto: Gemini function calling when a key is present, deterministic otherwise.
    planner: (str(process.env.AGENT_PLANNER, 'auto') as PlannerMode) ?? 'auto',
  },

  inboxPoll: {
    enabled: bool(process.env.INBOX_POLL_ENABLED, true),
    cron: str(process.env.INBOX_POLL_CRON, '*/10 * * * *'),
    query: str(process.env.GMAIL_POLL_QUERY),
    markRead: bool(process.env.GMAIL_POLL_MARK_READ, true),
    maxMessages: num(process.env.GMAIL_POLL_MAX, 25),
  },

  google: {
    mode: (str(process.env.GOOGLE_MODE, 'auto') as GoogleMode) ?? 'auto',
    clientId: str(process.env.GOOGLE_CLIENT_ID),
    clientSecret: str(process.env.GOOGLE_CLIENT_SECRET),
    refreshToken: str(process.env.GOOGLE_REFRESH_TOKEN),
    sheetId: str(process.env.GOOGLE_SHEET_ID),
    inventoryRange,
    salesRange,
    exportInventoryRange: str(process.env.GOOGLE_SHEET_EXPORT_INVENTORY_RANGE, inventoryRange),
    exportSalesRange: str(process.env.GOOGLE_SHEET_EXPORT_SALES_RANGE, salesRange),
    calendarId: str(process.env.GOOGLE_CALENDAR_ID, 'primary'),
  },

  scheduler: {
    enabled: bool(process.env.SCHEDULER_ENABLED, true),
    cron: str(process.env.SCHEDULER_CRON, '0 7 * * *'),
    timezone: str(process.env.SCHEDULER_TIMEZONE, 'Africa/Addis_Ababa'),
    token: str(process.env.SCHEDULER_TOKEN, 'dev-scheduler-token'),
  },

  // Optional cron that pushes the database back to the spreadsheet. Off by
  // default because an export overwrites the configured tabs.
  sheetsExport: {
    enabled: bool(process.env.SHEETS_EXPORT_ENABLED, false),
    cron: str(process.env.SHEETS_EXPORT_CRON, '30 7 * * *'),
  },

  policy: {
    safetyStockDays: num(process.env.SAFETY_STOCK_DAYS, 3),
    reviewPeriodDays: num(process.env.REVIEW_PERIOD_DAYS, 7),
    riskHorizonDays: num(process.env.RISK_HORIZON_DAYS, 14),
  },

  autoSendApprovedEmails: bool(process.env.AUTO_SEND_APPROVED_EMAILS, true),
};

// The in-app OAuth callback can install a fresh refresh token at runtime, so the
// connect button works without editing .env and restarting the API.
let runtimeRefreshToken = '';

export function setGoogleRefreshToken(token: string): void {
  runtimeRefreshToken = token.trim();
}

export function getGoogleRefreshToken(): string {
  return runtimeRefreshToken || appConfig.google.refreshToken;
}

export function hasGoogleCredentials(): boolean {
  return Boolean(
    appConfig.google.clientId && appConfig.google.clientSecret && getGoogleRefreshToken(),
  );
}

/** True when real Google APIs should be used for a given provider. */
export function useRealGoogle(): boolean {
  if (appConfig.google.mode === 'demo') return false;
  if (appConfig.google.mode === 'real') return true;
  return hasGoogleCredentials();
}

/** True when the agent should try Gemini function calling before the deterministic planner. */
export function useGeminiPlanner(): boolean {
  if (appConfig.agent.planner === 'deterministic') return false;
  return Boolean(appConfig.gemini.apiKey);
}
