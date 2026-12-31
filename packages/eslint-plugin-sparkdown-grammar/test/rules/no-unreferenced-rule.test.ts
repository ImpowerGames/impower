import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { grammar, lintGrammar, lintRule } from "../../src/utils/lint-fixture.ts";
import { GRAMMAR_FILES } from "../../src/index.ts";

const names = (messages: string[]) => messages.map((message) => message.match(/^\w+ `([^`]+)`/)![1]!).sort();

const unreached = (source: string) => names(lintRule(source, "no-unreferenced-rule").map((m) => m.message));

test("a `# referenced-from:` comment exempts a rule and what it includes", () => {
  const source = grammar({
    repository: `# Read by name when completing.
# referenced-from: packages/example/src/reader.ts
FromTypeScript:
  patterns: [Helper]
Helper:
  match: h
Dead:
  patterns: [OnlyFromDead]
OnlyFromDead:
  match: d`,
  });
  assert.deepEqual(unreached(source), ["Dead", "OnlyFromDead"]);
});

test("a copy reaches its original's includes, with the replaced ones swapped for their replacements", () => {
  const source = (root: string) => `repository:
  # referenced-from: a fixture
  Root:
    patterns: [${root}]
  Body:
    begin: a
    end: b
    patterns: [Member, Shared]
  Member:
    match: m
  Shared:
    match: s
  ReplacedMember:
    match: v
  Unused:
    match: u
variants:
  Copy:
    of: [Body]
    replace: { Member: ReplacedMember }
`;
  assert.deepEqual(unreached(source("CopyBody")), ["Body", "Member", "Unused"]);
  assert.deepEqual(unreached(source("Body, CopyBody")), ["Unused"]);
  assert.deepEqual(unreached(source("Body")), ["CopyBody", "ReplacedMember", "Unused"]);
});

test("findings on the grammar agree with grammarReachability.test.ts", () => {
  const reachability = readFileSync(
    new URL("../../../sparkdown/test/compiler/grammarReachability.test.ts", import.meta.url),
    "utf8",
  );
  const list = (name: string): string[] => {
    const body = reachability.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`));
    assert.ok(body, `${name} not found in grammarReachability.test.ts`);
    return [...body[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!).sort();
  };
  assert.deepEqual(names(lintGrammar("no-unreferenced-rule")), list("KNOWN_UNREACHABLE_RULES"));
  assert.deepEqual(names(lintGrammar("no-unreferenced-variable")), list("KNOWN_UNUSED_VARIABLES"));
  const uncommented = GRAMMAR_FILES.flatMap((file) =>
    lintRule(readFileSync(file, "utf8").replace(/^\s*# referenced-from:.*$/gm, "#"), "no-unreferenced-variable", file),
  );
  assert.deepEqual(
    names(uncommented.map((m) => m.message)),
    [...list("KNOWN_UNUSED_VARIABLES"), ...list("VARIABLES_READ_FROM_TYPESCRIPT")].sort(),
  );
});
