import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, lintRule } from "../../src/utils/lint-fixture.ts";

const classes = (repository: string, variables?: string) => {
  const source = grammar({ repository, variables });
  assert.deepEqual(lintRule(source, "topic-file-builds"), []);
  return lintRule(source, "no-line-crossing-class").map((m) => m.message.match(/`(\[[^`]*\])`/)![1]);
};

test("a repeated negated class that admits a line break fails", () => {
  assert.deepEqual(
    classes(
      `Rule:
  begin: match(?=[(][^()]*[)]{{WS}}*[|])
  stopBefore: $`,
      "WS: '[^\\S\\n\\r]'",
    ),
    ["[^()]"],
  );
});

test("a negated class in a repeated group fails", () => {
  assert.deepEqual(
    classes(
      `Rule:
  match: '[<]{{PIECE}}*?[>]'`,
      "PIECE: ['\\\\.', '[^>]']",
    ),
    ["[^>]"],
  );
});

test("a negated class with more pattern after it fails", () => {
  assert.deepEqual(classes("Rule:\n  match: '[^x]y'"), ["[^x]"]);
});

test("the same classes pass once they exclude the line break", () => {
  assert.deepEqual(
    classes(
      `Rule:
  begin: match(?=[(][^()\\r\\n]*[)])
  stopBefore: $
Other:
  match: '[<]{{PIECE}}*?[>]'`,
      "PIECE: ['\\\\.', '[^>\\r\\n]']",
    ),
    [],
  );
});

test("a class that can only read the line's own break passes", () => {
  assert.deepEqual(classes("Rule:\n  match: =(?=[^{])"), []);
});

test("a class inside a lookbehind passes", () => {
  assert.deepEqual(classes("Rule:\n  match: (?<=[^-]>)x"), []);
});

test("a class that cannot match a line break passes", () => {
  assert.deepEqual(classes("Rule:\n  match: '[^\\s,]+[^\\S\\n\\r]*'"), []);
});

test("a class that excludes only the line feed passes", () => {
  assert.deepEqual(classes("Rule:\n  match: '[(][^()\\n]*[)]'"), []);
});

test("a class a variable brings in is checked where a rule repeats it", () => {
  assert.deepEqual(classes("Rule:\n  match: '[(]{{CHAR}}*[)]'", "CHAR: '[^()]'"), ["[^()]"]);
});

test("a variable used only inside a lookbehind passes", () => {
  assert.deepEqual(classes("Rule:\n  match: (?<={{BEFORE}})x", "BEFORE: '[^-]>'"), []);
});

test("a comment on a variable does not exempt the class it brings in", () => {
  const variables = `# reads-past-line: skips blank and comment lines to the next token.
TRIVIA: '[^\\]]*\\]'`;
  assert.deepEqual(classes("Rule:\n  match: x(?={{TRIVIA}}y)", variables), ["[^\\]]"]);
});
