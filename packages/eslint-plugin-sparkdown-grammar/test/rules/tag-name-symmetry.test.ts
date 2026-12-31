import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, lintRule } from "../../src/utils/lint-fixture.ts";

test("a rule with both passes; either one alone fails", () => {
  const source = grammar({
    repository: `Both:
  tag: keyword
  name: keyword.sd
  match: a
TagOnly:
  tag: keyword
  match: b
NameOnly:
  name: meta.region.sd
  begin: c
  stopBefore: $`,
  });
  assert.deepEqual(
    lintRule(source, "tag-name-symmetry").map((m) => m.messageId),
    ["missingName", "missingTag"],
  );
});
