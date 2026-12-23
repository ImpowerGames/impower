import { describe, expect, test } from "vitest";
import { containmentFailures, errorFailures } from "./luauBrokenUnitChecks";
import { closersOf, inLuauWords, luauErrors, luauText, openBlocks, writtenBlocks, type LuauError } from "./luauBrokenUnitOracle";
import { BrokenUnitRunner } from "./luauBrokenUnitRun";
import { luauTokens } from "./luauBrokenUnitTokens";
import { breakUnit, editsOf, idOf, sample, STORY_AHEAD, type BaseUnit, type BrokenUnit } from "./luauBrokenUnits";

const STORY = "\nscene after\n  The story goes on.\nend\n";

function functionUnit(text: string): BaseUnit {
  return { name: "unit", text: `${text}\n${STORY}`, from: 0, to: text.length, kind: "function" };
}

function cutAfter(text: string, before: string): BrokenUnit {
  const unit = functionUnit(text);
  const from = text.indexOf(before) + before.length;
  const edit = editsOf(unit).find((edit) => edit.kind === "cut" && edit.from === from)!;
  return breakUnit({ unit, edit })!;
}

const UNFINISHED = cutAfter("function f()\n  local x = 1 + 2\n  local y = 3\nend", "1 +");
const none = () => false;
const criteriaOf = (broken: BrokenUnit, errors: readonly LuauError[]) => errorFailures(broken, errors, none).map(({ criterion }) => criterion);

describe("the broken-unit gate's error checks", () => {
  const [first] = UNFINISHED.first;

  test("accepts Luau's first error, alone or with later errors of Luau's kind", () => {
    expect(first!.message).toBe("Expected identifier when parsing expression, got 'local'");
    expect(criteriaOf(UNFINISHED, [first!])).toEqual([]);
    expect(criteriaOf(UNFINISHED, [first!, { offset: first!.offset + 6, message: "Malformed number" }])).toEqual([]);
  });

  test("fails a unit with no error, and says what Luau reports", () => {
    expect(errorFailures(UNFINISHED, [], none)).toEqual([
      { criterion: "1 reported", detail: "no error; Luau reports 7:3 Expected identifier when parsing expression, got 'local'" },
    ]);
  });

  test("does not count an error outside the unit, or one of Sparkdown's own rules, as reported", () => {
    expect(criteriaOf(UNFINISHED, [{ offset: 0, message: "Malformed number" }])).toEqual(["1 reported"]);
    expect(errorFailures(UNFINISHED, [first!], (message) => message === first!.message).map(({ criterion }) => criterion)).toEqual(["1 reported"]);
  });

  test("fails when Luau's first error has another message or start", () => {
    expect(criteriaOf(UNFINISHED, [{ ...first!, message: "Expected identifier when parsing expression, got 'x'" }])).toEqual(["2 first error"]);
    expect(criteriaOf(UNFINISHED, [{ ...first!, offset: first!.offset + 1 }])).toEqual(["2 first error"]);
  });

  test("fails an error before Luau's first that Luau does not report", () => {
    expect(criteriaOf(UNFINISHED, [{ offset: UNFINISHED.from, message: "Malformed number" }, first!])).toEqual(["2 nothing before it"]);
  });

  test("fails an error reported twice", () => {
    expect(criteriaOf(UNFINISHED, [first!, first!])).toEqual(["4 once"]);
  });

  test("fails a message Luau has no words for", () => {
    expect(criteriaOf(UNFINISHED, [first!, { offset: first!.offset + 6, message: "This function is missing its closing `end` keyword." }])).toEqual(["4 Luau's words"]);
  });
});

describe("the broken-unit gate's containment check", () => {
  const runner = new BrokenUnitRunner();
  const read = (broken: BrokenUnit, text = broken.text) => containmentFailures(broken, runner.parse(text), runner.parse(broken.whole.text)).map(({ detail }) => detail);

  test("accepts a function that keeps its own `end`, with the story after it unchanged", () => {
    expect(read(UNFINISHED)).toEqual([]);
  });

  test("fails a tree in which the function closes at an inner `end`", () => {
    const broken = cutAfter("function f()\n  if a then\n    x = 1 + 2\n  end\n  y = 2\nend", "1 +");
    expect(read(broken)).toEqual([]);
    expect(read(broken, broken.text.replace("if a then", "         "))).toEqual(["the `end` at 8:3 leaves 0 blocks open, not 1 block"]);
  });

  test("fails a tree in which the function's `end` closes nothing", () => {
    const withoutEnd = `${UNFINISHED.text.slice(0, UNFINISHED.to - "end".length)}   ${UNFINISHED.text.slice(UNFINISHED.to)}`;
    expect(read(UNFINISHED, withoutEnd)[0]).toMatch(/^the `end` at 8:1 closes no block/);
  });
});

describe("the broken-unit gate's reading of the story after a unit", () => {
  test("fails when a story statement takes the lines after it", () => {
    const runner = new BrokenUnitRunner();
    const text = "scene start\n  local a = 1 + 2\n  Hello.\nend\n";
    const unit: BaseUnit = { name: "story", text, from: 14, to: 29, kind: "statement" };
    const broken = breakUnit({ unit, edit: editsOf(unit).find((edit) => edit.kind === "cut" && text.slice(14, edit.from) === "local a = 1 +")! })!;
    const read = (text: string) => containmentFailures(broken, runner.parse(text), runner.parse(broken.whole.text)).map(({ detail }) => detail);
    expect(read(broken.text)).toEqual([]);
    expect(read(broken.text.replace("  Hello.", "  a = 1."))[0]).toMatch(/^the text after the unit is read as LuauSparkdownReassignment/);
  });
});

describe("the broken-unit gate's reading of Luau", () => {
  test("counts the blocks that Luau leaves open", () => {
    expect(openBlocks("function f()\n  if a then\n    x = 1\n  end")).toBe(1);
    expect(openBlocks("function f()\n  while a\n    x = 1\n  end")).toBe(1);
    expect(openBlocks("function f()\n  print(1\n  if a then\n    x = 1\n  end\nend")).toBe(0);
    expect(openBlocks("local x =")).toBe(0);
  });

  test("a return, or a stray else or until, leaves its block to its own `end`", () => {
    expect(openBlocks("function f()\n  return 1\n  local x = 2")).toBe(1);
    expect(openBlocks("function f()\n  else\n  x = 1\nend")).toBe(0);
    expect(openBlocks("function f()\n  until x")).toBe(1);
  });

  test("counts written pairs where Luau's recovery opens a second block for a loop", () => {
    const loop = "function f()\n  for for i = 1, 2 do\n  end\nend";
    expect([openBlocks(loop), writtenBlocks(loop)]).toEqual([1, 0]);
    expect(closersOf(loop, 0, "function", 0).map(({ open }) => open)).toEqual([[2, 1], [1, 0]]);
    expect(writtenBlocks("function f()\n  local x = if a then 1 else 2\nend")).toBe(0);
    expect(writtenBlocks("function function f()\nend")).toBe(0);
  });

  test("keeps every position of the document, and reads a named function without a parameter list", () => {
    const text = "Story.\nstore x = 1 +\nMore.\n";
    const luau = luauText(text, 7, 20, "statement");
    expect(luau).toBe("      \nlocal x = 1 +");
    expect(luauErrors(luau, 7, "statement")).toEqual([{ offset: 20, message: "Expected identifier when parsing expression, got <eof>" }]);
    expect(luauErrors("function f\n  local x = 1\nend", 0, "function")).toEqual([]);
    expect(luauErrors("local f = function\n  local x = 1\nend", 0, "function").map(({ message }) => message)).toEqual(["Expected '(' when parsing function, got 'local'"]);
  });

  test("knows Luau's messages from the pinned parser", () => {
    expect(inLuauWords("Expected ')' (to close '(' at line 3), got 'local'")).toBe(true);
    expect(inLuauWords("Incomplete statement: expected assignment or a function call")).toBe(true);
    expect(inLuauWords("Expected 'then' when parsing if then else expression")).toBe(false);
    expect(inLuauWords("Expected `do` after the `for` loop's condition. Write `for ... do`, the body, then `end`.")).toBe(false);
  });

  test("reads Luau's tokens, strings and comments whole", () => {
    expect(luauTokens("x ..= `a {b { 1 }} c` --[=[ ]] ]=] 0x1F [[z\n]]").map(({ text }) => text)).toEqual([
      "x", "..=", "`a {b { 1 }} c`", "--[=[ ]] ]=]", "0x1F", "[[z\n]]",
    ]);
  });
});

describe("the broken-unit gate's edits", () => {
  const unit = functionUnit("function f()\n  x = a + 1\nend");

  test("cuts each line at each token boundary, and deletes, duplicates and replaces its tokens", () => {
    const edits = editsOf(unit);
    const applied = (kind: string) =>
      edits.filter((edit) => edit.kind === kind && edit.where.startsWith("2:")).map((edit) => (unit.text.slice(0, edit.from) + edit.insert + unit.text.slice(edit.to)).split("\n")[1]);
    expect(applied("cut")).toEqual(["  x", "  x =", "  x = a", "  x = a +"]);
    expect(applied("delete")).toEqual(["   = a + 1", "  x  a + 1", "  x =  + 1", "  x = a  1", "  x = a + "]);
    expect(applied("duplicate")).toEqual(["  x x = a + 1", "  x = = a + 1", "  x = a a + 1", "  x = a + + 1", "  x = a + 1 1"]);
    expect(applied("reserve")).toHaveLength(2);
  });

  test("ends a story statement at its line, and lets an open bracket run on", () => {
    const story = (statement: string, before: string) => {
      const text = `scene start\n  ${statement}\n  Hello.\nend\n`;
      const from = text.indexOf(statement);
      const base: BaseUnit = { name: "story", text, from, to: from + statement.length, kind: "statement" };
      const at = text.indexOf(before) + before.length;
      const broken = breakUnit({ unit: base, edit: editsOf(base).find((edit) => edit.kind === "cut" && edit.from === at)! })!;
      return broken.text.slice(broken.from, broken.to);
    };
    expect(story("local a = 1 + 2", "1 +")).toBe("local a = 1 +");
    expect(story("local a = {\n    b = 1,\n  }", "b =")).toBe("local a = {\n    b =\n  }");
  });

  test("picks the same states for a unit whatever the other units are", () => {
    const other = { ...functionUnit("function g()\n  return 1\nend"), name: "other" };
    const alone = sample([unit], "seed", () => 1).edited.map(idOf);
    expect(alone).toHaveLength(2);
    expect(sample([other, unit], "seed", () => 1).edited.map(idOf).filter((id) => id.startsWith("unit"))).toEqual(alone);
  });

  test("compiles the broken text after an edit ahead of it as it compiles it cold", () => {
    const failures = new BrokenUnitRunner().check(UNFINISHED);
    expect(UNFINISHED.text.startsWith(STORY_AHEAD)).toBe(true);
    expect(failures).toEqual([]);
  }, 600_000);
});
