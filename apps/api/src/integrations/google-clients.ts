import { google } from 'googleapis';
import { appConfig } from '../config/app-config';

/** OAuth2 client backed by the long-lived refresh token from the setup script. */
export function googleAuth() {
  const auth = new google.auth.OAuth2(
    appConfig.google.clientId,
    appConfig.google.clientSecret,
    `${appConfig.apiUrl}/api/integrations/google/callback`,
  );
  auth.setCredentials({ refresh_token: appConfig.google.refreshToken });
  return auth;
}

export function sheetsClient() {
  return google.sheets({ version: 'v4', auth: googleAuth() });
}

export function gmailClient() {
  return google.gmail({ version: 'v1', auth: googleAuth() });
}

export function calendarClient() {
  return google.calendar({ version: 'v3', auth: googleAuth() });
}
