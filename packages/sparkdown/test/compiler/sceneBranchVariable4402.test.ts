import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { loadOfficialLuauVm } from "../luau-conformance/officialLuauVm";
import { collectDiagnostics, makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { dumpTree, parseSource, stripAnsi } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const luau = await loadOfficialLuauVm();

const PLAIN = { scene: "value", branch: "valued" } as const;
type Word = keyof typeof PLAIN;
const WORDS: Word[] = ["scene", "branch"];

const NUMBER = "1";
const TEXT = '"a"';
const TABLE = "tbl()";
const CALLED = "fn()";

const FORMS: [string, string][] = [
  ["W=2", NUMBER],
  ["W = 2", NUMBER],
  ["W = W + 1", NUMBER],
  ["W+=1", NUMBER],
  ["W += 1", NUMBER],
  ["W -= 1", NUMBER],
  ["W *= 3", NUMBER],
  ["W /= 2", NUMBER],
  ["W %= 2", NUMBER],
  ["W ^= 2", NUMBER],
  ['W ..= "b"', TEXT],
  ["W, x = 1, 2", NUMBER],
  ["W , x = 1, 2", NUMBER],
  ["x, W = 1, 2", NUMBER],
  ["W.x = 2", TABLE],
  ["W .x = 2", TABLE],
  ["W[1] = 2", TABLE],
  ["W [1] = 2", TABLE],
  ["W:m().x = 2", TABLE],
  ["W (1).x = 2", CALLED],
  ["W --[[c]] = 2", NUMBER],
  ["W--[[c]]= 2", NUMBER],
  ["W --[[c]] += 2", NUMBER],
  ["W --[[c]] .x = 2", TABLE],
  ["W --[[c]] , x = 1, 2", NUMBER],
];

const written = (form: string, word: string): string => form.replaceAll("W", word);
const EACH = WORDS.flatMap((word) => FORMS.map(([form, start]) => ({ line: written(form, word), word, form, start })));

const FLOOR_DIVISION = WORDS.map((word) => ({ line: `${word} \\= 2`, word, form: "W \\= 2" }));

const PLACES: Record<string, (line: string, name: string) => string> = {
  "a function's body": (line, name) => `function f(${name}: any, x: any)\n  ${line}\n  return ${name}\nend\n`,
  "a function's body, at column 0": (line, name) => `function f(${name}: any, x: any)\n${line}\n  return ${name}\nend\n`,
  "a block of a function": (line, name) => `function f(${name}: any, x: any)\n  if x then\n    ${line}\n  end\n  return ${name}\nend\n`,
  "a block of a function, at column 0": (line, name) => `function f(${name}: any, x: any)\n  if x then\n${line}\n  end\n  return ${name}\nend\n`,
  "a `do` block of a scene": (line) => `scene start\n  do\n    ${line}\n  end\n  After.\nend\n`,
  "a `do` block of a scene, at column 0": (line) => `scene start\n  do\n${line}\n  end\n  After.\nend\n`,
  "an `&` line": (line) => `scene start\n  & ${line}\n  After.\nend\n`,
  "a scene's line": (line) => `scene start\n  ${line}\n  After.\nend\n`,
  "a scene's line, at column 0": (line) => `scene start\n${line}\n  After.\nend\n`,
  "a branch's line": (line) => `scene start\n  branch inner\n    ${line}\n    After.\n  end\nend\n`,
};

interface FlowBlock {
  name: string;
  text: string;
}

function flowBlocks(text: string): FlowBlock[] {
  const found: FlowBlock[] = [];
  parseSource(text).iterate({
    enter: ({ name, from, to }) => void (/^(?:Scene|Branch)(?:Block)?$/.test(name) && found.push({ name, text: text.slice(from, to).trim() })),
  });
  return found;
}

const header = (text: string) => flowBlocks(text).filter(({ name }) => !name.endsWith("Block")).map((block) => block.text);
const messages = (text: string): string[] => collectDiagnostics(text).errorMessages;

const HELPERS =
  'function tbl()\n  local t: any = { 1, x = 1 }\n  function t:m() return self end\n  return t\nend\nfunction fn()\n  local t: any = tbl()\n  return function(n: any) return t end\nend\nfunction show(v: any, x: any)\n  if type(v) == "function" then v = v(1) end\n  if type(v) == "table" then return `{v[1]} {v.x} {x}` end\n  return `{v} {x}`\nend\n';

const inFunction = ({ line, word, start }: (typeof EACH)[number], name: string) => `function ${name}()\n  local ${word}: any, x: any = ${start}, 0\n${line}\n  return show(${word}, x)\nend\n`;

const LUAU_VALUES = EACH.map((form) => {
  const run = luau(`${HELPERS}${inFunction(form, "f")}return f()`);
  expect(run.error, form.line).toBeNull();
  return `${form.line} | ${run.returned.replace(/^"|"$/g, "")}`;
});

function play(text: string, context: RecordingContext): string[] {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  expect(errorMessages).toEqual([]);
  return story.ContinueMaximally().trim().split("\n");
}

const labelled = (output: string[]) => output.map((value, i) => `${EACH[i]!.line} | ${value}`);

describe("a line that assigns to a variable named `scene` or `branch` opens no scene or branch", () => {
  describe.each(Object.entries(PLACES))("in %s", (_place, place) => {
    test.each([...EACH, ...FLOOR_DIVISION])("$line", ({ line, form, word }) => {
      const text = place(line, word);
      const plain = place(written(form, PLAIN[word]), PLAIN[word]);
      expect(flowBlocks(text)).toEqual(flowBlocks(plain).map((block) => ({ ...block, text: block.text.replaceAll(PLAIN[word], word) })));
      expect(stripAnsi(dumpTree(text))).not.toContain("ERROR");
      const found = messages(text);
      for (const code of ["unclosed-scene", "unclosed-branch", "text-after-header"]) expect(found.join("\n")).not.toContain(code);
    });
  });

  test("with Luau's values in a function's body", (context) => {
    const functions = EACH.map((form, i) => inFunction(form, `f${i}`)).join("");
    expect(labelled(play(`${HELPERS}${functions}scene start\n${EACH.map((_, i) => `  {f${i}()}`).join("\n")}\nend\n`, context))).toEqual(LUAU_VALUES);
  });

  test("with Luau's values on an `&` line", (context) => {
    const lines = EACH.map(({ line, word, start }) => `  & ${word}, x = ${start}, 0\n  & ${line}\n  {show(${word}, x)}`).join("\n");
    expect(labelled(play(`${HELPERS}scene start\n  local scene: any = 0\n  local branch: any = 0\n  local x: any = 0\n${lines}\nend\n`, context))).toEqual(LUAU_VALUES);
  });
});

describe("a header stays one", () => {
  const AFTER_WORD = ["", " ", " st", " next", " next # tag", " next -- note", " -- note", " # tag", " next(a, b)", " scene", " --[[c]] next"];

  test.each(AFTER_WORD)("`scene%s`", (rest) => {
    const line = `scene${rest}`;
    expect(header(`scene one\n  One.\n${line}\n  Two.\nend\n`)).toEqual(["scene one", line.trim()]);
    expect(messages(`scene one\n  One.\n${line}\n  Two.\nend\n`)[0]).toBe("unclosed-scene");
  });

  test.each(AFTER_WORD)("`branch%s`", (rest) => {
    const line = `branch${rest}`;
    const text = `scene start\n  One.\n${line}\n  Two.\nend\nend\n`;
    expect(header(text)).toEqual(["scene start", line.trim()]);
    expect(messages(text)).toEqual([]);
  });

  test.each(AFTER_WORD)("and ends what is open above it: `scene%s`", (rest) => {
    const line = `scene${rest}`;
    const brackets = /^ (?:st|next|scene)/.test(rest) ? ["function f()\n  local a = (1", "function f()\n  local a = { 1,"] : [];
    for (const open of [...brackets, "function f()\n  if a then", "function f()\n  a = 1 +", "scene one\n  if a then"]) {
      expect(header(`${open}\n${line}\n  Two.\nend\n`).at(-1), open).toBe(line.trim());
    }
  });

  test.each(WORDS)("with text after the name of a `%s`, an operator too", (word) => {
    const text = `scene start\n  One.\n${word} next = 2\n  Two.\nend\n`;
    expect(header(text)).toEqual(["scene start", `${word} next = 2`]);
    expect(messages(text).join("\n")).toContain("text-after-header");
  });
});

describe.each(WORDS)("an assignment to `%s` that is not finished or not valid is no header", (word) => {
  test.each(["W =", "W +=", "W .x =", "W (x) = 2"])("on a scene's line: `%s`", (form) => {
    const text = `scene one\n${written(form, word)}\n  After.\nend\n`;
    expect(header(text)).toEqual(["scene one"]);
    expect(messages(text).join("\n")).not.toMatch(/unclosed-scene|text-after-header/);
  });

  test.each(["W =", "W .x =", "W [1] =", "W --[[c]] =", "W (x) = 2", "W (x), x = 1, 2"])("in a function, with the message of any other name: `%s`", (form) => {
    for (const indent of ["", "  "]) {
      const body = (name: string) => `function f(${name}: any, x: any)\n${indent}${written(form, name)}\nend\nscene start\n  After.\nend\n`;
      expect(header(body(word))).toEqual(["scene start"]);
      const found = messages(body(word));
      expect(found.length).toBeGreaterThan(0);
      expect(found).toEqual(messages(body(PLAIN[word])).map((message) => message.replaceAll(PLAIN[word], word)));
    }
  });
});

describe("a call in a function that begins its line with a variable named `scene` or `branch` opens no scene or branch", () => {
  const CALLS = ["W(x)", "W (x)", "W:m()", "W :m()", "W.m()", "W .m()", "W 'a'", 'W "a"', "W [[a]]", "W {1}", "W --[[c]] (x)", "W (x):m()", "W <<number>>(x)", "W --[[c]] <<number>>(x)"];

  test.each(WORDS.flatMap((word) => CALLS.map((form) => ({ line: written(form, word), word, form }))))("$line", ({ line, word, form }) => {
    for (const [, place] of Object.entries(PLACES).filter(([name]) => name.includes("function"))) {
      const text = `${place(line, word)}scene start\n  After.\nend\n`;
      const plain = `${place(written(form, PLAIN[word]), PLAIN[word])}scene start\n  After.\nend\n`;
      expect(header(text)).toEqual(["scene start"]);
      expect(stripAnsi(dumpTree(text))).not.toContain("ERROR");
      expect(messages(text)).toEqual(messages(plain));
      expect(messages(text)).toEqual([]);
    }
  });
});

const STORY = `function f(scene: any, branch: any, x: any)\n${FORMS.map(([form]) => written(form, "scene")).join("\n")}\n  if x then\n${FORMS.map(([form]) => written(form, "branch")).join("\n")}\n  end\nend\nscene start\n  local scene: any = 1\nscene = 2\n  scene .x = 2\n  & branch --[[c]] = 2\n  branch inner\n    branch += 1\n    branch [1] = 2\n  end\nend\nscene next # tag\n  After.\nend\n`;

test("both engines read these forms alike", async () => {
  const { divergences } = await compareEnginesFull(STORY);
  expect(divergences.length, formatDivergences(STORY, divergences.slice(0, 5))).toBe(0);
});

test("an edit gives the tree and the annotations of a cold parse", () => {
  const editor = new Editor(openRegistry(URI, STORY), URI, STORY);
  for (const match of STORY.slice(STORY.indexOf("scene start")).matchAll(/[+]?=|--\[\[c\]\]|next|inner/g)) {
    const from = STORY.indexOf("scene start") + match.index;
    editor.replace(from, from + match[0].length, "");
    expectParity(editor.registry, URI, editor.text, `without ${match[0]} at ${from}`);
    editor.replace(from, from, match[0]);
    expectParity(editor.registry, URI, STORY, `with ${match[0]} at ${from} again`);
  }
});
