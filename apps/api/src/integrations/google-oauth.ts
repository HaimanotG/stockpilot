import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { google } from 'googleapis';
import { appConfig } from '../config/app-config';

/**
 * Scopes shared by the CLI bootstrap (`google:auth`) and the in-app connect
 * button. Sheets is read + write (import and export); Gmail is send + read
 * (read powers the mailbox poller); Calendar manages events on the configured
 * calendar.
 */
export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email',
];

/** Must match an authorised redirect URI on the Google OAuth client. */
export function googleRedirectUri(): string {
  return `${appConfig.apiUrl}/api/integrations/google/callback`;
}

export function createOAuthClient() {
  return new google.auth.OAuth2(
    appConfig.google.clientId,
    appConfig.google.clientSecret,
    googleRedirectUri(),
  );
}

export function buildConsentUrl(): string {
  return createOAuthClient().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: GOOGLE_SCOPES,
  });
}

export async function exchangeCode(code: string) {
  const client = createOAuthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error(
      'Google did not return a refresh token. Remove prior access at ' +
        'https://myaccount.google.com/permissions, then connect again.',
    );
  }
  return { client, refreshToken: tokens.refresh_token };
}

export async function fetchAccountEmail(
  client: ReturnType<typeof createOAuthClient>,
): Promise<string | null> {
  try {
    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const me = await oauth2.userinfo.get();
    return me.data.email ?? null;
  } catch {
    return null;
  }
}

/**
 * Stores the refresh token in the nearest `.env` so it survives a restart. A
 * failure to find or write the file is non-fatal: the runtime token still works
 * for the life of the process.
 */
export function persistRefreshToken(token: string): string | null {
  const file = findEnvFile();
  if (!file) return null;

  try {
    const line = `GOOGLE_REFRESH_TOKEN="${token}"`;
    const content = readFileSync(file, 'utf8');
    const next = /^GOOGLE_REFRESH_TOKEN=.*$/m.test(content)
      ? content.replace(/^GOOGLE_REFRESH_TOKEN=.*$/m, line)
      : `${content.replace(/\s*$/, '')}\n${line}\n`;
    writeFileSync(file, next, 'utf8');
    return file;
  } catch {
    return null;
  }
}

function findEnvFile(): string | null {
  let dir = process.cwd();
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = resolve(dir, '.env');
    if (existsSync(candidate)) return candidate;
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
