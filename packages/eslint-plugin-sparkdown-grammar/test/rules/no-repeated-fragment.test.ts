import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, lintRule } from "../../src/utils/lint-fixture.ts";

const lint = (source: string) =>
  lintRule(source, "no-repeated-fragment").map((m) => [m.line, m.message]);

test("a long group repeated across patterns fails; a short or single one passes", () => {
  const repeated = grammar({
    repository: `A:
  match: x(alpha-beta)
B:
  begin: (alpha-beta)y
  end: (ab)
C:
  match: (ab)`,
  });
  const messages = lint(repeated);
  assert.deepEqual(
    messages.map(([line]) => line),
    [3, 5],
  );
  assert.match(String(messages[0]![1]), /is written verbatim 2 times \(also in B\.begin\)/);
  const once = grammar({
    repository: `A:
  match: x(alpha-beta)`,
  });
  assert.deepEqual(lint(once), []);
});

test("only the outermost repeated group is reported", () => {
  const source = grammar({
    repository: `A:
  match: ((alpha-beta)gamma)
B:
  match: z((alpha-beta)gamma)`,
  });
  const messages = lint(source);
  assert.equal(messages.length, 2);
  assert.match(String(messages[0]![1]), /`\(\?:\(\?:alpha-beta\)gamma\)`/);
});

test("a variable holding the fragment is the named copy and is suggested", () => {
  const source = grammar({
    variables: "GREEK: (alpha-beta)",
    repository: `A:
  match: x(alpha-beta)`,
  });
  const messages = lint(source);
  assert.deepEqual(
    messages.map(([line]) => line),
    [5],
  );
  assert.match(String(messages[0]![1]), /Use `\{\{GREEK\}\}` instead/);
});

test("the alternatives of a variable count as patterns", () => {
  const source = grammar({
    variables: 'GREEK: ["(alpha-beta)", "delta"]',
    repository: `A:
  match: x(alpha-beta)`,
  });
  assert.deepEqual(
    lint(source).map(([line]) => line),
    [2, 5],
  );
});

test("a long group written twice in one pattern fails", () => {
  const messages = lint(grammar({ repository: "A:\n  match: (alpha-beta)(alpha-beta)" }));
  assert.equal(messages.length, 2);
  assert.match(String(messages[0]![1]), /2 times \(all in this pattern\)/);
});
