import assert from "node:assert/strict";
import { test } from "node:test";
import plugin from "../../src/index.ts";
import { grammarFile, lintRules, readGrammarFile, RECOMMENDED } from "../../src/utils/lint-fixture.ts";

test("every rule of the plugin is on", () => {
  assert.deepEqual(
    Object.keys(RECOMMENDED).sort(),
    Object.keys(plugin.rules).map((name) => `sparkdown-grammar/${name}`).sort(),
  );
});

test("a new negative lookahead in the grammar is an error", () => {
  const source = readGrammarFile("selectors");
  const changed = source.replace(/^( {2}CustomComponentName:\n(?: {4}.*\n)*? {4}match: ')(.*)$/m, "$1(?!zz)$2");
  assert.notEqual(changed, source, "fixture rule not found");
  assert.deepEqual(
    lintRules(changed, RECOMMENDED, grammarFile("selectors")).map((m) => [m.ruleId, m.severity]),
    [["sparkdown-grammar/lookaround-needs-rival-comment", 2]],
  );
});
