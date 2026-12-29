import { describe, expect, test } from "vitest";
import { recordedScript } from "./programHarness";

const STORES = ["store total = 10", "store box = { x = 5 }", "store first = 0", "store second = 0"];

const sceneOf = (lines: readonly string[]): string =>
  [...STORES, "scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");

const CASES = [
  ["a read above a local of the name reads the global", ["first = total", "local total = 99", "second = total"], { first: 10, second: 99, total: 10 }],
  ["a write above a local of the name writes the global", ["total = 20", "local total = 99", "first = total"], { first: 99, total: 20 }],
  [
    "a name declared again means the newest declaration above it",
    ["local n = 1", "local n = 2", "first = n", "local n = 3", "second = n"],
    { first: 2, second: 3 },
  ],
  [
    "a local of a block hides the scene's until the block ends",
    ["local n = 1", "if true then", "  local n = 20", "  first = n", "end", "second = n"],
    { first: 20, second: 1 },
  ],
  [
    "a local of a block is not the scene's local written below it",
    ["if true then", "  local n = 20", "  first = n", "end", "local n = 2", "second = n"],
    { first: 20, second: 2 },
  ],
  [
    "a write in a block goes to the block's local",
    ["if true then", "  local n = 20", "  n = n + 1", "  first = n", "end", "local n = 2", "second = n"],
    { first: 21, second: 2 },
  ],
  [
    "a function written in a block keeps the block's local",
    [
      "local read = nil",
      "if true then",
      "  local n = 20",
      "  read = function()",
      "    return n",
      "  end",
      "  n = 30",
      "end",
      "local n = 2",
      "first = read()",
      "second = n",
    ],
    { first: 30, second: 2 },
  ],
  [
    "a dotted name above a local of its first part reads the global",
    ["first = box.x", "local box = { x = 9 }", "second = box.x"],
    { first: 5, second: 9 },
  ],
] as const;

describe("a name in a scene means the declaration that is written above it (I-3037)", () => {
  test.for(CASES)("%s", ([, lines, globals], context) => {
    const story = recordedScript(sceneOf(lines), context);

    expect(story.perform({ op: "run" })).toMatchObject({ stop: { kind: "ended" } });
    for (const [name, value] of Object.entries(globals)) {
      expect(story.perform({ op: "global", name }), name).toMatchObject({ ok: true, value });
    }
  });
});
