import vm from "node:vm";
import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { parseSource } from "./grammarSnapshot";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { programCompiler } from "../program/programHarness";

const MAIN = "inmemory:///main.sd";

const compile = (text: string): SparkProgram =>
  programCompiler({ [MAIN]: text }, { seedBuiltinsIntoStory: true }).compile()
    .program;

const errors = (header: string) => errorsIn(`${header}\n  letter_pause = 0.04\nend`);

const errorsIn = (define: string) =>
  Object.values(
    compile(`${define}\n\nscene start\n  Hi.\n  fin\nend\n`).diagnostics ?? {},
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

  test("a method on the header line still reads as a method", () => {
    for (const define of [
      "define display typewriter with render() return 1 end end",
      "define display typewriter with --[[note]] render() return 1 end end",
      "define display typewriter with --[[a]] --[[b]]render() return 1 end end",
    ]) {
      expect(errorsIn(define), define).toEqual([
        "0:7-25 This define header is missing `as` between `display` and `typewriter`: `define display as typewriter with`.",
      ]);
      expect(parseSource(define).toString(), define).toContain("LuauMethodDefinition");
    }
  });

  test("a parent named with an `@` part keeps a method on the header line", () => {
    for (const parent of ["with@night", "as@night"]) {
      expect(errorsIn(`define X ${parent} with render() return 1 end end`), parent).toEqual([
        `0:7-${9 + parent.length} This define header is missing \`as\` between \`X\` and \`${parent}\`: \`define X as ${parent} with\`.`,
      ]);
    }
  });

  test("a header whose name was erased is not read as a missing `as`", () => {
    const reported = errors("define as tone with");
    expect(reported.some((e) => e.includes("missing `as`")), reported.join("\n")).toBe(false);
    expect(parseSource("define as tone with\nend\n").toString()).not.toContain("LuauInheritanceMissingAs");
  });

  test("the corrected header is still named when an unread token follows `with`", () => {
    const reported = errorsIn("define X typewriter with )\nend");
    expect(reported[0]).toBe(
      "0:7-19 This define header is missing `as` between `X` and `typewriter`: `define X as typewriter with`.",
    );
  });

  test("a header the begin does not finish opens no method on its line", () => {
    for (const define of [
      "define X with with f() return 1 end end",
      "define X as with f() return 1 end end",
      "define X typewriter --[[note]] with f() return 1 end end",
      "define X true with f() return 1 end end",
      "define X nil with f() return 1 end end",
    ]) {
      expect(parseSource(define).toString(), define).not.toContain("LuauMethodDefinition");
    }
    expect(parseSource("define X typewriter with f() return 1 end end").toString()).toContain(
      "LuauMethodDefinition",
    );
  });

  test("an unfinished header with trailing spaces is read without backtracking", () => {
    const line = `define display${" ".repeat(64)}`;
    const matched = vm.runInNewContext(
      'new RegExp(begin, "muy").exec(line)?.[0]',
      { begin: grammar.repository.LuauDefine.begin, line },
      { timeout: 1000 },
    );
    expect(matched).toBe(line);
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
