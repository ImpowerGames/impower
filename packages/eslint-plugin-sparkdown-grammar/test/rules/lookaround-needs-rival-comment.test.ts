import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, lintRule } from "../../src/utils/lint-fixture.ts";

const lint = (source: string) => lintRule(source, "lookaround-needs-rival-comment");

const ids = (source: string) => lint(source).map((m) => m.messageId);

const RIVAL = `Rival:
  match: x`;

test("an unjustified negative lookahead fails and a named rival passes", () => {
  const bare = grammar({
    repository: `${RIVAL}
Word:
  match: (?!x)\\w+`,
  });
  assert.deepEqual(ids(bare), ["missing"]);
  const justified = grammar({
    repository: `${RIVAL}
# Matches a word.
# lookaround: steps aside for Rival, which owns a leading x; Rival is
# included after Word in three Switches, so reordering cannot help.
Word:
  match: (?!x)\\w+`,
  });
  assert.deepEqual(ids(justified), []);
});

test("the comment must name an existing rule or variable other than the owner", () => {
  const unknown = grammar({
    repository: `# lookaround: steps aside for Missing.
Word:
  match: (?<=a)b`,
  });
  assert.deepEqual(ids(unknown), ["noRival"]);
  const self = grammar({
    repository: `# lookaround: Word needs it.
Word:
  match: (?<!a)b`,
  });
  assert.deepEqual(ids(self), ["noRival"]);
  const variable = grammar({
    variables: "WS: '[ ]'",
    repository: `# lookaround: stops before {{WS}}.
Word:
  match: (?<!a)b`,
  });
  assert.deepEqual(ids(variable), []);
});

test("a comment separated by a blank line does not count", () => {
  const source = grammar({
    repository: `${RIVAL}
# lookaround: steps aside for Rival.

Word:
  match: (?!x)y`,
  });
  assert.deepEqual(ids(source), ["missing"]);
});

test("line-end and BEAT bail-outs pass; other positive lookaheads only in end:", () => {
  const source = grammar({
    repository: `Scoped:
  begin:
    - a(?=$)
    - b(?={{BEAT}})
    - c(?={{WS}}*$)
    - d(?={{NL}})
  end:
    - (?=[)])
    - b
Ahead:
  match: a(?=b)`,
  });
  assert.deepEqual(
    lint(source).map((m) => [m.messageId, m.line]),
    [["missing", 12]],
  );
  const end = grammar({
    repository: `Scoped:
  begin: a
  end: (?<!x)b`,
  });
  assert.deepEqual(ids(end), ["missing"]);
});

test("block-scalar text that looks like a comment is not one", () => {
  const source = grammar({
    repository: `Rival:
  match: |-
    # lookaround: steps aside for Rival.
Word:
  match: (?!x)y`,
  });
  assert.deepEqual(ids(source), ["missing"]);
});

test("the comment nearest the pattern decides, not one above the owner", () => {
  const source = grammar({
    repository: `${RIVAL}
# lookaround: Missing.
Outer:
  begin: (?!x)y
  # lookaround: steps aside for Rival.
  end: (?!x)z`,
  });
  assert.deepEqual(
    lint(source).map((m) => [m.messageId, m.line]),
    [["noRival", 6]],
  );
});

test("a variable and each of its alternatives are checked", () => {
  const source = grammar({
    variables: `NAME: (?!end)\\w+
WORDS: ["(?!end)word", "plain"]
# lookaround: steps aside for Rival.
JUSTIFIED: ["(?!end)word"]`,
    repository: RIVAL,
  });
  const messages = lint(source);
  assert.deepEqual(
    messages.map((m) => [m.messageId, m.line]),
    [
      ["missing", 2],
      ["missing", 3],
    ],
  );
  assert.match(messages[1]!.message, /variable WORDS \(array entry/);
});
