// @vitest-environment node
import { describe, expect, test, vi } from "vitest";
import { formatSource } from "../formatter/formatSource";
import { compileProject, labelsAt } from "./completionHarness";

vi.setConfig({ testTimeout: 600_000 });

const lines = (...text: string[]) => text.map((line) => `${line}\n`).join("");

const labelsIn = (source: string) => labelsAt(source, { program: compileProject(source.replaceAll("@0", "")) });

const inScene = (...body: string[]) => lines("store coins = 9", "", "scene start", ...body.map((line) => `  ${line}`), "end");

const inFunction = (...body: string[]) => lines("store coins = 9", "", "function f(count)", ...body.map((line) => `  ${line}`), "end");

const asSlashes = (source: string) => source.replaceAll("\\=", "//=").replaceAll("\\", "//");

describe("completions after a floor division are those after `//` (I-4659)", () => {
  test.each([
    ["after `& coins \\= `", inScene("& coins \\= @0")],
    ["after `& coins = coins \\ `", inScene("& coins = coins \\ @0")],
    ["after `\\=` in a function", inFunction("coins \\= @0")],
    ["after `\\` in a function", inFunction("return coins \\ @0")],
    ["after `\\` in a line of text", inScene("You have {coins \\ @0} left.")],
    ["after `\\` in a condition", inScene("if coins \\ @0 > 1 then", "  Many.", "end")],
    ["after a loop's bound where `\\=` stands for its `=`", inFunction("for i \\= 1, @0 do", "end")],
    ["after `\\` at the end of the line above", inFunction("return coins \\", "  @0")],
  ])("%s", (_, source) => {
    const labels = labelsIn(source);
    expect(labels).toContain("coins");
    expect(labels).toEqual(labelsIn(asSlashes(source)));
  });
});

describe("Format Document leaves a line that divides with `\\` as it leaves one with `//` (I-4659)", () => {
  test.each([
    ["spaced", inFunction("coins \\= 2", "return coins \\ 2 + count \\ 3")],
    ["tight", inFunction("coins\\=2", "return coins\\2")],
    ["over two lines", inFunction("local half = coins \\", "  2", "return half", "  \\ 2")],
    ["in a scene", inScene("& coins \\= 2", "& coins = coins\\2", "You have *{coins \\ 2} coins* and {coins\\3}.", "if coins \\ 2 > 1 then", "  Many.", "end")],
    ["in a layout", lines("layout hud {", "  column #child_gap={coins \\ 2} {", '    text "{coins\\3}"', "  }", "}")],
  ])("%s", (_, source) => {
    expect(asSlashes(formatSource(source))).toBe(formatSource(asSlashes(source)));
  });

  test("a spaced line is left as it is written", () => {
    const source = inFunction("coins \\= 2", "return coins \\ 2");
    expect(formatSource(source)).toBe(source);
  });
});
