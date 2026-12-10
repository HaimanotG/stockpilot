#!/usr/bin/env bash
#
# Deploy StockPilot to Cloud Run on GCP's Always Free allowance.
#
#   PROJECT_ID=my-project ./scripts/deploy-gcp.sh
#
# Optional:
#   REGION=us-central1        Cloud Run + Scheduler region (use a US free-tier one)
#   TAG=v1                    Image tag (default: timestamp)
#   RUN_DB_SETUP=1            Also `prisma db push` + seed the DATABASE_URL
#   GOOGLE_MODE=demo|auto|real (default: auto)
#
# Prereqs: gcloud CLI, a billing account attached to the project (the free tier
# still requires one), Docker only if you want to build locally instead.
#
# What it does:
#   1. enables Cloud Run, Cloud Build, Artifact Registry, Secret Manager, Scheduler
#   2. syncs secrets from .env into Secret Manager
#   3. builds + deploys the API, then the web console (which needs the API URL)
#   4. creates the two Cloud Scheduler jobs (inside the 3-job free allowance)
#   5. optionally pushes the schema and seeds a remote database

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

: "${PROJECT_ID:?Set PROJECT_ID, e.g. PROJECT_ID=my-project ./scripts/deploy-gcp.sh}"
REGION="${REGION:-us-central1}"
AR_REPO="${AR_REPO:-stockpilot}"
API_SERVICE="${API_SERVICE:-stockpilot-api}"
WEB_SERVICE="${WEB_SERVICE:-stockpilot-web}"
TAG="${TAG:-$(date +%Y%m%d-%H%M%S)}"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"
TZ_NAME="${SCHEDULER_TIMEZONE:-Africa/Addis_Ababa}"

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

command -v gcloud >/dev/null 2>&1 || die "gcloud not found: https://cloud.google.com/sdk/docs/install"
[ -f "$ENV_FILE" ] || die "Missing $ENV_FILE — run: cp .env.example .env"

# Reads KEY=value from .env without sourcing it (values may contain spaces/quotes).
env_value() {
  local key="$1" line
  line="$(grep -E "^[[:space:]]*${key}=" "$ENV_FILE" | tail -n 1 || true)"
  [ -n "$line" ] || return 0
  printf '%s' "${line#*=}" | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

set_env_value() {
  local key="$1" value="$2" line
  line="${key}=\"${value}\""
  if grep -qE "^[[:space:]]*${key}=" "$ENV_FILE"; then
    # BSD and GNU sed both accept -i'' but differ; use a temp file to be safe.
    awk -v k="$key" -v v="$line" '
      BEGIN { done = 0 }
      $0 ~ "^[[:space:]]*" k "=" && !done { print v; done = 1; next }
      { print }
      END { if (!done) print v }
    ' "$ENV_FILE" > "$ENV_FILE.tmp" && mv "$ENV_FILE.tmp" "$ENV_FILE"
  else
    printf '%s\n' "$line" >> "$ENV_FILE"
  fi
}

# --- preflight --------------------------------------------------------------
DB_URL="$(env_value DATABASE_URL)"
[ -n "$DB_URL" ] || die "DATABASE_URL is empty in $ENV_FILE"

if printf '%s' "$DB_URL" | grep -qE '@(localhost|127\.0\.0\.1)'; then
  say "WARNING: DATABASE_URL points at localhost. Cloud Run cannot reach your laptop."
  say "         Set it to a Neon/Supabase URL (GCP has no free Postgres) before seeding."
fi

JWT="$(env_value JWT_SECRET)"
if [ -z "$JWT" ] || printf '%s' "$JWT" | grep -qiE 'dev-only|change-me|development-secret'; then
  JWT="$(openssl rand -hex 32)"
  set_env_value JWT_SECRET "$JWT"
  say "Generated a production JWT_SECRET and wrote it to .env"
fi

say "project=$PROJECT_ID region=$REGION tag=$TAG"
gcloud config set project "$PROJECT_ID" >/dev/null

say "enabling APIs (Cloud Run needs a billing account, even at \$0)"
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  cloudscheduler.googleapis.com

say "ensuring Artifact Registry repo '$AR_REPO'"
if ! gcloud artifacts repositories describe "$AR_REPO" --location="$REGION" >/dev/null 2>&1; then
  gcloud artifacts repositories create "$AR_REPO" \
    --repository-format=docker --location="$REGION" --description="StockPilot images"
fi

REGISTRY="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}"
API_IMAGE="${REGISTRY}/api:${TAG}"
WEB_IMAGE="${REGISTRY}/web:${TAG}"

# --- secrets ----------------------------------------------------------------
SECRET_KEYS=(
  DATABASE_URL
  JWT_SECRET
  GEMINI_API_KEY
  GOOGLE_CLIENT_ID
  GOOGLE_CLIENT_SECRET
  GOOGLE_REFRESH_TOKEN
  TELEGRAM_BOT_TOKEN
  TELEGRAM_WEBHOOK_SECRET
  TELEGRAM_CHAT_ID
  INBOUND_WEBHOOK_SECRET
  SCHEDULER_TOKEN
)

say "syncing secrets from $ENV_FILE (missing keys are skipped)"
SECRET_FLAGS=()
for key in "${SECRET_KEYS[@]}"; do
  value="$(env_value "$key")"
  [ -n "$value" ] || continue
  if gcloud secrets describe "$key" >/dev/null 2>&1; then
    printf '%s' "$value" | gcloud secrets versions add "$key" --data-file=- >/dev/null
  else
    printf '%s' "$value" | gcloud secrets create "$key" --data-file=- --replication-policy=automatic >/dev/null
  fi
  SECRET_FLAGS+=("${key}=${key}:latest")
  printf '    %s\n' "$key"
done
[ ${#SECRET_FLAGS[@]} -gt 0 ] || die "No deployable secrets found in $ENV_FILE"
JOINED_SECRETS="$(IFS=,; echo "${SECRET_FLAGS[*]}")"

# --- API --------------------------------------------------------------------
say "building API image"
gcloud builds submit --config cloudbuild.yaml \
  --substitutions="_DOCKERFILE=Dockerfile.api,_IMAGE=${API_IMAGE}" . >/dev/null

API_ENV_ARRAY=(
  "COOKIE_SECURE=true"
  "SCHEDULER_ENABLED=false"
  "GOOGLE_MODE=${GOOGLE_MODE:-auto}"
  "APP_TIMEZONE=${APP_TIMEZONE:-$TZ_NAME}"
  "SCHEDULER_TIMEZONE=${SCHEDULER_TIMEZONE:-$TZ_NAME}"
  "GEMINI_MODEL=${GEMINI_MODEL:-gemini-2.5-flash}"
)
for key in GOOGLE_SHEET_ID GOOGLE_SHEET_INVENTORY_RANGE GOOGLE_SHEET_SALES_RANGE GOOGLE_CALENDAR_ID; do
  value="$(env_value "$key")"
  if [ -n "$value" ]; then API_ENV_ARRAY+=("${key}=${value}"); fi
done
API_ENV="$(IFS=,; echo "${API_ENV_ARRAY[*]}")"

say "deploying API to Cloud Run"
gcloud run deploy "$API_SERVICE" \
  --image "$API_IMAGE" \
  --region "$REGION" \
  --platform managed \
  --allow-unauthenticated \
  --port 8080 \
  --cpu 1 --memory 512Mi \
  --min-instances 0 --max-instances 4 \
  --timeout 900 \
  --set-secrets "$JOINED_SECRETS" \
  --set-env-vars "$API_ENV" \
  --quiet

API_URL="$(gcloud run services describe "$API_SERVICE" --region "$REGION" --format='value(status.url)')"
[ -n "$API_URL" ] || die "Could not read the Cloud Run URL for $API_SERVICE"
gcloud run services update "$API_SERVICE" --region "$REGION" \
  --update-env-vars "API_PUBLIC_URL=${API_URL}" --quiet >/dev/null

# --- web --------------------------------------------------------------------
say "building web image against ${API_URL}"
gcloud builds submit --config cloudbuild.yaml \
  --substitutions="_DOCKERFILE=Dockerfile.web,_IMAGE=${WEB_IMAGE},_BUILD_ARGS=--build-arg API_INTERNAL_URL=${API_URL}" . >/dev/null

say "deploying web console to Cloud Run"
gcloud run deploy "$WEB_SERVICE" \
  --image "$WEB_IMAGE" \
  --region "$REGION" \
  --platform managed \
  --allow-unauthenticated \
  --port 8080 \
  --cpu 1 --memory 512Mi \
  --min-instances 0 --max-instances 4 \
  --timeout 300 \
  --set-env-vars "API_INTERNAL_URL=${API_URL}" \
  --quiet

WEB_URL="$(gcloud run services describe "$WEB_SERVICE" --region "$REGION" --format='value(status.url)')"
gcloud run services update "$API_SERVICE" --region "$REGION" \
  --update-env-vars "WEB_PUBLIC_URL=${WEB_URL},API_PUBLIC_URL=${API_URL}" --quiet >/dev/null

# --- scheduler --------------------------------------------------------------
TOKEN="$(env_value SCHEDULER_TOKEN)"
if [ -n "$TOKEN" ]; then
  say "creating Cloud Scheduler jobs (2 of the 3 free jobs)"
  make_job() {
    local name="$1" schedule="$2" endpoint="$3"
    if gcloud scheduler jobs describe "$name" --location="$REGION" >/dev/null 2>&1; then
      gcloud scheduler jobs update http "$name" \
        --location "$REGION" --schedule "$schedule" --time-zone "$TZ_NAME" \
        --uri "${API_URL}${endpoint}" --http-method POST \
        --update-headers "x-scheduler-token=${TOKEN}" --quiet
    else
      gcloud scheduler jobs create http "$name" \
        --location "$REGION" --schedule "$schedule" --time-zone "$TZ_NAME" \
        --uri "${API_URL}${endpoint}" --http-method POST \
        --headers "x-scheduler-token=${TOKEN}" --quiet
    fi
  }
  make_job "${API_SERVICE}-daily"    "${SCHEDULER_CRON:-0 7 * * *}" "/api/scheduler/daily-analysis"
  make_job "${API_SERVICE}-followup" "0 9 * * *"                  "/api/scheduler/supplier-followup"
else
  say "SCHEDULER_TOKEN is empty — skipping Cloud Scheduler (in-process cron is disabled on Cloud Run)"
fi

# --- database ---------------------------------------------------------------
if [ "${RUN_DB_SETUP:-0}" = "1" ]; then
  command -v pnpm >/dev/null 2>&1 || die "pnpm not found; install it or drop RUN_DB_SETUP=1"
  say "pushing schema and seeding the remote database"
  DATABASE_URL="$DB_URL" pnpm db:push
  DATABASE_URL="$DB_URL" pnpm db:seed
else
  say "database not touched. To create the schema and demo data run:"
  printf '    DATABASE_URL="<remote url>" pnpm db:push && DATABASE_URL="<remote url>" pnpm db:seed\n'
fi

say "done"
cat <<EOF

  Console: ${WEB_URL}
  API:     ${API_URL}/api/health
  Login:   $(env_value SEED_OWNER_EMAIL) (password from SEED_OWNER_PASSWORD in .env)

  Notes
  - Set SCHEDULER_ENABLED=false is already applied: Cloud Scheduler is the trigger.
  - Google OAuth: connect locally, then copy the resulting GOOGLE_REFRESH_TOKEN
    into Secret Manager and redeploy (Cloud Run's disk is ephemeral).
  - Keep Artifact Registry under 0.5 GB by adding a cleanup policy (see README).
EOF
