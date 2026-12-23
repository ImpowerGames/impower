#!/usr/bin/env bash
set -uo pipefail

mode="${1:-}"
case "$mode" in
  run|check) ;;
  *) echo "usage: vitest-packages.sh run|check, with PACKAGES naming the package directories"; exit 2 ;;
esac
read -r -a packages <<<"${PACKAGES:-}"
[ "${#packages[@]}" -gt 0 ] || { echo "No package was named"; exit 1; }
logs="${RUNNER_TEMP:?RUNNER_TEMP is not set}/vitest-logs"

run() {
  local status=0 pkg
  for pkg in "${packages[@]}"; do
    echo "=== $pkg ==="
    mkdir -p "$logs/$pkg"
    (cd "$pkg" && npx vitest run --minWorkers=1 --maxWorkers=2 --reporter=default --shard="${SHARD:?SHARD is not set}") 2>&1 | tee "$logs/$pkg/vitest.log" || status=1
  done
  return $status
}

# workaround(vitest): a worker killed by the OS can leave vitest exiting 0 with no summary (seen with vitest 2.1.9)
check_log() {
  local log="$1" plain files tests
  test -f "$log" || { echo "No vitest log was written"; return 1; }
  plain=$(sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g' "$log")
  files=$(grep -E '^[[:space:]]*Test Files[[:space:]]+.*\([0-9]+\)' <<<"$plain" | tail -n 1)
  tests=$(grep -E '^[[:space:]]*Tests[[:space:]]+.*\([0-9]+\)' <<<"$plain" | tail -n 1)
  test -n "$files" || { echo "Missing 'Test Files' summary line"; return 1; }
  test -n "$tests" || { echo "Missing 'Tests' summary line"; return 1; }
  grep -Eq '[[:space:]][1-9][0-9]*[[:space:]]+passed' <<<"$files" || { echo "No test file passed: $files"; return 1; }
  grep -Eq '[[:space:]][1-9][0-9]*[[:space:]]+passed' <<<"$tests" || { echo "No test passed: $tests"; return 1; }
  if grep -Eq '[[:space:]][0-9]+[[:space:]]+failed' <<<"$files$tests"; then echo "Failures reported: $files / $tests"; return 1; fi
  if grep -Eiq 'Worker exited unexpectedly|heap out of memory|Unhandled (Error|Rejection)|Some tests are still running|unhandled error' <<<"$plain"; then echo "Worker crash, unhandled error or partial-result diagnostic in the log"; return 1; fi
  return 0
}

check() {
  local status=0 pkg result
  for pkg in "${packages[@]}"; do
    if result=$(check_log "$logs/$pkg/vitest.log"); then echo "$pkg: summary lines present"; else echo "$pkg: $result"; status=1; fi
  done
  return $status
}

"$mode"
