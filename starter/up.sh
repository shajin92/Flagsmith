#!/usr/bin/env sh
# One command: start self-hosted Flagsmith with Experimentation and bootstrap it. Writes ./.env.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
url="${FLAGSMITH_API_URL:-http://localhost:8000}"

docker compose -p flagsmith -f "$here/docker-compose.yml" up -d
printf 'Waiting for Flagsmith at %s' "$url"
i=0
until [ "$(curl -s -o /dev/null -w '%{http_code}' "$url/health")" = 200 ]; do
  i=$((i + 1))
  [ "$i" -gt 90 ] && { echo; echo "Flagsmith did not become healthy in time." >&2; exit 1; }
  printf '.'
  sleep 2
done
echo ' ready.'
node "$here/bootstrap.mjs" "${1:-.env}"
