import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, grammarFile, lintRule, readGrammarFile } from "../../src/utils/lint-fixture.ts";
import { exemption } from "../../src/rules/luau-foreign-closer.ts";

const findings = (source: string, file?: string) => {
  assert.deepEqual(lintRule(source, "topic-file-builds", file), []);
  return lintRule(source, "luau-foreign-closer", file).map((m) => m.message.replace(/ \(.*?\), so .*? before (`.`|`\w+`),.*$/, " before $1"));
};

const CATCH_ALL = `LuauUnreadToken:
  patterns: [LuauUnreadName]
LuauUnreadName:
  match: '[a-z]+'
LuauBlockBody:
  patterns: [LuauUnreadToken]`;

const VARIABLES = `WS: '[ \\t]'
LUAU_CLOSER_WORD: [end, else, elseif, until]
LUAU_CLOSER: '{{LUAU_CLOSER_WORD}}(?![a-z])'
LUAU_NOT_PARENTHESIS_CLOSER: ['{{LUAU_CLOSER}}', '[\\]}]']`;

test("a bracket ends before every closer it did not open, keyword or bracket", () => {
  const source = grammar({
    variables: VARIABLES,
    repository: `${CATCH_ALL}
LuauParenthetical:
  begin: '[(]'
  patterns: [LuauUnreadToken]
  end: '[)]'
  stopBefore: '{{WS}}*{{LUAU_NOT_PARENTHESIS_CLOSER}}'
LuauKeywordsOnly:
  begin: '[(]'
  patterns: [LuauUnreadToken]
  end: '[)]'
  stopBefore: '{{WS}}*{{LUAU_CLOSER}}'
LuauNoWhitespace:
  begin: '[(]'
  patterns: [LuauUnreadToken]
  end: '[)]'
  stopBefore: '{{LUAU_NOT_PARENTHESIS_CLOSER}}'
LuauNone:
  begin: '[{]'
  patterns: [LuauUnreadToken]
  end: '[}]'`,
  });
  assert.deepEqual(findings(source), [
    "LuauKeywordsOnly is closer-bounded before `]`",
    "LuauNoWhitespace is closer-bounded before `end`",
    "LuauNone is closer-bounded before `end`",
  ]);
});

test("a block ends before the keyword closers it did not open, and not at a bracket closer", () => {
  const source = grammar({
    variables: VARIABLES,
    repository: `${CATCH_ALL}
LuauDoBlock:
  begin: do
  patterns: [LuauBlockBody, LuauUnreadToken]
  end: '{{WS}}*end(?![a-z])'
  stopBefore: '{{WS}}*until(?![a-z])'
LuauRepeatLoop:
  begin: repeat
  patterns: [LuauBlockBody, LuauUnreadToken]
  end: '{{WS}}*until(?![a-z])'
LuauWhileLoop:
  begin: while
  patterns: [LuauBlockBody]
  end: (?<=end)
  stopBefore: '{{WS}}*{{LUAU_CLOSER}}'`,
  });
  assert.deepEqual(findings(source), ["LuauRepeatLoop is closer-bounded before `end`"]);
});

test("the outermost bodies and the rules luau-unread-token exempts are exempt, and so is an applyEndPatternLast rule", () => {
  const source = grammar({
    repository: `${CATCH_ALL}
LuauFunctionBody:
  begin: (?<=[)])
  patterns: [LuauBlockBody]
  stopBefore: end(?![a-z])
LuauSparkdownDoBlock:
  begin: do
  end: end(?![a-z])
LuauInterpolation:
  begin: '[{]'
  end: '[}]'
  applyEndPatternLast: true
Parenthetical:
  begin: '[(]'
  end: '[)]'`,
  });
  assert.deepEqual(findings(source), []);
  assert.match(exemption("LuauFunctionDefinition")!, /outermost body/);
  assert.match(exemption("LuauSparkdownExplicitDoBlock")!, /story scope/);
  assert.match(exemption("LuauMethodDefinitionOverLines")!, /outermost body/);
  for (const name of ["LuauDefineBody", "LuauDefineBlock", "LuauDefineTable", "LuauConfigDefineBody", "LuauConfigDefineBlock", "LuauConfigTable"]) {
    assert.match(exemption(name)!, /brace define/);
  }
  assert.equal(exemption("LuauTable"), undefined);
  assert.equal(exemption("LuauParenthetical"), undefined);
  assert.equal(exemption("LuauWhileLoop"), undefined);
});

test("a bracket of the grammar that loses its shared lookahead fails", () => {
  const file = grammarFile("luau-expressions");
  const source = readGrammarFile("luau-expressions");
  const changed = source.replace(
    /^( {2}LuauParenthetical:\n(?: {4}.*\n)*? {4}stopBefore:\n(?: {6}- .*\n)*?) {6}- '\{\{WS\}\}\*\{\{LUAU_NOT_PARENTHESIS_CLOSER\}\}'\n/m,
    "$1",
  );
  assert.notEqual(changed, source, "fixture rule not found");
  assert.deepEqual(findings(source, file), []);
  assert.deepEqual(findings(changed, file), ["LuauParenthetical is closer-bounded before `end`"]);
});
