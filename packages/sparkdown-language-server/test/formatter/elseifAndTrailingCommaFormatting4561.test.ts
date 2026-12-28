import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { formatSource } from "./formatSource";
import { tokenChange } from "./tokenChanges";

const errors = vi.spyOn(console, "error");

beforeEach(() => {
  errors.mockClear();
});

afterEach(() => {
  expect(errors).not.toHaveBeenCalled();
});

const lines = (...text: string[]) => text.join("\n") + "\n";
const fn = (...body: string[]) =>
  lines("function f()", ...body.map((line) => (line ? `  ${line}` : line)), "end");

function expectFormat(source: string, expected: string) {
  const once = formatSource(source);
  expect(once).toBe(expected);
  expect(tokenChange(source, once)).toBeUndefined();
  expect(formatSource(once)).toBe(once);
}

describe("a fold to elseif drops exactly one end (I-3270)", () => {
  test("the inner end is on the else if line", () => {
    expectFormat(
      fn("if x == 1 then g()", "else if x ~= 3 then error() end", "end", "first = nil"),
      fn("if x == 1 then g()", "elseif x ~= 3 then error()", "end", "first = nil"),
    );
  });

  test("the inner end follows a statement on its line", () => {
    expectFormat(
      fn("if a then", "  b()", "else", "  if c then", "    d() end", "end"),
      fn("if a then", "  b()", "elseif c then", "  d()", "end"),
    );
  });

  test("both ends are on the else if line", () => {
    expectFormat(
      fn("if a then", "  b()", "else if c then d() end end"),
      fn("if a then", "  b()", "elseif c then d() end"),
    );
  });

  test("no space stands before the inner end", () => {
    expectFormat(
      fn("if a then b() else if c then d()end end", "if a then b() else if c then d()end", "end"),
      fn("if a then b() elseif c then d() end", "if a then b() elseif c then d()", "end"),
    );
  });

  test("both ends are on a line of their own", () => {
    expectFormat(
      fn("if a then", "  b()", "else", "  if c then", "    d()", "      end   end"),
      fn("if a then", "  b()", "elseif c then", "  d()", "end"),
    );
  });

  test("both ends follow a comment line", () => {
    expectFormat(
      fn("if a then", "  b()", "else", "  if c then", "    d() -- last", "  end end"),
      fn("if a then", "  b()", "elseif c then", "  d() -- last", "end"),
    );
  });

  test("the whole chain is on one line", () => {
    expectFormat(
      fn("if a then b()   else   if c   then d() else if e then g() end end   end"),
      fn("if a then b() elseif c then d() elseif e then g() end"),
    );
  });

  test("the condition and then are on lines of their own", () => {
    expectFormat(
      fn("if a then", "  b()", "else if", "  c", "  then d()end", "end"),
      fn("if a then", "  b()", "elseif c then d()", "end"),
    );
  });

  test("blank lines and a misplaced outer end settle in one format", () => {
    expectFormat(
      fn("if a then", "  b()", "else", "", "", "  if   c then", "    d()", "", "  end", "", "      end"),
      fn("if a then", "  b()", "elseif c then", "  d()", "", "end"),
    );
  });

  test.each([
    "if a then b() else --[[ x ]] if c then d() end end",
    "if a then b() else if c then d() end --[[ x ]] end",
    "if a then b() else if c then d() end; end",
  ])("an else that holds more than the if stays: %s", (line) => {
    expectFormat(fn(line), fn(line));
  });

  test("a range that holds only the else if line does not fold it", () => {
    const source = fn("if a then", "  b()", "else if c then", "    d()", "  end", "end");
    const range = { start: { line: 3, character: 0 }, end: { line: 4, character: 0 } };
    expect(formatSource(source, { range })).toBe(source);
  });

  const unfolded = ["if a then", "  b()", "else", "  if c then", "    d()"];
  test.each([
    ["the line break after the inner end", ["  end", "end"], 5, 5, false],
    ["the blank line after the inner end", ["", "  end", "", "end"], 7, 0, false],
    ["all of the lines that go", ["  end", "end"], 6, 0, true],
    ["all of the lines that go, blank lines too", ["", "  end", "", "end"], 8, 0, true],
  ])("a range that ends at %s folds only when it holds the whole deletion", (_, rest, line, character, folds) => {
    const source = fn(...unfolded, ...rest);
    const range = { start: { line: 3, character: 0 }, end: { line: line + 1, character } };
    const once = formatSource(source, { range });
    expect(once.includes("elseif")).toBe(folds);
    expect(tokenChange(source, once)).toBeUndefined();
  });
});

describe("a fold to elseif keeps the level of what holds the if (I-4473)", () => {
  const folded = (indent: string, before: string[], after: string[]) => {
    const at = (text: string[]) => text.map((line) => indent + line);
    expectFormat(
      lines(
        ...before,
        ...at(["if x then", "  One.", "else", "  if y then", "    Two.", "  end", "end"]),
        ...after,
      ),
      lines(...before, ...at(["if x then", "  One.", "elseif y then", "  Two.", "end"]), ...after),
    );
  };

  test("at the top level", () => folded("", [], []));
  test("in a scene", () => folded("  ", ["scene a"], ["end"]));
  test("in a branch", () => folded("    ", ["scene a", "  branch b"], ["  end", "end"]));
  test("in an option", () => folded("    ", ["scene a", "  * [Go]"], ["end"]));

  test("both ends are on one line after story text", () => {
    expectFormat(
      lines("scene a", "  if x then", "    One.", "  else", "    if y then", "      Two.", "    end end", "end"),
      lines("scene a", "  if x then", "    One.", "  elseif y then", "    Two.", "  end", "end"),
    );
  });

  test("two folds in a chain", () => {
    expectFormat(
      lines(
        "scene a",
        "  if x then",
        "    One.",
        "  else",
        "    if y then",
        "      Two.",
        "    else",
        "      if z then",
        "        Three.",
        "      end",
        "    end",
        "  end",
        "end",
      ),
      lines(
        "scene a",
        "  if x then",
        "    One.",
        "  elseif y then",
        "    Two.",
        "  elseif z then",
        "    Three.",
        "  end",
        "end",
      ),
    );
  });
});

describe("the trailing comma goes after the last entry and not in a comment (I-3431)", () => {
  test("the last entry of a list in a define has a comment", () => {
    const chime = (last: string, close: string) =>
      lines(
        "define synth.chime {",
        '  shape = "sine"',
        "  arpeggio = {",
        "    on = true,",
        "    steps = {",
        "      -- the quiet triangle note",
        "      { tone = 7 },",
        `      ${last}`,
        `    ${close}`,
        "  }",
        "}",
      );
    expectFormat(
      chime('{ tone = 2 + 2, shape = "triangle" } -- soft', "}"),
      chime('{ tone = 2 + 2, shape = "triangle" }, -- soft', "},"),
    );
  });

  test.each([
    ["a line comment", ["2 -- two"], ["2, -- two"]],
    ["a line comment with no space", ["2--two"], ["2, --two"]],
    ["wide space before the comment", ["2    -- two"], ["2, -- two"]],
    ["a block comment", ["2 --[[ two ]]"], ["2, --[[ two ]]"]],
    ["two comments", ["2 --[[ two ]] -- too"], ["2, --[[ two ]] -- too"]],
    ["comment lines below", ["2", "-- more", "", "--[[ and", "more ]]"], ["2,", "-- more", "", "--[[ and", "more ]]"]],
    ["a comma before the comment", ["2, -- two"], ["2, -- two"]],
    ["a semicolon before the comment", ["2; -- two"], ["2; -- two"]],
    ["a semicolon", ["2;"], ["2;"]],
    ["a comment mark in a string", ['"-- two"'], ['"-- two",']],
    ["a single-quoted string", ["'two' -- two"], ['"two", -- two']],
    ["only a comment", ["-- none"], ["-- none"]],
  ])("%s", (_, entry, expected) => {
    const table = (text: string[]) =>
      lines("local t = {", ...text.map((line) => (line ? `  ${line}` : line)), "}");
    expectFormat(table(entry), table(expected));
  });

  test("a nested table with a comment after its last entry and after its brace", () => {
    expectFormat(
      fn("local t = {", "  a = {1, 2 -- two", "  } -- a", "}"),
      fn("local t = {", "  a = {1, 2, -- two", "  }, -- a", "}"),
    );
  });
});
