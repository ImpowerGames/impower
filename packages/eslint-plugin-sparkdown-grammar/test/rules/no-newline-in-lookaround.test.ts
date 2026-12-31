import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, lintRule } from "../../src/utils/lint-fixture.ts";

const NL = "NL: ['\\r\\n', '\\r', '\\n']";

const findings = (repository: string, variables?: string) => {
  const source = grammar({ repository, variables });
  assert.deepEqual(lintRule(source, "topic-file-builds"), []);
  return lintRule(source, "no-newline-in-lookaround").map((m) => m.message.split(" reads across")[0]);
};

test("a lookahead that reads past the line break fails, written out or as a stop", () => {
  assert.deepEqual(
    findings(`Rule:
  match: x(?=\\n\\S)
Stop:
  begin: x
  stopBefore: \\n\\S`),
    ["Rule.match: `\\n` with more of its lookahead after it", "Stop.end: `\\n` with more of its lookahead after it"],
  );
});

test("a variable's line break is checked where a rule's lookahead reads past it", () => {
  assert.deepEqual(
    findings(
      `Rule:
  match: x{{BEFORE_NEXT_LINE}}`,
      `${NL}
BEFORE_NEXT_LINE: (?={{NL}}(?=\\S)(?!then))`,
    ),
    ["Rule.match: `\\r\\n` with more of its lookahead after it"],
  );
});

test("a line break that ends its lookahead passes", () => {
  assert.deepEqual(
    findings(
      `Rule:
  begin: x
  stopBefore: [$, '{{NL}}']
Other:
  match: y(?={{NL}})`,
      NL,
    ),
    [],
  );
});

test("a rule that ends at the start of the next line passes", () => {
  assert.deepEqual(findings("Rule:\n  begin: x\n  stopBefore: ^(?=\\S)(?!then)"), []);
});

test("a line break inside a lookbehind fails", () => {
  assert.deepEqual(findings("Rule:\n  match: (?<={{NL}}if)x", NL), ["Rule.match: `\\r\\n` inside a lookbehind"]);
});

test("a class that names a line break fails where its lookahead reads on", () => {
  assert.deepEqual(findings("Rule:\n  match: x(?=[\\r\\n]y)"), [
    "Rule.match: `[\\r\\n]` with more of its lookahead after it",
  ]);
});

test("\\s inside a lookaround fails", () => {
  assert.deepEqual(findings("Rule:\n  match: x(?=\\s*y)"), ["Rule.match: `\\s` (matches `\\n`) inside a lookaround"]);
});

test("a comment on a variable does not exempt the line break it brings in", () => {
  const trivia = `# reads-past-line: skips blank lines to the next token.
TRIVIA: ['[\\r\\n]', '{{WS}}']
WS: '[^\\S\\n\\r]'`;
  assert.deepEqual(findings("Rule:\n  match: x(?={{TRIVIA}}*y)", trivia), [
    "Rule.match: `[\\r\\n]` with more of its lookahead after it",
  ]);
});

test("a line break repeated within its lookahead fails", () => {
  assert.deepEqual(
    findings(`Rule:
  begin: x
  stopBefore: \\n{2}
Other:
  begin: y
  stopBefore: (\\n)+`),
    ["Rule.end: `\\n` repeated within its lookahead", "Other.end: `\\n` repeated within its lookahead"],
  );
});

test("a class holding \\s fails where its lookahead reads on", () => {
  assert.deepEqual(findings("Rule:\n  begin: x\n  stopBefore: '[\\s]+x'"), [
    "Rule.end: `[\\s]` with more of its lookahead after it",
  ]);
});

test("a class holding \\s repeated in a lookbehind fails, and read once it passes", () => {
  assert.deepEqual(
    findings(`Rule:
  match: (?<=[\\s]{2})y
Other:
  match: (?<=([\\s])+)z
Once:
  match: (?<=[=\\s])w`),
    ["Rule.match: `[\\s]` inside a lookbehind", "Other.match: `[\\s]` inside a lookbehind"],
  );
});
