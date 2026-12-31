import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { describe, expect, test } from "vitest";
import { complete, labelsAt } from "./completionHarness";

const { LUAU_FILE_SPARKDOWN_WORDS, LUAU_GLOBAL_DECLARATION_KEYWORDS } = GRAMMAR_DEFINITION.variables;
const WORDS: string[] = [...new Set([...LUAU_FILE_SPARKDOWN_WORDS, ...LUAU_GLOBAL_DECLARATION_KEYWORDS])];

const offered = (source: string) => labelsAt(source).filter((label) => WORDS.includes(label));

const TOP_LEVEL: [place: string, before: string, after: string][] = [
  ["an empty script", "", "\n"],
  ["an indented line", "  ", "\n"],
  ["a line after a store", "store gold = 1\n", "\n"],
  ["a line after a define", "override style.card {\n  color = \"red\"\n}\n", "\n"],
  ["a line after a function", "function f()\n  return 1\nend\n", "\n"],
  ["a line after a comment", "-- notes\n", "\n"],
  ["a line after the front matter", "---\ntitle: A\n---\n", "\n"],
  ["a line before a scene", "", "\n\nscene start\n  Hi.\nend\n"],
  ["a line after a scene", "scene start\n  Hi.\nend\n\n", "\n"],
  ["a line after a scene with a branch", "scene start\n  branch left\n    Hi.\n  end\nend\n\n", "\n"],
  ["a line between two scenes", "scene start\n  Hi.\nend\n\n", "\n\nscene finish\n  Bye.\nend\n"],
];

const INSIDE_FLOW: [place: string, before: string, after: string][] = [
  ["a scene", "scene start\n  ", "\nend\n"],
  ["a scene, at the start of the line", "scene start\n", "\nend\n"],
  ["a scene, after a line of story", "scene start\n  Hi.\n  ", "\nend\n"],
  ["a scene with no `end` yet", "scene start\n  ", "\n"],
  ["a second scene", "scene start\n  Hi.\nend\n\nscene finish\n  ", "\nend\n"],
  ["a branch", "scene start\n  branch left\n    ", "\n  end\nend\n"],
  ["a branch outside a scene", "branch left\n  ", "\nend\n"],
  ["a scene, after its branch", "scene start\n  branch left\n    Hi.\n  end\n  ", "\nend\n"],
  ["an `if` in a scene", "scene start\n  if true then\n    ", "\n  end\nend\n"],
  ["a scene, after an `if`", "scene start\n  if true then\n    Hi.\n  end\n  ", "\nend\n"],
];

describe("the words that start a declaration (I-1908)", () => {
  test.each(TOP_LEVEL)("a prefix of each word offers it on %s", (_place, before, after) => {
    for (const word of WORDS) {
      expect(offered(`${before}${word.slice(0, 3)}@1${after}`), word).toEqual([word]);
    }
  });

  test.each(INSIDE_FLOW)("none is offered in %s", (_place, before, after) => {
    for (const word of WORDS) {
      expect(offered(`${before}${word.slice(0, 3)}@1${after}`), word).toEqual([]);
    }
  });

  test("each word has its own short description, and `define` names kinds it declares", () => {
    const descriptions = WORDS.map((word) => complete(`${word.slice(0, 3)}@1\n`).detail(word));
    for (const description of descriptions) expect(description).toMatch(/\S/);
    expect(new Set(descriptions).size).toBe(WORDS.length);
    const define = descriptions[WORDS.indexOf("define")];
    for (const kind of ["style", "theme", "morph"]) expect(define).toContain(kind);
  });
});
