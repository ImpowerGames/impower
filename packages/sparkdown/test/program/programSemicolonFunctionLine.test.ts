import { describe, expect, it } from "vitest";
import { programCompiler } from "./programHarness";

const MAIN = "file://proj/main.sd";
const A = "file://proj/scripts/a.sd";

const lines = (...text: string[]) => [...text, ""].join("\n");

const menu = lines("store g = 0", "", "scene start", "  & g = api.make()", "  Before.", "end");

const shared =
  "& store api = { make = function() return function() return 2 end end }; function api.f() return function() return 7 end end";

const bodyLines = (text: string) => {
  const quiet = console.warn;
  console.warn = () => {};
  try {
    const program = programCompiler({ [MAIN]: menu, [A]: text }, { seedBuiltinsIntoStory: true }).compile(
      MAIN,
    ).program;
    const root = program.chunks!;
    const out: number[] = [];
    for (const seq of root.sequences()) {
      if (seq.uri !== A || seq.owner < 0) continue;
      for (let entry = 0; entry < seq.arrays.lineStarts.length; entry += 1) {
        out.push(root.lineOf(seq, entry));
      }
    }
    return out;
  } finally {
    console.warn = quiet;
  }
};

describe("a function written after a semicolon on a script's line", () => {
  it("places every function body on the line when it is the script's first", () => {
    expect(bodyLines(lines(shared))).toEqual([0, 0, 0, 0]);
  });

  it("places every function body on the line when a line is above it", () => {
    expect(bodyLines(lines("store z = 1", shared))).toEqual([1, 1, 1, 1]);
  });
});
