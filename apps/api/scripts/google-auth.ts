/* eslint-disable no-console */
/**
 * One-time Google OAuth bootstrap.
 *
 *   pnpm --filter @stockpilot/api google:auth
 *
 * Starts a loopback server, prints a consent URL, exchanges the returned code,
 * and prints the refresh token to paste into .env as GOOGLE_REFRESH_TOKEN.
 */
import http from 'node:http';
import { google } from 'googleapis';

const PORT = 53682;
const REDIRECT = `http://localhost:${PORT}/oauth2callback`;

const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email',
];

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

if (!clientId || !clientSecret) {
  console.error(
    'Missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.\n' +
      'Create an OAuth client (type: Web application) in Google Cloud Console and add\n' +
      `  ${REDIRECT}\n` +
      'as an authorised redirect URI, then set both values in .env.',
  );
  process.exit(1);
}

const auth = new google.auth.OAuth2(clientId, clientSecret, REDIRECT);

const url = auth.generateAuthUrl({
  access_type: 'offline',
  prompt: 'consent',
  scope: SCOPES,
});

console.log('\n1. Open this URL in your browser and approve access:\n');
console.log(url);
console.log('\n2. Waiting for the redirect on', REDIRECT, '…\n');

const server = http.createServer(async (request, response) => {
  if (!request.url?.startsWith('/oauth2callback')) {
    response.writeHead(404).end();
    return;
  }

  const code = new URL(request.url, REDIRECT).searchParams.get('code');
  if (!code) {
    response.writeHead(400, { 'content-type': 'text/plain' }).end('Missing ?code');
    return;
  }

  try {
    const { tokens } = await auth.getToken(code);
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('StockPilot is connected. You can close this tab.');

    console.log('Refresh token obtained. Add this to .env:\n');
    console.log(`GOOGLE_REFRESH_TOKEN="${tokens.refresh_token ?? ''}"`);
    if (!tokens.refresh_token) {
      console.log('\nNo refresh token returned. Re-run with prompt=consent after removing prior access:');
      console.log('https://myaccount.google.com/permissions');
    }
    console.log('\nThen set GOOGLE_MODE="real" and restart the API.\n');
  } catch (error) {
    response.writeHead(500, { 'content-type': 'text/plain' }).end(String(error));
    console.error('Token exchange failed:', error);
  } finally {
    setTimeout(() => {
      server.close();
      process.exit(0);
    }, 500);
  }
});

server.listen(PORT, () => {
  console.log(`Listening on http://localhost:${PORT}`);
});

setTimeout(() => {
  console.error('\nTimed out after 5 minutes.');
  server.close();
  process.exit(1);
}, 5 * 60 * 1000);
