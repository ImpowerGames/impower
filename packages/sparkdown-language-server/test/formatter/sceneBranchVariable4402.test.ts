import { describe, expect, test } from "vitest";
import { collectDiagnostics } from "@impower/sparkdown/test/runtime/runtimeTestHarness";
import { formatSource } from "./formatSource";

const WORDS = ["scene", "branch"];

const TIGHT: [string, string][] = [
  ["W=2", "W = 2"],
  ["W+=1", "W += 1"],
  ["W-=1", "W -= 1"],
  ["W*=2", "W *= 2"],
  ["W/=2", "W /= 2"],
  ["W\\=2", "W \\= 2"],
  ["W%=2", "W %= 2"],
  ["W^=2", "W ^= 2"],
  ['W..="a"', 'W ..= "a"'],
  ["W,x=1,2", "W, x = 1, 2"],
  ["W.x=1", "W.x = 1"],
  ["W .x = 1", "W.x = 1"],
  ["W[1]=2", "W[1] = 2"],
  ["W [1] = 2", "W[1] = 2"],
  ["W --[[c]] = 2", "W --[[c]] = 2"],
];

const inScene = (word: string, line: string): string => `scene start\n  local x: any = 1\n  local ${word}: any = 1\n${line}\n  {${word}}\nend\n`;
const inFunction = (word: string, line: string): string => `function f(x: any, ${word}: any)\n${line}\n  return ${word}\nend\n\nscene start\n  {f(1, 2)}\nend\n`;
const inBlock = (word: string, line: string): string => `scene start\n  local x: any = 1\n  local ${word}: any = 1\n  do\n${line}\n  end\n  {${word}}\nend\n`;

const PLACES: [string, (word: string, line: string) => string, string][] = [
  ["a scene's line", inScene, "  "],
  ["an `&` line", (word, line) => inScene(word, `  & ${line.trim()}`), "  & "],
  ["a function's body", inFunction, "  "],
  ["a `do` block of a scene", inBlock, "    "],
];

const messages = (text: string): string[] => collectDiagnostics(text).errorMessages;

describe("Format Document keeps an assignment to a variable named `scene` or `branch`", () => {
  describe.each(PLACES)("in %s", (_name, place, indent) => {
    test.each(WORDS.flatMap((word) => TIGHT.map((lines) => lines.map((line) => line.replaceAll("W", word)).concat(word) as [string, string, string])))("%s", (written, wanted, word) => {
      for (const before of ["", "  ", "      "]) {
        const source = place(word, `${before}${written}`);
        const formatted = formatSource(source);
        expect(formatted).toBe(place(word, `${indent.startsWith("  &") ? "" : indent}${wanted}`));
        expect(formatSource(formatted)).toBe(formatted);
        expect(messages(formatted)).toEqual(messages(source));
      }
    }, 60_000);
  });
});

test.each(WORDS.flatMap((word) => ["W (x)", "W:m()", "W 'a'", "W {1}"].map((form) => [form, word])))("and a call in a function as with any other name: %s for %s", (form, word) => {
  const plain = word.replace(/./g, "v");
  const source = (name: string, before: string): string => inFunction(name, `${before}${form.replace("W", name)}`);
  for (const before of ["", "  ", "      "]) {
    const formatted = formatSource(source(word, before));
    expect(formatted).toBe(formatSource(source(plain, before)).replaceAll(plain, word));
    expect(formatSource(formatted)).toBe(formatted);
    expect(messages(formatted)).toEqual([]);
  }
});

test.each([
  "scene one\n  One.\n\nscene\n  Two.\nend\n",
  "scene one\n  One.\n\nscene st\n  Two.\nend\n",
  "scene one\n  One.\n\nscene start # tag\n  Two.\nend\n",
  "scene one\n  One.\n\nscene start -- note\n  Two.\nend\n",
  "scene start\n  One.\n  branch\n    Two.\n  end\nend\n",
])("and a header its place: %j", (source) => {
  expect(formatSource(source)).toBe(source);
  expect(formatSource(source.replace(/^ +/gm, ""))).toBe(source);
});
