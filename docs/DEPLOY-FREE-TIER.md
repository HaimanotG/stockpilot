# Deploy free, without a credit card

Vercel (web console) + Render (API) + Neon (Postgres). Nothing here asks for a
card. This is the path to use when Cloud Run is blocked at signup.

```
Browser ──> Vercel (Next.js, apps/web)
                 │  /api/backend/* rewrite (baked at build time)
                 ▼
            Render (NestJS API, Dockerfile.api) ──> Neon (Postgres 16)
```

The application code is unchanged. `Dockerfile.api` and the `/api/backend`
rewrite were already provider-agnostic; the only price is that both pieces sleep
when idle.

| Piece | Host | Free allowance (verify at provisioning) |
| --- | --- | --- |
| Web console | Vercel Hobby | 100 GB bandwidth, serverless functions |
| API | Render free web service | 512 MB, 750 instance-hours/month, sleeps after 15 min idle |
| Postgres | Neon free | ~0.5 GB storage, autosuspend |
| Scheduler | in-process cron | runs whenever the API is awake |

> Vercel Hobby is for personal, non-commercial projects. If this becomes a
> commercial product, either move the console to Render as well (a second free
> web service, same `Dockerfile.web`) or upgrade Vercel.

---

## 1. Database (Neon)

1. Create a project at [neon.tech](https://neon.tech) — no card.
2. Copy the **direct** connection string (the host *without* `-pooler`), which
   looks like:

   ```
   postgresql://user:password@ep-cool-name-123456.us-east-2.aws.neon.tech/neondb?sslmode=require
   ```

   One Render instance opens at most 10 connections, so the direct endpoint is
   fine. Use the pooled (`-pooler`) string only if you raise the instance count.
3. Push the schema and seed the demo data from your machine:

   ```bash
   DATABASE_URL="postgresql://...neon.tech/neondb?sslmode=require" pnpm deploy:free
   ```

   That is `scripts/deploy-free-tier.sh`: it refuses localhost URLs, runs
   `prisma db push`, seeds, and prints the Render/Vercel checklist.

## 2. API (Render)

1. Render Dashboard → **New → Blueprint** → pick this repository. `render.yaml`
   is detected and creates `stockpilot-api` on the free plan.
2. Fill the prompted values:
   - `DATABASE_URL` — the Neon string from step 1
   - `WEB_PUBLIC_URL` — your Vercel URL; a placeholder is fine until step 3
   - `GEMINI_API_KEY` — optional; leave empty to run in template mode
3. Deploy. The first Docker build takes several minutes. When it is live, the
   service URL is `https://<service>.onrender.com`, and
   `https://<service>.onrender.com/api/health` should return `"status":"ok"`.

`API_PUBLIC_URL` is not needed: the API falls back to `RENDER_EXTERNAL_URL`,
which Render injects, so the Google OAuth callback is correct automatically.

## 3. Web console (Vercel)

1. Vercel → **Add New → Project** → import this repository.
2. **Root Directory: `apps/web`.** Vercel detects the pnpm workspace root above
   it and installs there. Leave the framework as Next.js.
3. Environment variable (Production **and** Preview):

   ```
   API_INTERNAL_URL=https://<service>.onrender.com
   ```

4. Deploy.

The rewrite target is baked into the build output (`next.config.ts`), so this
variable must exist **before** the first build. If you change it later, trigger a
redeploy — saving the variable alone does not rebuild.

## 4. Close the loop

Put the Vercel production domain into Render's `WEB_PUBLIC_URL` and save (Render
restarts the service). This drives CORS, the Google OAuth redirect back to
`/settings`, and the "Open console" links in Telegram messages.

## 5. Verify

```bash
API_URL=https://<service>.onrender.com \
WEB_URL=https://<app>.vercel.app \
  pnpm smoke
```

Log in with `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` (defaults in
`.env.example`: `owner@northwindmart.com` / `demo1234` — change them for anything
public).

---

## What behaves differently here

- **Everything sleeps.** Render free instances stop after 15 minutes of no
  traffic; the next request takes ~30–60 s to wake. Neon also suspends its
  compute, which adds a second or two. Expect a slow first page load.
- **The in-process cron is the scheduler.** `SCHEDULER_ENABLED=true` is set in
  `render.yaml`. If the API is asleep at 07:00 `Africa/Addis_Ababa`, that day's
  analysis is skipped. Keep it awake (below) or drive the endpoints externally.
- **750 instance-hours/month** is shared across free services. One always-awake
  service uses ~730 h, so keep-warm leaves no room for a second free service.
- **Google OAuth can't persist a refresh token.** The container disk is
  ephemeral; connect locally, then set `GOOGLE_REFRESH_TOKEN` in Render instead
  of using the in-console connect button.
- **Telegram polling competes with sleep.** A sleeping instance cannot poll.
  Register a webhook instead — the inbound request wakes Render:

  ```bash
  curl "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
    -d "url=https://<service>.onrender.com/api/telegram/webhook" \
    -d "secret_token=${TELEGRAM_WEBHOOK_SECRET}"
  ```

  Polling pauses automatically once a webhook is registered.

## Keeping the API warm

Create a free monitor at [cron-job.org](https://cron-job.org) (no card) that GETs
`https://<service>.onrender.com/api/health` every 10 minutes. That keeps the cron
firing and hides cold starts from visitors.

If you would rather keep the API asleep, set `SCHEDULER_ENABLED=false` and have
the external scheduler POST the token-guarded endpoints instead:

```
POST https://<service>.onrender.com/api/scheduler/daily-analysis
POST https://<service>.onrender.com/api/scheduler/supplier-followup
Header: x-scheduler-token: <SCHEDULER_TOKEN from Render>
```

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `prisma db push` fails with `P1001` | Wrong host or the Neon project is suspended; wake it in the Neon console. |
| Driver error mentioning `channel_binding` | Remove `&channel_binding=require` from the connection string; node-postgres does not support it. |
| Login redirects, then `401` | `WEB_PUBLIC_URL` on Render does not match the Vercel domain exactly (scheme included). |
| Every `/api/backend/*` call 502s | `API_INTERNAL_URL` was missing at build time. Set it and redeploy on Vercel. |
| Health is `degraded`, database `down` | `DATABASE_URL` is not set on Render, or it points at `localhost`. |
| First request hangs ~60 s | Render cold start; expected on the free plan. Add the warm-up ping. |
| Health check fails after build | The API did not bind port 8080. Do not override `PORT` on Render. |
| `EADDRINUSE` locally | `API_PORT` and `PORT` are both set; unset one. |
