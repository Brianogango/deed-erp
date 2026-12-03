#!/usr/bin/env bash
# Deploy a branch to the TEST ERP (docs/TEST_ERP.md) on the same server as the
# live ERP, without ever touching the live folder, database or PM2 app.
#
#   sudo deed-erp-test-deploy.sh            # deploys master
#   sudo deed-erp-test-deploy.sh my-branch  # deploys any branch
#
# Small on purpose: builds at low priority with a capped heap and refuses to
# build when the server has too little free memory, so the live ERP is never
# starved. Rolls source/build back automatically if the new build is unhealthy.
set -Eeuo pipefail
set +x
umask 077

APP_DIR="${APP_DIR:-/var/www/deed-erp-test}"
ENV_FILE="${ENV_FILE:-$APP_DIR/.env}"
LIVE_APP_DIR="${LIVE_APP_DIR:-/var/www/deed-erp}"
LIVE_ENV_FILE="${LIVE_ENV_FILE:-$LIVE_APP_DIR/.env}"
LOG="${DEPLOY_LOG:-/var/log/deed-erp-test-deploy.log}"
DEPLOY_REMOTE="${DEPLOY_REMOTE:-origin}"
DEPLOY_BRANCH="${1:-${DEPLOY_BRANCH:-master}}"
HEALTH_URL="${HEALTH_URL:-http://localhost:3001/login}"
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-24}"
HEALTH_INTERVAL="${HEALTH_INTERVAL:-5}"
# 8 GB host shared with the live ERP: a 3 GB build heap, only with 4 GB free.
BUILD_MAX_OLD_SPACE_MB="${BUILD_MAX_OLD_SPACE_MB:-3072}"
MIN_FREE_MB="${MIN_FREE_MB:-4096}"
PM2_APP="deed-erp-test"
PREVIOUS_BUILD_PATH="$APP_DIR/.next-previous"
STAGED_BUILD_PATH="$APP_DIR/.next-staging"

SOURCE_SYNCED=0
BUILD_SWAPPED=0
HAD_PREVIOUS_BUILD=0
PREVIOUS_COMMIT=

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi
[[ $# -le 1 ]] || { printf 'Usage: deed-erp-test-deploy.sh [branch]\n' >&2; exit 1; }
[[ "$DEPLOY_BRANCH" =~ ^[A-Za-z0-9._/-]+$ ]] || { printf 'Invalid branch name\n' >&2; exit 1; }

mkdir -p "$(dirname -- "$LOG")"
touch "$LOG"
chmod 600 "$LOG"
exec > >(
  sed -u -E \
    -e 's#([A-Za-z][A-Za-z0-9+.-]*://[^:/[:space:]@]+):[^@[:space:]]+@#\1:[REDACTED]@#g' \
    -e 's#((DATABASE_URL|PASSWORD|PASS|TOKEN|SECRET|API_KEY)[[:space:]]*=[[:space:]]*)[^[:space:]]+#\1[REDACTED]#Ig' |
    tee -a "$LOG"
) 2>&1

log() { printf '%s\n' "$*"; }
env_value() { # env_value FILE KEY → the value, quotes removed
  sed -n -E "s/^[[:space:]]*$2[[:space:]]*=[[:space:]]*//p" "$1" | tail -1 | sed -E 's/^["'\'']|["'\'']$//g'
}

deploy_failed() {
  local status="$1" line="$2"
  trap - ERR
  set +e
  log "TEST DEPLOY FAILED at line $line (status $status)"
  if [[ "$SOURCE_SYNCED" == 1 && -n "$PREVIOUS_COMMIT" ]]; then
    log "--- Restoring previous source commit $PREVIOUS_COMMIT"
    git reset --hard "$PREVIOUS_COMMIT"
    if [[ "$BUILD_SWAPPED" == 1 ]]; then
      rm -rf -- "$APP_DIR/.next"
      [[ "$HAD_PREVIOUS_BUILD" == 1 && -d "$PREVIOUS_BUILD_PATH" ]] && mv -- "$PREVIOUS_BUILD_PATH" "$APP_DIR/.next"
    fi
    rm -rf -- "$STAGED_BUILD_PATH"
    if [[ -d "$APP_DIR/.next" ]]; then
      pm2 startOrReload ecosystem.test.config.js --update-env && pm2 save \
        && log "ROLLBACK OK: previous test build restarted" \
        || log "ROLLBACK ERROR: restored on disk, PM2 restart failed"
    fi
  fi
  exit "$status"
}
trap 'deploy_failed "$?" "$LINENO"' ERR

# ── Guards: never the live ERP ──────────────────────────────────────────────
for command in git pnpm pm2 curl nice; do
  command -v "$command" >/dev/null 2>&1 || { log "Required command not found: $command"; exit 1; }
done
APP_REAL="$(realpath -m -- "$APP_DIR")"
LIVE_REAL="$(realpath -m -- "$LIVE_APP_DIR")"
[[ "$APP_REAL" != "$LIVE_REAL" ]] || { log "Refusing: APP_DIR is the live ERP folder ($LIVE_APP_DIR)"; exit 1; }
[[ -d "$APP_DIR/.git" || -f "$APP_DIR/.git" ]] || { log "Not a Git worktree: $APP_DIR (see docs/TEST_ERP.md, step 2)"; exit 1; }
[[ -f "$ENV_FILE" ]] || { log "Missing $ENV_FILE (copy .env.test.example and fill it in)"; exit 1; }
[[ "$(env_value "$ENV_FILE" DEED_ENV)" == "test" ]] || { log "Refusing: $ENV_FILE must contain DEED_ENV=test"; exit 1; }
TEST_DB="$(env_value "$ENV_FILE" DATABASE_URL)"
[[ -n "$TEST_DB" ]] || { log "DATABASE_URL is empty in $ENV_FILE"; exit 1; }
[[ "$(printf '%s' "$TEST_DB" | sed -E 's#[?#].*$##; s#^.*/##')" == *test* ]] || {
  log "Refusing: the test database's name must contain \"test\" (e.g. deed_erp_test)"; exit 1; }
if [[ -f "$LIVE_ENV_FILE" ]]; then
  LIVE_DB="$(env_value "$LIVE_ENV_FILE" DATABASE_URL)"
  db_name() { printf '%s' "$1" | sed -E 's#^.*/([^/?]+)(\?.*)?$#\1#'; }
  if [[ -n "$LIVE_DB" && ( "$TEST_DB" == "$LIVE_DB" || "$(db_name "$TEST_DB")" == "$(db_name "$LIVE_DB")" ) ]]; then
    log "Refusing: the test ERP's DATABASE_URL points at the live database"
    exit 1
  fi
fi
[[ "$HEALTH_URL" =~ ^https?://(localhost|127\.0\.0\.1):3001/ ]] || { log "HEALTH_URL must be the test port (3001) on localhost"; exit 1; }

# ── Room to build without starving the live ERP ────────────────────────────
free_mb=$(( $(sed -n 's/^MemAvailable:[[:space:]]*\([0-9]*\) kB/\1/p' /proc/meminfo) / 1024 ))
if (( free_mb < MIN_FREE_MB )); then
  log "Refusing to build: only ${free_mb} MB free, need ${MIN_FREE_MB} MB so the live ERP is not slowed. Try again at a quieter time."
  exit 1
fi
log "Free memory: ${free_mb} MB"

cd "$APP_DIR"
rm -rf -- "$STAGED_BUILD_PATH"
for generated_path in next-env.d.ts tsconfig.json; do
  git restore --source=HEAD --worktree --staged -- "$generated_path" 2>/dev/null || true
done
[[ -z "$(git status --porcelain --untracked-files=normal -- . ':(exclude).next-previous' ':(exclude).next-staging')" ]] || {
  log "Test worktree has local changes; refusing to overwrite them"
  git status --porcelain || true
  exit 1
}
PREVIOUS_COMMIT="$(git rev-parse HEAD)"

log "=== Test deploy of $DEPLOY_BRANCH started $(date -u +%Y-%m-%dT%H:%M:%SZ) ==="
export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o HostName=ssh.github.com -p 443 -o ConnectTimeout=15 -o BatchMode=yes}"
GIT_TERMINAL_PROMPT=0 git fetch "$DEPLOY_REMOTE" "$DEPLOY_BRANCH"
SOURCE_SYNCED=1
git checkout -B "$DEPLOY_BRANCH" "$DEPLOY_REMOTE/$DEPLOY_BRANCH"
git log --oneline -1

log "--- Installing locked dependencies (low priority)"
nice -n 19 pnpm install --frozen-lockfile

log "--- Updating the TEST database schema"
# Disposable test data: bring the schema up to this branch. Refuses changes
# that would drop data (no --accept-data-loss); fix those by hand.
env DATABASE_URL="$TEST_DB" POSTGRES_URL="$TEST_DB" deed_erp_POSTGRES_URL="$TEST_DB" nice -n 19 pnpm exec prisma db push

log "--- Building (low priority, ${BUILD_MAX_OLD_SPACE_MB} MB heap) while the current test build keeps serving"
rm -rf -- "$APP_DIR/.next/types"
IONICE=(); command -v ionice >/dev/null 2>&1 && IONICE=(ionice -c3)
NEXT_DIST_DIR=.next-staging NODE_OPTIONS="--max-old-space-size=${BUILD_MAX_OLD_SPACE_MB}" \
  "${IONICE[@]}" nice -n 19 pnpm build
[[ -d "$STAGED_BUILD_PATH" ]] || { log "Build produced no $STAGED_BUILD_PATH"; deploy_failed 1 "$LINENO"; }
chmod -R u=rwX,go=rX -- "$STAGED_BUILD_PATH"

log "--- Swapping build"
rm -rf -- "$PREVIOUS_BUILD_PATH"
if [[ -d "$APP_DIR/.next" ]]; then
  mv -- "$APP_DIR/.next" "$PREVIOUS_BUILD_PATH"
  HAD_PREVIOUS_BUILD=1
fi
BUILD_SWAPPED=1
mv -- "$STAGED_BUILD_PATH" "$APP_DIR/.next"
[[ -d "$PREVIOUS_BUILD_PATH/static" ]] && cp -an -- "$PREVIOUS_BUILD_PATH/static/." "$APP_DIR/.next/static/" || true

log "--- Reloading $PM2_APP"
pm2 startOrReload ecosystem.test.config.js --update-env
pm2 save

# Orphaned next-server processes of THIS folder only: the live ERP's
# processes run from another folder and are never touched.
alive_pids="$(pm2 jlist | node -e '
  let raw = ""; process.stdin.on("data", c => { raw += c })
  process.stdin.on("end", () => process.stdout.write(JSON.parse(raw || "[]").filter(a => a.name === "'"$PM2_APP"'" && a.pid).map(a => String(a.pid)).join(" ")))
')"
for pid in $(pgrep -f 'next-server \(v' || true); do
  [[ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null)" == "$APP_REAL" ]] || continue
  [[ " $alive_pids " == *" $pid "* ]] && continue
  log "Killing orphaned test next-server pid=$pid"
  kill -9 -- "$pid" || true
done

log "--- Health checking $HEALTH_URL"
code=none
for ((attempt=1; attempt<=HEALTH_ATTEMPTS; attempt++)); do
  code="$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time "$HEALTH_INTERVAL" "$HEALTH_URL" || true)"
  if [[ "$code" == 200 ]]; then
    trap - ERR
    log "Healthy after attempt $attempt (HTTP $code)"
    log "=== Test deploy OK $(date -u +%Y-%m-%dT%H:%M:%SZ) ==="
    exit 0
  fi
  sleep "$HEALTH_INTERVAL"
done
log "Health check failed after $HEALTH_ATTEMPTS attempts (last HTTP code: $code)"
false
