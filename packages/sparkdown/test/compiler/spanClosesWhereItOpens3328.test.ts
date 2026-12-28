import type { SyntaxNode } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { parseSource } from "./grammarSnapshot";

const PIECES = [
  "*", "**", "/", "//", "_", "-", "--", "^", "~~", "::",
  "a", "word", "5", " ", " ", " ", ".", ",", "'", "\"", "(", ")",
  "{x}", "{t[1]}", "{#{{1}}}", "{[[a]]}", "{x -- c}", "{",
  "<b>", "</b>", "<b", "[[x]]", "[[", "((y))", "`c`", "`",
  "/* c */", "/*", " // c", " > ", " >> ", " \\ ", " -> next", " .. ", "|", " end", "[", "]", " #t",
  "\\]", "\\[", "\\*", "\\{", "\\->", "x",
  "{) > b}", "{] | b}", "{end > b}", "{x until}", "{if a then b else c}", "{function() end}",
  "{{x} > b}", "{{x}}", "{{1} | 2}", "{@/\"/}", "{\"}\"}", "{'{'}", "{f(x)}", "{f(g(x))}", "{(a}",
  "{a = 1}", "{a :: T}", "{f<<T>>()}", "{--[[c]] x}", "{x --[[c]] [b}", "{x /*c*/}", "{ {1} }",
  "{`a{b}`}", "{x -- c *}", "{\"a\" .. b}", "{) /*c*/ > b}", "{{x /*c*/} ] b}", "{end --[[c]] [b}",
  "{[1] > b}", "{1[2] > b}", "{true[1] | b}", "{t[1]}", "{f(x)[1]}",
  "{1e2[1] > b}", "{0x[1] | b}", "{new Foo[1] > b}", "{-> foo[1] > b}", "{:b[1] > c}", "{: (x > b) > c}", "{x:upper()}", "{1e+_1[1] > b}", "{1_._1[1] > b}", "{--[[c]] 1e+_1[1] > b}", "{y:true(1 > b) > c}", "{1e+_1:nil(1 > b) > c}", "for ", "{\"rgb(1\"}", "{'hsl(1'}", "{`rgba(1`}", "{[[hsla(1]]}", "{(\"rgb(1\") }", "{--[[x]] (\"rgb(1\") }", "café", "é", "—", " end ", "end", "-5", "-.5", "::",
];

const random = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

const lineFrom = (next: () => number) => {
  let line = "A ";
  const length = 3 + Math.floor(next() * 12);
  for (let i = 0; i < length; i++) line += PIECES[Math.floor(next() * PIECES.length)];
  return line;
};

const HIDING: ((inner: string) => string)[] = [
  () => `"}*"`, () => "'}* '", () => "`}*`", () => "@`}*`", () => "x:match(@/}*/)", () => "x:match(@/`}*/)",
  () => "[[}*]]", () => "[=[ }*\"]=]", () => "[==[}* ]=]]==]", () => "[====[}*]====]", () => "x --[[}*]]", () => "x /* }* */",
  (inner) => `\`a {${inner}} b\``, (inner) => `@\`a {${inner}} b\``, (inner) => `f(${inner})`, (inner) => `f({ a = ${inner} })`,
  (inner) => `if x then ${inner} else y`, (inner) => `${inner} .. x`,
];

const hidingCode = (next: () => number, depth: number): string =>
  HIDING[Math.floor(next() * HIDING.length)]!(depth > 0 ? hidingCode(next, depth - 1) : "x");

const PLACES: [where: string, script: (line: string) => string][] = [
  ["a display line", (line) => `scene start\n  ${line}\nend\n`],
  ["choice text", (line) => `scene start\n  choose\n    + ${line}\n      Done.\n  end\nend\n`],
  ["a suppression", (line) => `scene start\n  choose\n    + [${line}] x\n      Done.\n  end\nend\n`],
  ["choice text after a suppression", (line) => `scene start\n  choose\n    + [x] ${line}\n      Done.\n  end\nend\n`],
  ["an alternator's arm", (line) => `scene start\n  queue\n    | cycle | ${line} | b end\n  end\nend\n`],
  ["a glued alternator's arm", (line) => `scene start\n  x .. cycle|${line}|b .. y\nend\n`],
];

const SPAN = /^(?:Arm|GluedArm|ChoiceStart|ChoiceOnly|ChoiceInner)?(?:Nested)?(?:Bold|Italic|Underline|Strikethrough|Centered|EmphasisTilde|EmphasisColon)$/;

const holdsBrokenInterpolation = (source: string, span: SyntaxNode): boolean => {
  let broken = false;
  span.cursor().iterate((node) => {
    if (node.name !== "LuauInterpolatedStringExpression") return;
    const last = node.node.lastChild;
    if (last?.name !== "LuauInterpolatedStringExpression_end" || source.slice(last.from, last.to) !== "}") broken = true;
  });
  return broken;
};

const unclosedSpans = (source: string): string[] => {
  const unclosed: string[] = [];
  parseSource(source).iterate({
    enter: (node) => {
      if (!SPAN.test(node.name)) return;
      let closed = false;
      let entered = false;
      node.node.cursor().iterate((child) => {
        if (!entered) {
          entered = true;
          return true;
        }
        if (SPAN.test(child.name)) return false;
        if (child.name === "SpanCloseMark" && child.to === node.to) closed = true;
        return true;
      });
      if (!closed && !holdsBrokenInterpolation(source, node.node)) unclosed.push(`${node.name} ${JSON.stringify(source.slice(node.from, node.to))}`);
    },
  });
  return unclosed;
};

describe("a span the grammar opens ends at its closing run, unless it holds an interpolation that its code ends before its brace (I-3328)", () => {
  test.each(PLACES)("in %s, over generated lines of marks, units and region ends", (_where, script) => {
    const next = random(3328);
    const unclosed: string[] = [];
    for (let i = 0; i < 400; i++) {
      const source = script(lineFrom(next));
      unclosed.push(...unclosedSpans(source).map((span) => `${span} in ${JSON.stringify(source)}`));
    }
    expect(unclosed).toEqual([]);
  });

  test.each(PLACES)("in %s, over an interpolation whose code hides a brace and a mark (I-4058)", (_where, script) => {
    const next = random(4058);
    const unclosed: string[] = [];
    for (let i = 0; i < 400; i++) {
      const source = script(`A *{${hidingCode(next, 3)}} c`);
      unclosed.push(...unclosedSpans(source).map((span) => `${span} in ${JSON.stringify(source)}`));
    }
    expect(unclosed).toEqual([]);
  });
});
