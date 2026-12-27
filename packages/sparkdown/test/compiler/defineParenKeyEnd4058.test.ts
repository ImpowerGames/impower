import { describe, expect, test } from "vitest";
import { errors } from "./defineReadings";
import { parseSource } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const STORY = "scene start\n  Hello.\nend\n";

const define = (body: string) => `define hero {\n${body}\n}\n${STORY}`;

const keysOf = (source: string): string[] => {
  const keys: string[] = [];
  parseSource(source).iterate({
    enter: (node) => {
      if (node.name === "LuauDefineParenKeyText") keys.push(source.slice(node.from, node.to));
    },
  });
  return keys;
};

const READINGS: [what: string, body: string, keys: string[]][] = [
  ["a key before `=`", "  (max hp) = 3", ["max hp"]],
  ["a key before a block", "  (> text) { color = 1 }", ["> text"]],
  ["a key that holds brackets", "  (@showing(action)) { color = 1 }", ["@showing(action)"]],
  ["a key that goes on after its inner bracket", "  (@not(.a):last-child) { color = 1 }", ["@not(.a):last-child"]],
  ["a key five brackets deep", "  (a(b(c(d(e))))) = 3", ["a(b(c(d(e))))"]],
  ["a key that holds an assignment", "  (@click={ x = 1 }) = 3", ["@click={ x = 1 }"]],
  ["a quoted `)`", '  (#v=")") = 1', ['#v=")"']],
  ["a key before a block comment", "  (k) --[[c]] = 3", ["k"]],
  ["a key inside a key's block, on one line", "  (a) { (b) { x = 1 } }", ["a", "b"]],
  ["a key before a table that holds brackets", "  (a) = { (b) { x = 1 } }", ["a"]],
  ["a typed key", "  (max hp): number = 3", ["max hp"]],
  ["a typed key with no value", "  (max hp): number", ["max hp"]],
  ["a typed key that holds brackets", "  (a(b)): number = 3", ["a(b)"]],
  ["a typed key whose type is in brackets", "  (max hp): (number) = 3", ["max hp"]],
  ["a value and a key on two lines", "  t {\n    (1 + 2) * 3\n    (k) = 5\n  }", ["k"]],
  ["a value and a key on one line", "  t { (1 + 2) * 3, (k) = 5 }", ["1 + 2) * 3, (k"]],
  ["a value alone", "  t { (1 + 2) * 3 }", []],
  ["a quoted `)` that `=` follows", '  (#v=") = ") = 1', ['#v="']],
];

describe("a define key in brackets ends at the first `)` that `=`, `{` or its type follows (I-4058)", () => {
  test.each(READINGS)("%s", async (_what, body, keys) => {
    const source = define(body);
    expect(keysOf(source)).toEqual(keys);
    const result = await compareEnginesFull(source);
    expect(result.divergences, formatDivergences(source, result.divergences)).toEqual([]);
  });

  test("a key that ends inside its quotes is reported", () => {
    expect(errors(define('  (#v=") = ") = 1'))).toEqual(["1:11-1:17 Malformed string; did you forget to finish it?"]);
  });

  test("a value and a key report nothing on one line or on two", () => {
    expect(errors(define("  t { (1 + 2) * 3, (k) = 5 }"))).toEqual([]);
    expect(errors(define("  t {\n    (1 + 2) * 3\n    (k) = 5\n  }"))).toEqual([]);
  });
});
