#!/usr/bin/env bash
set -u
[ -n "${IMPOWER_CHECK_SCRATCH:-}" ] || exec node "$(dirname "$0")/../../scripts/fixtures/own-temp.mjs" "$BASH" "$0" "$@"
cd "$(dirname "$0")/../../../.." || exit 1
script="$PWD/.github/scripts/vitest-packages.sh"
[ -f "$script" ] || { echo "FAIL: $script is missing"; exit 1; }
status=0
green=" Test Files  3 passed (3)\n      Tests  10 passed (10)\n"
failed=" Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 9 passed (10)\n"

verdict() {
  local name="$1" expected="$2" code="$3" output="$4" message="$5" actual
  if [ "$code" -eq 0 ]; then actual=pass; else actual=fail; fi
  if [ "$actual" != "$expected" ]; then echo "FAIL: $name expected $expected got $actual; output: $output"; status=1; return 1; fi
  if [ -n "$message" ] && ! grep -Fq -- "$message" <<<"$output"; then echo "FAIL: $name did not report '$message'; got: $output"; status=1; return 1; fi
  echo "PASS: $name -> $actual"
}

check_logs() {
  local name="$1" expected="$2" message="$3" packages="$4" dir output code pkg content; shift 4
  dir=$(mktemp -d)
  for pkg in $packages; do
    content="$1"; shift
    [ "$content" = "-" ] && continue
    mkdir -p "$dir/vitest-logs/$pkg"
    printf '%b' "$content" > "$dir/vitest-logs/$pkg/vitest.log"
  done
  output=$(RUNNER_TEMP="$dir" PACKAGES="$packages" bash "$script" check 2>&1); code=$?
  verdict "check: $name" "$expected" "$code" "$output" "$message"
  rm -rf "$dir"
}

one() { check_logs "$1" "$2" "${4:-}" packages/example "$3"; }
one "plain green" pass "$green"
one "coloured green" pass "\033[2m Test Files \033[22m \033[1m\033[32m3 passed\033[39m\033[22m\033[90m (3)\033[39m\n      Tests  10 passed (10)\n"
one "green with skips" pass " Test Files  239 passed | 3 skipped (242)\n      Tests  3137 passed | 120 skipped (3257)\n"
one "all skipped" fail " Test Files  1 skipped (1)\n      Tests  3 skipped (3)\n" "No test file passed"
one "failed with zero exit" fail " Test Files  1 failed (1)\n      Tests  1 failed (1)\n" "No test file passed"
one "mixed pass and fail" fail "$failed" "Failures reported"
one "missing tests line" fail " Test Files  3 passed (3)\n" "Missing 'Tests' summary line"
one "no summary" fail "collecting...\n" "Missing 'Test Files' summary line"
one "worker crash" fail "Error: Worker exited unexpectedly\n Test Files  3 passed (3)\n      Tests  10 passed (10)\n" "Worker crash, unhandled error or partial-result diagnostic"
one "unhandled errors" fail " Test Files  21 passed (21)\n      Tests  189 passed (189)\nVitest caught 16 unhandled errors during the test run.\n" "Worker crash, unhandled error or partial-result diagnostic"
one "empty log" fail "" "Missing 'Test Files' summary line"
one "no log file" fail "-" "No vitest log was written"

three="packages/first tools/second third"
check_logs "three packages green" pass "third: summary lines present" "$three" "$green" "$green" "$green"
check_logs "first failed, later green" fail "packages/first: Failures reported" "$three" "$failed" "$green" "$green"
check_logs "middle without summary, later green" fail "tools/second: Missing 'Test Files' summary line" "$three" "$green" "collecting...\n" "$green"
check_logs "first log missing, later green" fail "packages/first: No vitest log was written" "$three" "-" "$green" "$green"
check_logs "last failed" fail "third: Failures reported" "$three" "$green" "$green" "$failed"
check_logs "a/b and a-b keep separate logs" fail "packages/alias: No vitest log was written" "packages/alias packages-alias" "-" "$green"
check_logs "no package named" fail "No package was named" ""
check_logs "whitespace-only package list" fail "No package was named" "$(printf ' \t ')"

run_packages() {
  local name="$1" expected="$2" failing="$3" packages="$4" message="${5:-}" work output code pkg missing=""
  work=$(mktemp -d)
  mkdir -p "$work/bin" "$work/tmp"
  for pkg in $packages; do mkdir -p "$work/repo/$pkg"; done
  mkdir -p "$work/repo"
  printf '%s\n' '#!/usr/bin/env bash' \
    'echo "$PWD" >> "$CALLS"' \
    'case " $FAILING " in *" ${PWD##*/repo/} "*) printf " Test Files  3 passed (3)\n      Tests  10 passed (10)\n"; exit 7;; esac' \
    'printf " Test Files  3 passed (3)\n      Tests  10 passed (10)\n"' > "$work/bin/npx"
  chmod +x "$work/bin/npx"
  output=$(cd "$work/repo" && PATH="$work/bin:$PATH" CALLS="$work/calls" FAILING="$failing" RUNNER_TEMP="$work/tmp" PACKAGES="$packages" SHARD=1/1 bash "$script" run 2>&1); code=$?
  for pkg in $packages; do
    grep -Fqx "$work/repo/$pkg" "$work/calls" 2>/dev/null || missing="$missing $pkg (not run)"
    [ -f "$work/tmp/vitest-logs/$pkg/vitest.log" ] || missing="$missing $pkg (no log)"
  done
  if [ -n "$missing" ]; then echo "FAIL: run: $name skipped:$missing"; status=1
  else verdict "run: $name" "$expected" "$code" "$output" "$message"; fi
  rm -rf "$work"
}

run_packages "all green" pass "" "$three"
run_packages "first exits nonzero" fail "packages/first" "$three"
run_packages "middle exits nonzero" fail "tools/second" "$three"
run_packages "last exits nonzero" fail "third" "$three"
run_packages "single package exits nonzero" fail "packages/example" "packages/example"
run_packages "whitespace-only package list" fail "" "$(printf ' \t ')" "No package was named"
exit $status
