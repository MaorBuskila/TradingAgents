#!/bin/sh
# Run from root with locked upstream dependencies installed and an absolute Worker path.
set -eu
: "${WORKER_REPO:?Set WORKER_REPO to the absolute Worker checkout path}"
case "$WORKER_REPO" in /*) ;; *) exit 2 ;; esac
check_checkout() {
  test "$(git -C "$1" rev-parse HEAD)" = "$2" &&
    test -z "$(git -C "$1" status --porcelain)" ||
    { echo "Unexpected or dirty checkout: $1" >&2; exit 2; }
}
check_checkout upstream d25ed9596a620534371509bad36966af32d732e0
check_checkout "$WORKER_REPO" b57f53d92fdd56ffc58f1928da2340a05d6ce3e8
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sh integration/p027/run.sh > "$tmp/log" || { cat "$tmp/log"; exit 1; }
cat "$tmp/log"
test "$(grep -c '^{ technical:' "$tmp/log")" -eq 2
grep '^{"before"' "$tmp/log" > "$tmp/pair.json"
node integration/p028/replay.mjs "$tmp/pair.json"
node --test integration/p028/*.test.mjs
echo "Local regression only. See review.md for outstanding promotion checks."
