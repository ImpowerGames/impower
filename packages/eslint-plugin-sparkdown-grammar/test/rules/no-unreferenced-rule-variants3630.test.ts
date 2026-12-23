import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, lintRule } from "../../src/utils/lint-fixture.ts";

const names = (source: string) =>
  lintRule(source, "no-unreferenced-rule").map(
    (m) => m.message.match(/^Rule `([^`]+)`/)![1],
  );

test("a variant reaches its original's includes, with the replaced ones swapped for their replacements", () => {
  const source = grammar({
    patterns: '- include: "#Root"',
    repository: `Root:
  patterns:
    - include: "#Body"
    - include: "#BodyVariant"
Body:
  begin: a
  end: b
  patterns:
    - include: "#Member"
    - include: "#Shared"
Member:
  match: m
Shared:
  match: s
BodyVariant:
  variantOf: Body
  replace:
    Member: MemberVariant
MemberVariant:
  match: v
Unused:
  match: u`,
  });
  assert.deepEqual(names(source), ["Unused"]);
});

test("a rule reached only through an unreachable variant is unreachable", () => {
  const source = grammar({
    patterns: '- include: "#Body"',
    repository: `Body:
  patterns:
    - include: "#Member"
Member:
  match: m
BodyVariant:
  variantOf: Body
  replace:
    Member: MemberVariant
MemberVariant:
  match: v`,
  });
  assert.deepEqual(names(source), ["BodyVariant", "MemberVariant"]);
});
