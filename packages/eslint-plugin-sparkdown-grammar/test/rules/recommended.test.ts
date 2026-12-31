import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Linter } from "eslint";
import plugin, { GRAMMAR_SOURCES } from "../../src/index.ts";
import { lintRules, readGrammarSource } from "../../src/utils/lint-fixture.ts";

const STORY = readGrammarSource("story");
const RECOMMENDED = (plugin.configs["recommended"] as { rules: Linter.RulesRecord })
  .rules;

test("the grammar has no findings beyond the baseline", () => {
  for (const as of ["story", "luau"] as const) {
    const messages = lintRules(readGrammarSource(as), RECOMMENDED, as);
    assert.deepEqual(
      messages.map((m) => `${as} ${m.line}: ${m.ruleId}: ${m.message}`),
      [],
    );
  }
});

test("a new negative lookahead in the grammar is an error", () => {
  const file = join(GRAMMAR_SOURCES.topics, "selectors.yaml");
  const source = readFileSync(file, "utf8");
  const changed = source.replace(/^( {2}CustomComponentName:\n(?: {4}.*\n)*? {4}match: ')(.*)$/m, "$1(?!zz)$2");
  assert.notEqual(changed, source, "fixture rule not found");
  const messages = lintRules(changed, RECOMMENDED, { file });
  assert.deepEqual(
    messages.map((m) => [m.ruleId, m.severity]),
    [["sparkdown-grammar/lookaround-needs-rival-comment", 2]],
  );
});

test("a rule or variable whose prefix names the other source fails", () => {
  const rule = "sparkdown-grammar/prefix-matches-file";
  const story = `${STORY}variables:\n  _LUAU_MISPLACED_: (x)\nrepository:\n  LuauMisplaced:\n    match: x\n`;
  const luau = "variables:\n  MISPLACED: x\nrepository:\n  Misplaced:\n    match: x\n";
  const found = (source: string, as: "story" | "luau") =>
    lintRules(source, { [rule]: "error" }, as)
      .filter((m) => m.ruleId === rule)
      .map((m) => m.message.match(/^\w+ `(\w+)`/)?.[1] ?? m.message);
  assert.deepEqual(found(story, "story"), ["_LUAU_MISPLACED_", "LuauMisplaced"]);
  assert.deepEqual(found(luau, "luau"), ["MISPLACED", "Misplaced"]);
  assert.deepEqual(found(STORY, "story"), []);
  assert.deepEqual(found(readGrammarSource("luau"), "luau"), []);
});
