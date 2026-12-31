import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromFiles, makeRuntimeStoryFromSource, runToEnd } from "./runtimeRecordingHarness";

const lines = (...text: string[]) => text.map((line) => `${line}\n`).join("");

const scene = (...body: string[]) => lines("scene start", ...body.map((line) => `  ${line}`), "end");

const inFunction = (...body: string[]) => lines("function f(n)", ...body.map((line) => `  ${line}`), "end") + scene("Got {f(9)}.");

describe("`\\` divides and rounds down (I-4659)", () => {
  test.for([
    ["7 \\ 2", "3"],
    ["-7 \\ 2", "-4"],
    ["7 \\ -2", "-4"],
    ["7.5 \\ 2", "3"],
    ["7\\2", "3"],
    ['"9" \\ "2"', "4"],
  ] as const)("%s is %s", ([expression, value], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(scene(`{${expression}}`), context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe(`${value}\n`);
  });

  test.for([
    ["1 + 9 \\ 2", "5"],
    ["9 \\ 2 + 1", "5"],
    ["9 \\ 2 * 3", "12"],
    ["3 * 9 \\ 2", "13"],
    ["20 \\ 3 \\ 2", "3"],
    ["50 \\ 3 ^ 2", "5"],
    ["3 ^ 2 \\ 2", "4"],
    ["-9 \\ 2", "-5"],
    ["9 \\ 2 .. 9 \\ 4", "42"],
    ["1 + 100 \\ 7 * 3 \\ 2 ^ 2 - 1", "10"],
  ] as const)("%s is %s, as it is with `//`", ([expression, value], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(scene(`{${expression}}`, `{${expression.replaceAll("\\", "//")}}`), context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe(`${value}\n${value}\n`);
  });

  test("`x \\= 2` halves `x`", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `store x = 9\nstore t = { x = 9, list = { 9 } }\n${scene("& x \\= 2", "& t.x\\=2", "& t.list[1] \\= 2", "{x} {t.x} {t.list[1]}", "x \\= 2", "{x}")}`,
      context,
    );
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("4 4 4\n2\n");
  });
});

describe("`\\` divides wherever code is read (I-4659)", () => {
  test("the ticket's script", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `store coins = 9\n\n${lines("function half(n)", "  return n \\ 2", "end")}\n${scene("& coins \\= 2", "You have {coins \\ 2} tickets, and half of seven is {half(7)}.")}`,
      context,
    );
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("You have 2 tickets, and half of seven is 3.\n");
  });

  test.for([
    ["a value of a declaration", `store half = 9 \\ 2\n${scene("{half}")}`, "4\n"],
    ["an `if` and an `elseif` on a story line", `store n = 9\n${scene("if n \\ 2 > 4 then", "  Many.", "elseif n \\ 2 == 4 then", "  Four.", "end")}`, "Four.\n"],
    ["an `until` on a story line", `store n = 9\n${scene("repeat", "  & n -= 1", "until n \\ 2 < 3", "{n}")}`, "5\n"],
    ["a `match` on a story line", `store n = 9\n${scene("match n \\ 2", "  | 4 => Four.", "  | other => Other.", "end")}`, "Four.\n"],
    ["a divert's arguments", `store n = 9\n${scene("-> next(n \\ 2)")}${lines("scene next(k)", "  {k}", "end")}`, "4\n"],
    ["a styled span", `store n = 9\n${scene("You have *{n \\ 2} tickets* now.")}`, "You have 4 tickets now.\n"],
    ["a `define` value and its function", `${lines("define hero {", "  power = 9", "  shares = { 9 \\ 2, 7 \\ 2 }", "  half()", "    return self.power \\ 2", "  end", "}", "define hero.ann {}")}${scene("{hero.ann.shares[1]} {hero.ann.shares[2]} {hero.ann:half()}")}`, "4 3 4\n"],
    ["a table", inFunction("local t = { n \\ 2, x = n \\ 3, [n \\ 4] = n }", "return t.x + t[1] + t[2]"), "Got 16.\n"],
    ["a string in backticks", inFunction("return `{n \\ 2} and {n\\3}`"), "Got 4 and 3.\n"],
    ["an `if` in a value", inFunction("return n \\ if n \\ 2 > 1 then 2 else 3"), "Got 4.\n"],
  ] as const)("%s", ([_name, source, shown], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe(shown);
  });

  test.for([
    ["plain text", "Pay {n \\ 2} coins", "Pay 4 coins"],
    ["with no spaces", "Pay {n\\2} coins", "Pay 4 coins"],
    ["before a string and a table", 'Pay {n \\"2"} and {({ n \\ 3 })[1]}', "Pay 4 and 3"],
    ["a styled span", "Pay *all {n \\ 2} coins* now", "Pay all 4 coins now"],
    ["the text in brackets", "Pay [{n \\ 2} coins] now", "Pay 4 coins"],
    ["before an arrow", "Pay {n \\ 2} -> start", "Pay 4"],
  ] as const)("an option's text: %s", ([_name, option, label], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(`store n = 9\n${scene("choose", `  * ${option}`, "    Paid.", "end")}`, context);
    expect(errorMessages).toEqual([]);
    story.ContinueMaximally();
    expect(story.currentChoices.map(({ text }) => text)).toEqual([label]);
  });

  test("a layout attribute's value", (context) => {
    const { story, errorMessages, root } = makeRuntimeStoryFromSource(
      `store n = 9\n${lines("layout hud {", "  column #child_gap={n \\ 2} {", '    text "Hi"', "  }", "}")}${scene("Hi.")}`,
      context,
    );
    expect(errorMessages).toEqual([]);
    runToEnd(story);
    expect(root.table.symbols.filter((name) => name.startsWith("__binding$")).map((name) => story.EvaluateFunction(name))).toEqual([4]);
  });

  test("a module file", (context) => {
    const files = new Map([
      ["main.sd", `run helper\n${scene("{half(9)} {third()}")}`],
      ["helper.sdm", lines("local held = 9 \\ 3", "function half(n)", "  n \\= 1", "  return n \\ 2", "end", "function third()", "  return held", "end")],
    ]);
    const { story, errorMessages } = makeRuntimeStoryFromFiles(files, context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("4 3\n");
  });
});

describe("`\\` at the end of a line (I-4659)", () => {
  test.for([
    ["a `return`", ["return n \\", "  2"]],
    ["a declaration, before a comment and a blank line", ["local half = n \\ -- by two", "", "  2", "return half"]],
    ["an assignment", ["n \\=", "  2", "return n"]],
    ["a condition", ["if n \\", "  2 > 1 then", "  return 4", "end", "return 0"]],
    ["the start of the next line", ["local half = n", "  \\ 2", "return half"]],
  ] as const)("in a function it carries the expression on: %s", ([_name, body], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(inFunction(...body), context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("Got 4.\n");
  });

  test.for([
    ["a line of text", ["You have {n \\", "  2} left."], "You have 4 left.\n"],
    ["a line of dialogue", ["ANN: You have {n \\", "  2} left."], "You have 4 left.\n"],
    ["a second interpolation on the line", ["Of {n} coins, {n \\", "  2} and {n \\", "  3} left."], "Of 9 coins, 4 and 3 left.\n"],
    ["inside brackets that close and open again", ["You have {math.max(({ 1 })[1], n) \\", "  2} left."], "You have 4 left.\n"],
  ] as const)("inside `{…}` it carries the expression on: %s", ([_name, body, shown], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(`store n = 9\n${lines("define character.ANN {", '  name = "Ann"', "}")}${scene(...body)}`, context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe(shown);
  });

  test.for([
    ["plain text", ["You wait \\", "for the train."], "You wait\nfor the train.\n"],
    ["after an interpolation", ["You have {n \\ 2} \\", "coins."], "You have 4\ncoins.\n"],
    ["after an escaped brace", ["Write \\{n \\", "coins."], "Write {n\ncoins.\n"],
    ["after a brace in a code span", ["Write `{` here \\", "coins."], "Write { here\ncoins.\n"],
    ["before a comment", ["You wait \\ // by the door", "for the train."], "You wait\nfor the train.\n"],
  ] as const)("in story text it still joins the next line: %s", ([_name, body, shown], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(`store n = 9\n${scene(...body)}`, context);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe(shown);
  });
});

test.for([
  ["`card \\= 2` assigns", "card \\= 2", "Now 4.\n"],
  ["`card\\= 2` assigns", "card\\= 2", "Now 4.\n"],
  ["`\\card = 2` is shown", "\\card = 2", "card = 2\nNow 9.\n"],
  ["a `\\=` later in the text shows `=`", "The card \\= 2.", "The card = 2.\nNow 9.\n"],
] as const)("on a story line without `&`, %s (I-4659)", ([_name, line, shown], context) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(`store card = 9\n${scene(line, "Now {card}.")}`, context);
  expect(errorMessages).toEqual([]);
  expect(runToEnd(story)).toBe(shown);
});

test.for([
  ["a mark", "A \\*star\\* {9 \\ 2}.", "A *star* 4.\n"],
  ["an option's bracket and brace", "A \\[b\\] \\{c\\}.", "A [b] {c}.\n"],
  ["a line's first word", "\\n = 2", "n = 2\n"],
  ["a quote in a string", '{"say \\"hi\\" " .. 9 \\ 2}', 'say "hi" 4\n'],
] as const)("`\\` before %s still escapes it (I-4659)", ([_name, line, shown], context) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(`store n = 9\n${scene(line)}`, context);
  expect(errorMessages).toEqual([]);
  expect(runToEnd(story)).toBe(shown);
});
