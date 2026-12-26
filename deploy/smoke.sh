#!/usr/bin/env bash
# Run after docker build -t ourss:smoke .; uses disposable project and volumes.
set -euo pipefail
ROOT=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
TEMP=$(mktemp -d)
export COMPOSE_PROJECT_NAME="ourss-smoke-$$"
export OURSS_IMAGE=${OURSS_TEST_IMAGE:-ourss:smoke}
export PORT=${OURSS_TEST_PORT:-3199}
export JWT_SECRET=smoke-only-secret-not-for-production-123456789
export BASE_URL="http://localhost:$PORT"
export DIGEST_ENABLED=false
export FEATURES=social,export
cp "$ROOT/docker-compose.yml" "$TEMP/"
mkdir -p "$TEMP/deploy"
cp "$ROOT/deploy/ourss" "$TEMP/deploy/ourss"
cd "$TEMP"
cleanup() { docker compose down -v --remove-orphans >/dev/null 2>&1 || true; }
trap cleanup EXIT
./deploy/ourss init "$BASE_URL" "$OURSS_IMAGE"
docker compose up -d --no-build --wait --wait-timeout 180
curl --fail --silent "$BASE_URL/readyz" >/dev/null
curl --fail --silent "$BASE_URL/api/instance" >/dev/null
curl --fail --silent "$BASE_URL/" | grep -q '<html'
test "$(docker compose exec -T app id -u)" != 0
python3 "$ROOT/deploy/test-bootstrap.py"
docker compose exec -T app sh -c 'echo before-backup > backend/uploads/smoke.txt'
./deploy/ourss backup
backup_dir=$(find "$TEMP/backups" -mindepth 1 -maxdepth 1 -type d | head -1)
docker compose exec -T app sh -c 'echo after-backup > backend/uploads/smoke.txt'
./deploy/ourss restore "$backup_dir" --replace-current-data
test "$(docker compose exec -T app cat backend/uploads/smoke.txt)" = before-backup
docker compose restart app
docker compose up -d --no-build --wait --wait-timeout 180
test "$(docker compose exec -T app cat backend/uploads/smoke.txt)" = before-backup
curl --fail --silent "$BASE_URL/readyz" >/dev/null
echo 'PASS: fresh migrations, ready database, web assets, nonroot runtime, backup/restore, restart persistence.'
