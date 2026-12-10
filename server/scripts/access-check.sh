#!/usr/bin/env bash
# Backend access check against a running service (NFR-01, BR-06, BR-07, BR-09). Prints status and error code.
# Usage: BASE_URL=https://... SEED_PASSWORD=... bash server/scripts/access-check.sh
# Uses seeded demo accounts. Passwords and cookies are never printed. Reads only, except
# rejected requests, which change nothing.
set -euo pipefail
: "${BASE_URL:?set BASE_URL}"
: "${SEED_PASSWORD:?set SEED_PASSWORD}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail=0

login() { # name email
  curl -sS -f -o /dev/null -c "$tmp/$1" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$2\",\"password\":\"$SEED_PASSWORD\"}" "$BASE_URL/api/auth/login"
}

check() { # expected who method path
  local jar=() status
  [ "$2" = anonymous ] || jar=(-b "$tmp/$2")
  status=$(curl -sS -o "$tmp/body" -w '%{http_code}' -X "$3" ${jar[@]+"${jar[@]}"} "$BASE_URL$4")
  [ "$status" = "$1" ] || fail=1
  printf '%-9s %-5s %-36s expected %s got %s %s\n' "$2" "$3" "$4" "$1" "$status" "$(head -c 120 "$tmp/body")"
}

login customer1 customer1@example.test
login operator1 operator1@example.test
login operator2 operator2@example.test

echo "target: $BASE_URL"
curl -sS "$BASE_URL/api/health"; echo
for r in "GET /api/queues" "GET /api/me/entries" "POST /api/me/entries/1/cancel" "GET /api/operator/queues" \
  "GET /api/queues/1/entries" "GET /api/queues/1/summary?date=2026-01-01" "POST /api/queues/1/call-next" \
  "PATCH /api/queues/1" "POST /api/entries/1/start" "POST /api/entries/1/complete" "POST /api/entries/1/no-show" "POST /api/entries/1/priority"; do
  check 401 anonymous ${r% *} "${r#* }"
done
# Wrong role.
check 403 customer1 GET /api/queues/1/entries
check 403 customer1 POST /api/queues/1/call-next
check 403 customer1 PATCH /api/queues/1
check 403 customer1 POST /api/entries/1/priority
check 403 operator1 GET /api/queues
# Operator on a queue that is not assigned to them (operator2 has queue 3 only).
check 403 operator2 GET /api/queues/1/entries
check 403 operator2 POST /api/queues/1/call-next
check 403 operator2 PATCH /api/queues/1
# Another customer's entry (entry 2 belongs to customer2 in the seed): same answer as a missing one.
check 404 customer1 GET /api/me/entries/2
check 404 customer1 POST /api/me/entries/2/cancel
# The public display needs no login and holds no personal data.
check 200 anonymous GET /api/queues/1/display

[ "$fail" = 0 ] && echo "PASS: every status is as expected" || echo "FAIL: see the lines above"
exit "$fail"
