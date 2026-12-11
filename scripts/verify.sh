#!/usr/bin/env bash
# Verification gate for StockPilot.
#
# The agent (human or model) uses this instead of prose-based self-review:
# if this exits 0, the phase's contract holds. Fast mode is the inner loop;
# full mode runs before a phase is declared done.
#
#   ./scripts/verify.sh fast    core tests + API typecheck   (~15s)
#   ./scripts/verify.sh full    fast + web build + eval      (~2min)
#
set -euo pipefail

cd "$(dirname "$0")/.."
MODE="${1:-fast}"

say() { printf '\n\033[1m▸ %s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$1" >&2; exit 1; }

say "core: build"
pnpm --filter @stockpilot/core build >/dev/null || fail "core build"

say "core: unit + property tests"
pnpm --filter @stockpilot/core test || fail "core tests"

say "agent: build"
pnpm --filter @stockpilot/agent build >/dev/null || fail "agent build"

say "agent: runtime tests"
pnpm --filter @stockpilot/agent test || fail "agent tests"

say "api: typecheck/build"
pnpm --filter @stockpilot/api build >/dev/null || fail "api build"

say "web: typecheck"
pnpm --filter @stockpilot/web typecheck >/dev/null || fail "web typecheck"

if [ "$MODE" = "full" ]; then
  say "web: build"
  pnpm --filter @stockpilot/web build >/dev/null || fail "web build"

  if node -e "process.exit(require('./package.json').scripts?.eval ? 0 : 1)" 2>/dev/null; then
    say "eval: deterministic suite against the fake planner"
    pnpm eval || fail "eval suite"
  else
    printf '\033[33m• eval script not present yet — skipped\033[0m\n'
  fi

  say "db: schema drift check"
  pnpm --filter @stockpilot/api exec dotenv -e ../../.env -- prisma validate >/dev/null || fail "prisma schema invalid"
  # Prisma 7 removed --from-schema-datasource / --to-schema-datamodel.
  pnpm --filter @stockpilot/api exec dotenv -e ../../.env -- prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code >/dev/null 2>&1 || fail "database schema drifted from prisma/schema.prisma (run: pnpm db:push)"
fi

printf '\n\033[32m✓ %s gate passed\033[0m\n' "$MODE"
