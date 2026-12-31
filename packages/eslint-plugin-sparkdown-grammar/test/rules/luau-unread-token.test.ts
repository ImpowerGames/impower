import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, lintRule } from "../../src/utils/lint-fixture.ts";
import { exemption } from "../../src/rules/luau-unread-token.ts";

const findings = (source: string) => {
  assert.deepEqual(lintRule(source, "topic-file-builds"), []);
  return lintRule(source, "luau-unread-token").map((m) => `${m.line}: ${m.message.split(", so")[0]!.split(" (")[0]}`);
};

const CATCH_ALL = `LuauUnreadToken:
  patterns: [LuauUnreadName]
LuauUnreadName:
  match: '[a-z]+'
LuauBlockBody:
  patterns: [LuauUnreadToken]`;

test("a rule whose end consumes a closer must end its patterns with the catch-all", () => {
  const source = grammar({
    variables: "BEAT: ^scene[ ]",
    repository: `${CATCH_ALL}
LuauCall:
  begin: '[(]'
  patterns: [LuauUnreadName]
  end: '[)]'
  stopBefore: '{{BEAT}}'
LuauDo:
  begin: do
  patterns: [LuauUnreadToken, LuauUnreadName]
  end: end\\b
LuauTiled:
  begin: '[{]'
  patterns: [LuauUnreadName, LuauUnreadToken]
  end: '[}]'
LuauTypeArguments:
  begin: '[<]'
  end: '[>]'`,
  });
  assert.deepEqual(findings(source), [
    "13: LuauCall is closer-bounded",
    "18: LuauDo is closer-bounded",
    "25: LuauTypeArguments is closer-bounded",
  ]);
});

test("a rule that holds a block body is closer-bounded whatever its end", () => {
  const source = grammar({
    variables: "BEAT: ^scene[ ]",
    repository: `${CATCH_ALL}
LuauBody:
  begin: (?<=[)])
  patterns: [LuauBlockBody]
  stopBefore: ['{{BEAT}}', '[ ]*end\\b']
LuauTiledBody:
  begin: (?<=then)
  patterns: [LuauBlockBody, LuauUnreadToken]
  stopBefore: '[ ]*end\\b'`,
  });
  assert.deepEqual(findings(source), ["13: LuauBody is closer-bounded"]);
});

test("a copy is read with its original's patterns, and reported at its set", () => {
  const source = `${grammar({
    repository: `${CATCH_ALL}
LuauTable:
  begin: '[{]'
  patterns: [LuauUnreadName, LuauUnreadToken]
  end: '[}]'`,
  })}variants:
  LuauTiled:
    from: Luau
    of: [LuauTable]
    stopBefore: $
  LuauUntiled:
    from: Luau
    of: [LuauTable]
    replace: { LuauUnreadToken: LuauUnreadName }
`;
  assert.deepEqual(findings(source), ["17: LuauUntiledTable is closer-bounded"]);
});

test("an end that consumes ordinary tokens as well as a closer is not closer-bounded", () => {
  const source = grammar({
    repository: `${CATCH_ALL}
LuauQualifier:
  begin: '[.]'
  end: '[a-z]+'`,
  });
  assert.deepEqual(findings(source), []);
});

test("a zero-width end must not include the catch-all, directly or through a Switch", () => {
  const source = grammar({
    repository: `${CATCH_ALL}
LuauValues:
  patterns: [LuauUnreadToken]
LuauOperation:
  begin: '[+]'
  patterns: [LuauUnreadToken]
  stopBefore: ['[,;)]', $]
LuauThroughSwitch:
  begin: '[-]'
  patterns: [LuauValues]
  stopBefore: ['[,;)]', $]
LuauPlain:
  begin: '[*]'
  patterns: [LuauUnreadName]
  stopBefore: ['[,;)]', $]`,
  });
  assert.deepEqual(findings(source), [
    "13: LuauOperation's `end:` consumes nothing",
    "17: LuauThroughSwitch's `end:` consumes nothing",
  ]);
});

test("an applyEndPatternLast rule must not include the catch-all", () => {
  const source = grammar({
    repository: `${CATCH_ALL}
LuauInterpolation:
  begin: '[{]'
  patterns: [LuauUnreadToken]
  end: '[}]'
  applyEndPatternLast: true
LuauCall:
  begin: '[a-z]+(?=[(])'
  patterns: [LuauUnreadName]
  stopBefore: .
  applyEndPatternLast: true`,
  });
  assert.deepEqual(findings(source), ["12: LuauInterpolation has `applyEndPatternLast`"]);
});

test("only Luau rules are checked, and the exempt ones say why", () => {
  const source = grammar({
    repository: `${CATCH_ALL}
Parenthetical:
  begin: '[(]'
  end: '[)]'
LuauSparkdownDoBlock:
  begin: do
  end: end\\b
LuauLayout:
  begin: view
  end: end\\b`,
  });
  assert.deepEqual(findings(source), []);
  assert.match(exemption("LuauSparkdownExplicitDoBlock")!, /story scope/);
  assert.match(exemption("LuauLayout")!, /interface block/);
  assert.equal(exemption("LuauSparkleHandlerClosure"), undefined);
  assert.equal(exemption("LuauFunctionCallParameters"), undefined);
});
