import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";
import { tokenChange } from "./tokenChanges";

const scene = (line: string) => `scene start\n  ${line}\nend\n`;
const fn = (line: string) => `function f()\n  ${line}\nend\n`;

function expectFormat(source: string, expected: string) {
  const once = formatSource(source);
  expect(once).toBe(expected);
  expect(tokenChange(source, once)).toBeUndefined();
  expect(formatSource(once)).toBe(once);
}

const expectUnchanged = (source: string) => expectFormat(source, source);

describe("the space after a block's end stays (I-4207)", () => {
  test.each([
    "do n = a end [[pic]]",
    "do n = a end (softly) he left",
    "do n = a end He left",
    "cycle | a | b end {n} coins.",
    "cycle | a | b end (softly) he left.",
    "cycle | a | b end [[pic]]",
    "cycle | a | b end ; he left.",
    "cycle | a | b end , he left.",
    "cycle | a | b end . he left.",
    "match x | 1: a | 2: b end {n} coins.",
    "cycle | a | cycle | c | d end {n} end {n}",
    "+ [Go] cycle | a | b end {n} coins.",
  ])("in an arm, on a line with the error for a block on one line: %s", (line) => {
    expectUnchanged(scene(`queue\n    | ${line}\n  end`));
  });

  test.each([
    ["do n = a end (f)()", "do n = a end (f)()"],
    ["do n = a end [[pic]]", "do n = a end [[pic]]"],
    ["do n = a end 'x'", 'do n = a end "x"'],
    ["while x do n = 1 end (g)()", "while x do n = 1 end (g)()"],
    ["return cycle | do n = 1 end (f)() | 2 end", "return cycle|do n=1 end (f)()|2 end"],
  ])("in a function: %s", (line, expected) => {
    expectFormat(fn(line), fn(expected));
  });

  test.each([
    ["g(function () return 1 end )", "g(function () return 1 end)"],
    ["g(cycle | 1 | 2 end , 3)", "g(cycle|1|2 end, 3)"],
    ["do n = a end ; g()", "do n = a end; g()"],
  ])("but not before closing punctuation in code: %s", (line, expected) => {
    expectFormat(fn(line), fn(expected));
  });
});

describe("text after a keyword stays as written (I-4537)", () => {
  test.each([
    ["if x then", "    Yes.\n  end"],
    ["queue", "    | One.\n  end"],
    ["label spot", "  Hi."],
    ["match n", "    | 0 => One.\n  end"],
  ])("after `%s`", (keyword, below) => {
    for (const text of [": Hi.", "Hello ,  there.", "n  =  (1+2)", "- a  dash"]) {
      const source = `scene start\n  ${keyword} ${text}\n${below}\nend\n`;
      expect(formatSource(source), text).toBe(source);
    }
  });
});

describe("the space between a string and the name after it stays (I-4300)", () => {
  const loop = "while n < 2 do n = n + 1 end n";
  const tightLoop = "while n<2 do n=n+1 end n";

  test.each([
    ['"x"', '"x"'],
    ["'x'", '"x"'],
    ["`x`", "`x`"],
    ["[[x]]", "[[x]]"],
  ])("in an alternator arm: %s", (string, formatted) => {
    expectFormat(
      fn(`return cycle | local n = 0 local s = ${string} ${loop} | 2 end`),
      fn(`return cycle|local n=0 local s=${formatted} ${tightLoop}|2 end`),
    );
  });

  test.each([
    ["for i = 1, 2 do n = 2 end n", "for i=1,2 do n=2 end n"],
    ["if true then n = 2 end n", "if true then n=2 end n"],
    ["do n = 2 end n", "do n=2 end n"],
    ["n = 2", "n=2"],
  ])("before %s", (rest, formatted) => {
    expectFormat(
      fn(`return cycle | local n = 0 local s = "x" ${rest} | 2 end`),
      fn(`return cycle|local n=0 local s="x" ${formatted}|2 end`),
    );
  });

  test("before an operator word", () => {
    expectFormat(fn('return cycle | n = "x" and 5 | 2 end'), fn('return cycle|n="x" and 5|2 end'));
  });

  test("in an arm in braces on a dialogue line", () => {
    expectFormat(
      scene(`A: Hi {cycle | local n = 0 local s = "x" ${loop} | 2 end}`),
      scene(`A: Hi {cycle|local n=0 local s="x" ${tightLoop}|2 end}`),
    );
  });

  test("on a statement line and in a function body", () => {
    expectUnchanged(scene('& local s = "x" n = 2'));
    expectUnchanged(fn(`local s = "x" while n < 2 do n = n + 1 end`));
  });
});

describe("the space between text and a comment stays (I-4393)", () => {
  const texts = ["Hello.", "Hello..", "Hello...", "Hello!", "Hello (", "HERO: Hello.", "+ [Go] Hello."];
  const comments = ["// note", "/* note */", "/* note */ World."];

  test.each(texts.flatMap((text) => comments.map((comment) => `${text} ${comment}`)))("%s", (line) => {
    expectUnchanged(scene(line));
    expectUnchanged(`${line}\n`);
  });

  test("before a comment over several lines", () => {
    expectUnchanged("scene start\n  Hello. /* a note\n  over two lines. */\nend\n");
  });

  test("a wider gap becomes one space, and joined text stays joined", () => {
    expectFormat(scene("Hello.   // note"), scene("Hello. // note"));
    expectUnchanged(scene("Hello.// note"));
  });
});

describe("=> is never split (I-4205)", () => {
  test.each([
    ["a=>1", "a => 1"],
    ["v => 1", "v => 1"],
    ["local v => 1", "local v => 1"],
    ["local v = a => 1", "local v = a => 1"],
    ["local v = a=>1", "local v = a => 1"],
  ])("in a function: %s", (line, expected) => {
    expectFormat(fn(line), fn(expected));
  });

  test("on a statement line", () => {
    expectFormat(scene("& a=>1"), scene("& a => 1"));
  });

  test("in a type", () => {
    expectUnchanged("type F = (a) => b\n");
  });

  test("in arms the grammar cannot read", () => {
    const once = formatSource(
      "function f(x)\n  local v = match x\n    | a => 1\n    | b => 2\n  end\n  return v\nend\n",
    );
    expect(once).toContain("| a => 1\n");
    expect(once).toContain("| b => 2\n");
  });

  test("two operators the author wrote apart stay apart", () => {
    expectUnchanged(fn("a = > 1"));
  });
});

test("a call and an index stay joined to what they follow", () => {
  expectUnchanged(fn("f(x) t[1] = 2"));
  expectFormat(fn("f (x) t [1] = 2"), fn("f(x) t[1] = 2"));
  expectFormat(fn("f{1}"), fn("f{ 1 }"));
  expectUnchanged(fn("local s = f[[x]]"));
});
