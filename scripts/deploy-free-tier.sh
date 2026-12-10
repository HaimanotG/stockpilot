#!/usr/bin/env bash
#
# StockPilot on free, no-card tiers: Neon (database) + Render (API) + Vercel (web).
#
# This script does the part that needs your machine: push the Prisma schema to
# the remote database, seed the demo data, and print the Render/Vercel values.
# The two deploys themselves happen in their dashboards (see
# docs/DEPLOY-FREE-TIER.md).
#
#   DATABASE_URL="postgresql://...neon.tech/neondb?sslmode=require" \
#     ./scripts/deploy-free-tier.sh
#
# If DATABASE_URL is not exported, it is read from .env. Set FORCE=1 to skip the
# confirmation prompt.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

ENV_FILE="${ENV_FILE:-$ROOT/.env}"

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

# Reads KEY=value from .env without sourcing it (values may contain spaces/quotes).
env_value() {
  local key="$1" line
  line="$(grep -E "^[[:space:]]*${key}=" "$ENV_FILE" 2>/dev/null | tail -n 1 || true)"
  [ -n "$line" ] || return 0
  printf '%s' "${line#*=}" | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

# Hides the password in a connection string before printing it.
redact() {
  printf '%s' "$1" | sed -E 's#(://[^:]+:)[^@]+@#\1***@#'
}

DB_URL="${DATABASE_URL:-$(env_value DATABASE_URL)}"
[ -n "$DB_URL" ] || die "Set DATABASE_URL to your Neon/Supabase connection string."
case "$DB_URL" in
  *localhost*|*127.0.0.1*|*@0.0.0.0*)
    die "DATABASE_URL points at localhost; use the remote Postgres URL from Neon or Supabase." ;;
esac

command -v pnpm >/dev/null 2>&1 || die "pnpm not found: https://pnpm.io/installation"

if [ "${FORCE:-0}" != "1" ] && [ -t 0 ]; then
  say "This pushes the schema and seeds demo data into:"
  printf '    %s\n' "$(redact "$DB_URL")"
  printf '\nContinue? [y/N] '
  read -r answer
  case "$answer" in y|Y|yes|YES) ;; *) die "Aborted." ;; esac
fi

say "pushing Prisma schema"
DATABASE_URL="$DB_URL" pnpm db:push

say "seeding demo data"
DATABASE_URL="$DB_URL" pnpm db:seed

say "database ready"
cat <<EOF
Next steps — full runbook: docs/DEPLOY-FREE-TIER.md

  Render (API, free plan, no card)
    1. New > Blueprint > pick this repo. render.yaml is detected.
    2. Fill the prompted values: DATABASE_URL (the same string as above),
       WEB_PUBLIC_URL (your Vercel URL — set it after step 3), GEMINI_API_KEY.
    3. Deploy, then copy the service URL: https://<service>.onrender.com

  Vercel (web, Hobby plan, no card)
    1. Add New > Project > this repo.
    2. Root Directory: apps/web    (framework is detected as Next.js)
    3. Environment variable, Production + Preview:
         API_INTERNAL_URL=https://<service>.onrender.com
    4. Deploy. Then put the production domain back into Render's WEB_PUBLIC_URL.

  Login:  $(env_value SEED_OWNER_EMAIL) / $(env_value SEED_OWNER_PASSWORD)
  Health: https://<service>.onrender.com/api/health

  Note: the web image bakes API_INTERNAL_URL at build time, so after changing
  it in Vercel you must redeploy (Deployments > Redeploy).
EOF
