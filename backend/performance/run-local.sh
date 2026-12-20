#!/usr/bin/env bash
# The k6 "Log Aktivitas" load test on this machine (docs/perf/audit-logs-load-testing.md), the same
# steps .github/workflows/audit-logs-performance.yml runs in CI:
#   fresh disposable Postgres 17 container -> migrations -> seed -> built backend (DEV_AUTH off)
#   -> real Super Admin sessions -> k6 -> reports.
#
# Needs Docker and a built backend (npm ci && npx prisma generate && npm run build). k6 runs from
# $K6_BIN if set, else from the pinned grafana/k6 image. Each invocation creates its own Postgres
# container: the audit log is append-only, so a dataset is never reused or cleaned, only thrown away.
#
# Container safety: the script never removes a container it did not create. It names its container
# uniquely (tofly-k6-db-<time>-<pid>), or uses DB_CONTAINER if given and refuses to start when that
# name is already taken. It records the id `docker create` returned and, at exit, removes only that
# id (unless KEEP_DB=true, which leaves it running and prints its name).
#
#   cd backend
#   ROWS=100000 PROFILE=full RUNS=3 bash performance/run-local.sh
#
# Settings (environment): ROWS (100000), CREATORS (2000), PROFILE (full | pr), RUNS (1),
# ENFORCE_PERF (false), DB_POOL (5), PORT (3101), DB_PORT (15434), OUT (performance/results),
# DB_CONTAINER (unique per run), KEEP_DB (false: this run's container is removed at the end),
# PG_STAT (false: true loads
# pg_stat_statements and saves the top statements of each run beside its report).
set -euo pipefail

K6_VERSION=2.4.0
ROWS=${ROWS:-100000}
CREATORS=${CREATORS:-2000}
PROFILE=${PROFILE:-full}
RUNS=${RUNS:-1}
ENFORCE_PERF=${ENFORCE_PERF:-false}
DB_POOL=${DB_POOL:-5}
PORT=${PORT:-3101}
DB_PORT=${DB_PORT:-15434}
OUT=${OUT:-performance/results}
CONTAINER=${DB_CONTAINER:-tofly-k6-db-$(date +%Y%m%d%H%M%S)-$$}
PG_STAT=${PG_STAT:-false}
PG_ARGS=()
[ "$PG_STAT" = "true" ] && PG_ARGS=(-c shared_preload_libraries=pg_stat_statements -c track_io_timing=on)

cd "$(dirname "$0")/.."
[ -f dist/main.js ] || { echo "build the backend first (npm run build)"; exit 1; }

SECRETS_DIR="$(mktemp -d)"
SESSIONS_FILE="$SECRETS_DIR/k6-sessions.json"
BACKEND_PID=""
# The id of the container THIS run created; empty until `docker create` succeeds. Cleanup touches
# nothing else, so a container that was already there can never be removed.
CREATED_CONTAINER_ID=""
cleanup() {
  [ -n "$BACKEND_PID" ] && kill "$BACKEND_PID" 2>/dev/null || true
  rm -rf "$SECRETS_DIR"
  if [ -n "$CREATED_CONTAINER_ID" ]; then
    if [ "${KEEP_DB:-false}" = "true" ]; then
      echo "== KEEP_DB=true: kept container $CONTAINER (remove it with: docker rm -f $CONTAINER)"
    else
      docker rm -f "$CREATED_CONTAINER_ID" >/dev/null 2>&1 || true
    fi
  fi
}
trap cleanup EXIT

psql_perf() { docker exec -i "$CREATED_CONTAINER_ID" psql -U postgres -d tofly_perf -X -q -v ON_ERROR_STOP=1 "$@"; }

echo "== disposable database $CONTAINER ($ROWS rows, $CREATORS creators)"
if docker container inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "refusing to start: a container named $CONTAINER already exists and this run did not create it"
  exit 1
fi
CREATED_CONTAINER_ID="$(docker create --name "$CONTAINER" --label tofly.k6.run="$CONTAINER" \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=tofly_perf \
  -p "127.0.0.1:$DB_PORT:5432" postgres:17 "${PG_ARGS[@]}")"
docker start "$CREATED_CONTAINER_ID" >/dev/null
until docker exec "$CREATED_CONTAINER_ID" pg_isready -U postgres -d tofly_perf -q; do sleep 1; done
sleep 2 # the entrypoint restarts the server once after init

MIGRATOR_DB_URL="postgresql://postgres:postgres@127.0.0.1:$DB_PORT/tofly_perf"
APP_DB_URL="postgresql://tofly_app:tofly_app@127.0.0.1:$DB_PORT/tofly_perf?connection_limit=$DB_POOL"
psql_perf < prisma/ops/bootstrap-roles.sql
psql_perf -c "create role tofly_app login password 'tofly_app'" -c "grant anon, authenticated to tofly_app"
DATABASE_URL="$MIGRATOR_DB_URL" DIRECT_URL="$MIGRATOR_DB_URL" npx prisma migrate deploy >/dev/null
psql_perf -v app_role=tofly_app < prisma/ops/hand-off-ownership.sql
psql_perf -v rows="$ROWS" -v creators="$CREATORS" < performance/seed-audit-logs.sql
[ "$PG_STAT" = "true" ] && psql_perf -c "create extension if not exists pg_stat_statements"

echo "== backend on :$PORT (DEV_AUTH_ENABLED=false, pool $DB_POOL)"
mkdir -p "$OUT"
(
  # No .env is read for these: explicit values win over backend/.env in ConfigModule.
  export DATABASE_URL="$APP_DB_URL" DIRECT_URL="$APP_DB_URL" PORT="$PORT"
  export DEV_AUTH_ENABLED=false NODE_ENV=test SENTRY_DSN= LOCAL_STORAGE_DIR="$SECRETS_DIR/storage"
  exec node dist/main.js
) > "$OUT/backend-$ROWS.log" 2>&1 &
BACKEND_PID=$!
for i in $(seq 1 60); do
  curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1 && break
  [ "$i" = 60 ] && { echo "backend never became healthy"; tail -30 "$OUT/backend-$ROWS.log"; exit 1; }
  sleep 1
done

for run in $(seq 1 "$RUNS"); do
  echo "== sessions + k6 run $run/$RUNS ($PROFILE)"
  # Fresh sessions per run, so no run inherits another's idle-expiry updates.
  DATABASE_URL="$APP_DB_URL" DIRECT_URL="$APP_DB_URL" DEV_AUTH_ENABLED=false NODE_ENV=test \
    SESSION_COUNT=30 SESSIONS_FILE="$SESSIONS_FILE" node performance/create-load-test-sessions.mjs

  LABEL="${PROFILE}-${ROWS}-run${run}"
  [ "$PG_STAT" = "true" ] && psql_perf -c "select pg_stat_statements_reset()" >/dev/null
  K6_ENV=(-e BASE_URL="http://127.0.0.1:$PORT" -e SESSIONS_FILE="$SESSIONS_FILE"
    -e SEED_ROWS="$ROWS" -e SEED_CREATORS="$CREATORS" -e PROFILE="$PROFILE"
    -e ENFORCE_PERF="$ENFORCE_PERF" -e REPORT_DIR="$OUT" -e REPORT_LABEL="$LABEL"
    -e K6_VERSION="$K6_VERSION" -e DB_POOL="$DB_POOL"
    -e GIT_SHA="$(git rev-parse --short HEAD)" -e TEST_ENV="local: $(uname -s), Docker postgres:17")
  if [ -n "${K6_BIN:-}" ]; then
    "$K6_BIN" run --quiet "${K6_ENV[@]}" performance/audit-logs.k6.js
  else
    # The container reaches the host's backend; the sessions file and report dir are mounted.
    docker run --rm -i --add-host host.docker.internal:host-gateway \
      -v "$PWD/performance:/perf" -v "$SECRETS_DIR:/secrets:ro" -v "$PWD/$OUT:/out" \
      "grafana/k6:$K6_VERSION" run --quiet "${K6_ENV[@]}" \
      -e BASE_URL="http://host.docker.internal:$PORT" -e SESSIONS_FILE=/secrets/k6-sessions.json \
      -e REPORT_DIR=/out /perf/audit-logs.k6.js
  fi
  if [ "$PG_STAT" = "true" ]; then
    # Where the database time went during the run, by statement shape (the app role's only).
    psql_perf -c "select calls, round(total_exec_time::numeric) as total_ms,
        round(mean_exec_time::numeric, 2) as mean_ms, round(max_exec_time::numeric, 1) as max_ms,
        shared_blks_hit + shared_blks_read as blocks, left(regexp_replace(query, '\s+', ' ', 'g'), 400) as query
      from pg_stat_statements where userid = 'tofly_app'::regrole order by total_exec_time desc limit 12" \
      > "$OUT/$LABEL.pg_stat_statements.txt"
  fi
done
echo "== reports in $OUT"
