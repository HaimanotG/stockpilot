#!/usr/bin/env node
/**
 * StockPilot smoke test against a running stack.
 *
 *   pnpm dev                 # in another terminal
 *   pnpm smoke               # read-only: health, API, 13 screens
 *   pnpm smoke:full          # + analyse → approve → inbox apply (MUTATES the demo DB)
 *
 * `--full` writes stock, POs and inbound rows. Run `pnpm db:seed` afterwards to
 * restore the deterministic starting point before a demo.
 *
 * Env overrides: API_URL, WEB_URL, SEED_OWNER_EMAIL, SEED_OWNER_PASSWORD.
 */

const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WEB = (process.env.WEB_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const EMAIL = process.env.SEED_OWNER_EMAIL ?? 'owner@northwindmart.com';
const PASSWORD = process.env.SEED_OWNER_PASSWORD ?? 'demo1234';
const FULL = process.argv.includes('--full');

let passed = 0;
let failed = 0;
let cookie = '';

const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;

function ok(label, detail = '') {
  passed += 1;
  console.log(`  ${green('✓')} ${label}${detail ? ` ${dim(detail)}` : ''}`);
}

function bad(label, detail = '') {
  failed += 1;
  console.log(`  ${red('✗')} ${label}${detail ? ` ${red(detail)}` : ''}`);
}

function check(label, condition, detail = '') {
  if (condition) ok(label, detail);
  else bad(label, detail);
  return condition;
}

async function req(path, { method = 'GET', body, base = API, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth && cookie) headers.cookie = cookie;
  let response;
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
  } catch (error) {
    return { status: 0, json: null, error: error.message };
  }
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* HTML or empty */
  }
  return { status: response.status, json, text };
}

function section(title) {
  console.log(`\n${bold(`▸ ${title}`)}`);
}

const API_READS = [
  ['dashboard', '/api/dashboard'],
  ['integrations', '/api/integrations'],
  ['agent status', '/api/agent/status'],
  ['telegram status', '/api/telegram/status'],
  ['policy', '/api/policy'],
  ['approvals', '/api/approvals'],
  ['inbox', '/api/agent/inbox'],
  ['agent runs', '/api/agent/runs'],
  ['reports', '/api/reports'],
  ['suppliers', '/api/suppliers'],
  ['inventory', '/api/inventory?limit=1'],
  ['receiving orders', '/api/receiving/orders'],
  ['budget', '/api/analysis/budget?budget=50000'],
];

const SCREENS = [
  'dashboard',
  'inventory',
  'purchase-orders',
  'suppliers',
  'approvals',
  'agent',
  'reports',
  'settings',
  'receiving',
  'inbox',
  'copilot',
  'policy',
  'telegram',
];

async function main() {
  console.log(bold(`StockPilot smoke test — ${FULL ? 'full (writes data)' : 'read-only'}`));
  console.log(dim(`API ${API} · WEB ${WEB}`));

  section('Health');
  const health = await req('/api/health', { auth: false });
  if (!check('API reachable', health.status === 200, `HTTP ${health.status}${health.error ? ` (${health.error})` : ''}`)) {
    console.log(red('\nStart the stack first: pnpm dev'));
    return;
  }
  check('database up', health.json?.database === 'up', `database=${health.json?.database}`);
  const ai = health.json?.ai;
  const google = health.json?.google;
  console.log(`  ${dim(`ai=${ai} · google=${google} ${ai === 'template' ? '(set GEMINI_API_KEY for live prose)' : ''}`)}`);

  section('Login');
  const login = await req('/api/auth/login', { method: 'POST', body: { email: EMAIL, password: PASSWORD }, auth: false });
  if (!check('owner login', login.status === 201 || login.status === 200, `HTTP ${login.status}`)) {
    console.log(red('\nCheck SEED_OWNER_EMAIL / SEED_OWNER_PASSWORD and run pnpm db:seed.'));
    return;
  }
  check('cookie issued', Boolean(cookie), cookie ? 'sp_token' : 'no set-cookie');
  check('authenticated', login.json?.user?.email === EMAIL, login.json?.user?.email ?? '');

  section('API read endpoints');
  for (const [label, path] of API_READS) {
    const result = await req(path);
    check(label, result.status === 200, `HTTP ${result.status}`);
  }

  const dashboard = await req('/api/dashboard');
  if (dashboard.json?.summary) {
    const s = dashboard.json.summary;
    console.log(
      `  ${dim(
        `${s.skuCount} SKUs · ${s.criticalCount} critical / ${s.highCount} high / ${s.mediumCount} medium · capital ${s.capitalRequired}`,
      )}`,
    );
    check('500 SKUs seeded', s.skuCount === 500, `skuCount=${s.skuCount}`);
    check('risk counts present', s.criticalCount > 0, `critical=${s.criticalCount}`);
  }

  section('Web screens (authenticated)');
  for (const page of SCREENS) {
    // Next middleware redirects (307) to /login without the sp_token cookie.
    const result = await req(`/${page}`, { base: WEB });
    check(`/${page}`, result.status === 200, `HTTP ${result.status}`);
  }

  if (FULL) {
    section('Agent run → approval');
    const run = await req('/api/agent/analyze', { method: 'POST', body: {} });
    check('analysis completed', run.status === 201 || run.status === 200, `HTTP ${run.status}`);
    check('run waits for approval', run.json?.status === 'WAITING_APPROVAL', `status=${run.json?.status}`);
    const approvalId = run.json?.stats?.approvalId;
    check('approval created', Boolean(approvalId), approvalId ?? 'none');
    if (approvalId) {
      const approve = await req(`/api/approvals/${approvalId}/approve`, { method: 'POST', body: {} });
      check('batch approved', approve.status === 201 || approve.status === 200, `HTTP ${approve.status}`);
      const again = await req(`/api/approvals/${approvalId}/approve`, { method: 'POST', body: {} });
      check('second approve blocked (atomic)', again.status === 400, `HTTP ${again.status}`);
    }

    section('Telegram (demo mode unless a bot token is set)');
    const brief = await req('/api/telegram/brief', { method: 'POST', body: {} });
    check('brief composed', brief.status === 201 || brief.status === 200, `HTTP ${brief.status}`);
    console.log(`  ${dim(`mode=${brief.json?.mode} · delivered=${brief.json?.delivered}`)}`);

    section('Inbound triage');
    const sim = await req('/api/agent/inbox/simulate', { method: 'POST', body: { persona: 'DELAY' } });
    check('delay simulated', sim.status === 201 || sim.status === 200, `HTTP ${sim.status}`);
    check('classified DELAY', sim.json?.classification?.intent === 'DELAY', sim.json?.classification?.intent ?? '');
    const inboundId = sim.json?.inboundId;
    check('inbound persisted', Boolean(inboundId), inboundId ?? 'none');
    if (inboundId) {
      const apply = await req(`/api/agent/inbox/${inboundId}/apply`, { method: 'POST', body: {} });
      check('safe apply moved the ETA', apply.json?.applied === true, `applied=${apply.json?.applied}`);
    }

    section('Copilot grounding');
    const copilot = await req('/api/agent/copilot', { method: 'POST', body: { text: 'Which SKUs are about to stock out?' } });
    check('copilot answered', copilot.status === 201 || copilot.status === 200, `HTTP ${copilot.status}`);
    check('answer is grounded', copilot.json?.verified === true, `verified=${copilot.json?.verified}`);
  }

  console.log(`\n${bold('Result')}: ${green(`${passed} passed`)}${failed ? `, ${red(`${failed} failed`)}` : ''}`);
  if (failed) process.exitCode = 1;

  if (FULL) {
    console.log(
      `\n${bold('The demo database has changed.')} Restore the starting point before a demo:\n  ${dim('pnpm db:seed')}`,
    );
  } else {
    console.log(`\n${dim('Run pnpm smoke:full to exercise analyse → approve → inbox apply (it writes data).')}`);
  }
}

main().catch((error) => {
  console.error(red(`smoke test crashed: ${error.stack ?? error.message}`));
  process.exitCode = 1;
});
