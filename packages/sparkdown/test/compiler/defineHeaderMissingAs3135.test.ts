import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { programCompiler } from "../program/programHarness";

const MAIN = "inmemory:///main.sd";

const compile = (text: string): SparkProgram =>
  programCompiler({ [MAIN]: text }, { seedBuiltinsIntoStory: true }).compile()
    .program;

const errors = (header: string) =>
  Object.values(
    compile(`${header}\n  letter_pause = 0.04\nend\n\nscene start\n  Hi.\n  fin\nend\n`)
      .diagnostics ?? {},
  )
    .flat()
    .filter((d) => d.severity === 1)
    .map(
      (d) =>
        `${d.range.start.line}:${d.range.start.character}-${d.range.end.character} ${typeof d.message === "string" ? d.message : d.message.value}`,
    );

describe("a define header missing `as`", () => {
  test("a built-in kind name gets one diagnostic naming `as`", () => {
    expect(errors("define display typewriter with")).toEqual([
      "0:7-25 This define header is missing `as` between `display` and `typewriter`: `define display as typewriter with`.",
    ]);
  });

  test("any other name gets the same diagnostic", () => {
    expect(errors("define hero typewriter with")).toEqual([
      "0:7-22 This define header is missing `as` between `hero` and `typewriter`: `define hero as typewriter with`.",
    ]);
  });

  test("the header written with `as` compiles cleanly", () => {
    expect(errors("define display as typewriter with")).toEqual([]);
  });

  test("a word after a parent is not read as a missing `as`", () => {
    const reported = errors("define hero as character typewriter with");
    expect(reported.some((e) => e.includes("missing `as`")), reported.join("\n")).toBe(false);
    expect(reported.length, reported.join("\n")).toBeGreaterThan(0);
  });

  test("an `as` whose parent is missing is not read as a missing `as`", () => {
    const reported = errors("define bell as  with");
    expect(reported.some((e) => e.includes("missing `as`")), reported.join("\n")).toBe(false);
  });

  test("a second `with` is not read as a parent", () => {
    const reported = errors("define hero with with");
    expect(reported.some((e) => e.includes("missing `as`")), reported.join("\n")).toBe(false);
    expect(reported.some((e) => e.includes("after `with`")), reported.join("\n")).toBe(true);
  });

  test("two words before `with` are not read as a missing `as`", () => {
    const reported = errors("define hero typewriter extra with");
    expect(reported.some((e) => e.includes("missing `as`")), reported.join("\n")).toBe(false);
    expect(reported.length, reported.join("\n")).toBeGreaterThan(0);
  });
});
