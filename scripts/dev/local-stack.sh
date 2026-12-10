#!/usr/bin/env bash
# Runs OpenBowl on this machine with no Postgres installed.
# Usage: OPENBOWL_SLOT=<0-7> scripts/dev/local-stack.sh <command> [args]
# See docs/LOCAL_STACK.md.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
slot="${OPENBOWL_SLOT:-0}"
if ! [[ "$slot" =~ ^[0-7]$ ]]; then
  echo "OPENBOWL_SLOT must be a number from 0 to 7" >&2
  exit 2
fi

db_port=$((55432 + slot))
api_port=$((4100 + slot))
web_port=$((4600 + slot))
web_out="${OPENBOWL_WEB_OUT:-$repo/.artifacts/local-web-$slot}"
database_url="postgresql://biteiq:biteiq@127.0.0.1:$db_port/biteiq_test"

api_env() {
  export NODE_ENV=development
  export HOST=127.0.0.1
  export PORT="$api_port"
  export DATABASE_URL="$database_url"
  export AUTH_SECRET="local-stack-secret-not-for-production"
  export APP_URL="http://127.0.0.1:$web_port"
  export CLIENT_ORIGINS="http://127.0.0.1:$web_port"
}

command="${1:-help}"
shift || true

case "$command" in
  install)
    npm install --prefix "$repo/scripts/dev" --no-audit --no-fund
    ;;
  db)
    exec node "$repo/scripts/dev/pglite-server.mjs" "$db_port"
    ;;
  migrate)
    cd "$repo/server"
    TEST_DATABASE_URL="$database_url" exec npx tsx tests/integration/setup.ts
    ;;
  test-integration)
    cd "$repo/server"
    TEST_DATABASE_URL="$database_url" exec npm run test:integration -- "$@"
    ;;
  api)
    api_env
    cd "$repo/server"
    exec npx tsx src/index.ts
    ;;
  account)
    api_env
    cd "$repo/server"
    exec npx tsx "$repo/scripts/dev/create-account.mts" "$@"
    ;;
  web-build)
    cd "$repo"
    EXPO_PUBLIC_API_URL="http://127.0.0.1:$web_port/api" npx expo export --clear --platform web --output-dir "$web_out"
    ;;
  web)
    exec node "$repo/scripts/dev/serve-web.cjs" "$web_out" "$web_port" "$api_port"
    ;;
  ports)
    echo "slot=$slot db=$db_port api=$api_port web=http://127.0.0.1:$web_port"
    ;;
  *)
    echo "Commands: install, db, migrate, test-integration, api, account <email> <name>, web-build, web, ports" >&2
    exit 2
    ;;
esac
