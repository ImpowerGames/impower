#!/usr/bin/env bash
set -u
[ -n "${IMPOWER_CHECK_SCRATCH:-}" ] || exec node "$(dirname "$0")/../../scripts/fixtures/own-temp.mjs" "$BASH" "$0" "$@"

dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
settings="$dir/.claude/settings.json"
export CLAUDE_PROJECT_DIR="$dir"

CMD=$(node -e '
const d = require("fs").readFileSync(process.argv[1], "utf8");
process.stdout.write(JSON.parse(d).hooks.PreToolUse[0].hooks[0].command);
' "$settings")

fail=0

make_payload() {
  node -e 'process.stdout.write(JSON.stringify({tool_name:"Write",tool_input:{file_path: process.argv[1]}}))' "$1"
}

assert_denies() {
  local desc="$1" path="$2" out rc err errfile
  errfile=$(mktemp)
  out=$(make_payload "$path" | bash -c "$CMD" 2>"$errfile")
  rc=$?
  err=$(cat "$errfile"); rm -f "$errfile"
  if [[ $rc -eq 0 && -z "$err" && "$out" == *'"permissionDecision":"deny"'* && "$out" == *"${3:-}"* && "$out" == *"${4:-}"* ]]; then
    echo "PASS (denied): $desc"
  else
    echo "FAIL (expected a clean deny): $desc -- rc=$rc stderr='$err' out='$out'"
    fail=1
  fi
}

assert_allows() {
  local desc="$1" path="$2" out rc err errfile
  errfile=$(mktemp)
  out=$(make_payload "$path" | bash -c "$CMD" 2>"$errfile")
  rc=$?
  err=$(cat "$errfile"); rm -f "$errfile"
  if [[ $rc -eq 0 && -z "$err" && -z "$out" ]]; then
    echo "PASS (allowed): $desc"
  else
    echo "FAIL (expected a clean allow, i.e. no output and no error): $desc -- rc=$rc stderr='$err' out='$out'"
    fail=1
  fi
}

assert_denies "forward-slash grammar path"     "packages/sparkdown/language/sparkdown.language-grammar.json" "definitions/yaml/" "npm run language"
assert_denies "forward-slash config path"      "vscode-sparkdown/language/sparkdown.language-config.json"
assert_denies "forward-slash snippets path"    "packages/sparkdown/language/sparkdown.language-snippets.json"
assert_denies "Windows backslash grammar path" 'C:\Users\dev\impower\packages\sparkdown\language\sparkdown.language-grammar.json'
assert_denies "Windows backslash config path"  'C:\Users\dev\impower\vscode-sparkdown\language\sparkdown.language-config.json'
assert_denies "uppercase Windows path"         'C:\USERS\DEV\PACKAGES\SPARKDOWN\LANGUAGE\SPARKDOWN.LANGUAGE-GRAMMAR.JSON'
assert_denies "mixed-case filename"            "packages/sparkdown/language/Sparkdown.Language-Grammar.json"
assert_denies "Luau config path"               "packages/sparkdown/language/sparkdown-luau.language-config.json" "definitions/yaml/" "npm run language"
assert_denies "Windows backslash Luau config"  'C:\Users\dev\impower\vscode-sparkdown\language\sparkdown-luau.language-config.json'
assert_denies "Luau file grammar path"         "vscode-sparkdown/language/sparkdown-luau.language-grammar.json"
assert_denies "Luau snippets path"             "packages/sparkdown/language/sparkdown-luau.language-snippets.json"

reviewer_names=$(node -e '
const models = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
if (models.length === 0) process.exit(1);
for (const { name } of models) console.log(name);
' "$dir/.claude/reviewer-models.json") || exit 1

while IFS= read -r name; do
  assert_denies "configured reviewer $name" ".claude/agents/$name.md" ".claude/reviewer-models.json" "node .agents/scripts/generate-reviewer-agents.mjs"
done <<< "$reviewer_names"

assert_allows "unrelated agent definition"         ".claude/agents/writer.md"
assert_allows "reviewer outside the agents dir"    "docs/reviewer-opus-4-8.md"
assert_allows "reviewer backup file"               ".claude/agents/reviewer-opus-4-8.md.bak"
assert_allows "unrelated source file"              "packages/sparkdown/src/compiler/utils/filterImage.ts"
assert_allows "same filename outside a language dir" "docs/examples/my-sparkdown.language-grammar.json"
assert_allows "similarly-named but distinct file"  "packages/sparkdown/language/sparkdown.language-grammar.json.bak"
assert_allows "Luau config YAML source"            "definitions/yaml/sparkdown-luau.language-config.yaml"
assert_allows "empty file_path"                    ""

if [[ "$fail" -ne 0 ]]; then
  echo "One or more hook assertions failed."
  exit 1
fi

echo "All hook assertions passed."
