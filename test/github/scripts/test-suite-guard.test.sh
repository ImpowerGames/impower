#!/usr/bin/env bash
set -u
cd "$(dirname "$0")/../../.." || exit 1
workflow=.github/workflows/test-suite.yml
body=$(awk '/name: Require summary lines/{f=1;next} f&&/run: \|/{g=1;next} g&&/^      - name:/{exit} g{sub(/^          /,"");print}' "$workflow")
[ -n "$body" ] || { echo "FAIL: could not extract the Require summary lines step body from $workflow"; exit 1; }
status=0
copies=$(grep -c 'name: Require summary lines' "$workflow")
for i in $(seq 2 "$copies"); do
  copy=$(awk -v want="$i" '/name: Require summary lines/{n++;f=(n==want);g=0;next} f&&/run: \|/{g=1;next} g&&/^      - name:/{exit} g{sub(/^          /,"");print}' "$workflow")
  if [ "$copy" = "$body" ]; then echo "PASS: copy $i of the Require summary lines step matches the first"
  else echo "FAIL: copy $i of the Require summary lines step differs from the first"; status=1; fi
done
check_case() {
  local name="$1" expected="$2" packages="$3" message="$4" dir="$5" actual output
  output=$( export RUNNER_TEMP="$dir" PACKAGES="$packages"; bash --noprofile --norc -eo pipefail -c "$body" 2>&1 )
  if [ $? -eq 0 ]; then actual=pass; else actual=fail; fi
  if [ "$actual" != "$expected" ]; then echo "FAIL: $name expected $expected got $actual; output: $output"; status=1
  elif [ -n "$message" ] && ! grep -Fq "$message" <<<"$output"; then echo "FAIL: $name did not report '$message'; got: $output"; status=1
  else echo "PASS: $name -> $actual"; fi
  rm -rf "$dir"
}
run() {
  local name="$1" expected="$2" message="${4:-}" dir; dir=$(mktemp -d); mkdir -p "$dir/vitest-logs/packages-example"
  [ "$3" = "-" ] || printf '%b' "$3" > "$dir/vitest-logs/packages-example/vitest.log"
  check_case "$name" "$expected" packages/example "$message" "$dir"
}
green=" Test Files  3 passed (3)\n      Tests  10 passed (10)\n"
run "plain green" pass "$green"
run "coloured green" pass "\033[2m Test Files \033[22m \033[1m\033[32m3 passed\033[39m\033[22m\033[90m (3)\033[39m\n      Tests  10 passed (10)\n"
run "green with skips" pass " Test Files  239 passed | 3 skipped (242)\n      Tests  3137 passed | 120 skipped (3257)\n"
run "all skipped" fail " Test Files  1 skipped (1)\n      Tests  3 skipped (3)\n" "No test file passed"
run "failed with zero exit" fail " Test Files  1 failed (1)\n      Tests  1 failed (1)\n" "No test file passed"
run "mixed pass and fail" fail " Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 9 passed (10)\n" "Failures reported"
run "missing tests line" fail " Test Files  3 passed (3)\n" "Missing 'Tests' summary line"
run "no summary" fail "collecting...\n" "Missing 'Test Files' summary line"
run "worker crash" fail "Error: Worker exited unexpectedly\n Test Files  3 passed (3)\n      Tests  10 passed (10)\n" "Worker crash, unhandled error or partial-result diagnostic"
run "unhandled errors" fail " Test Files  21 passed (21)\n      Tests  189 passed (189)\nVitest caught 16 unhandled errors during the test run.\n" "Worker crash, unhandled error or partial-result diagnostic"
run "empty log" fail "" "Missing 'Test Files' summary line"
run "no log file" fail "-" "No vitest log was written"

group() {
  local name="$1" expected="$2" second="$3" message="$4" dir; dir=$(mktemp -d); mkdir -p "$dir/vitest-logs/packages-first" "$dir/vitest-logs/tools-second"
  printf '%b' "$green" > "$dir/vitest-logs/packages-first/vitest.log"
  [ "$second" = "-" ] || printf '%b' "$second" > "$dir/vitest-logs/tools-second/vitest.log"
  check_case "$name" "$expected" "packages/first tools/second" "$message" "$dir"
}
group "two packages green" pass "$green" "tools/second: summary lines present"
group "second package failed" fail " Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 9 passed (10)\n" "tools/second: Failures reported"
group "second package log missing" fail "-" "tools/second: No vitest log was written"
dir=$(mktemp -d); check_case "no package named" fail "" "No package was named" "$dir"
exit $status
