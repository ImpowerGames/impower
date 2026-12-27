import { describe, expect, test } from "vitest";
import { isExecutionGapLine } from "../../src/compiler/syntax";
import { dumpTree, parseSource, stripAnsi } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { treeScopeStackAt, vscodeScopeStacksPerChar } from "./scopeEquality";

const DIALOGUE = "string.display.dialogue";
const NAME = "entity.name.type.dialogue.character.name.sd";
const PARENTHETICAL = "constant.character.escape.dialogue.character.parenthetical.sd";
const TEXT_DIRECTIVE = "meta.text-directive.sd";

const sourceOf = (line: string) => `scene start\n  ${line}\nend\n`;

const treeStacks = async (source: string) => {
  const tree = parseSource(source);
  return Array.from(source, (_, offset) => treeScopeStackAt(tree, offset));
};

const ENGINES: [string, (source: string) => Promise<string[][]>][] = [
  ["the tree parser", treeStacks],
  ["vscode-textmate", (source) => vscodeScopeStacksPerChar(source)],
];

async function read(stacksOf: (source: string) => Promise<string[][]>, line: string) {
  const source = sourceOf(line);
  const from = source.indexOf(line);
  const stacks = (await stacksOf(source)).slice(from, from + line.length);
  const textIn = (scope: string) =>
    Array.from(line)
      .filter((_, i) => stacks[i]!.includes(scope))
      .join("")
      .trim();
  return {
    cue: stacks[0]!.some((scope) => scope.startsWith(DIALOGUE)),
    name: textIn(NAME),
    parenthetical: textIn(PARENTHETICAL),
    directive: textIn(TEXT_DIRECTIVE),
  };
}

const CUES: [line: string, name: string, parenthetical: string][] = [
  ["BUNNY (whispering): Hi.", "BUNNY", "(whispering)"],
  ["BUNNY (whispering) (to HERO): Hi.", "BUNNY (whispering)", "(to HERO)"],
  ["HERO (sighs (deeply)): Hello.", "HERO (sighs (deeply))", ""],
  ["BUNNY (at 10:30): Hi.", "BUNNY", "(at 10:30)"],
  ["(whispering): Hi.", "(whispering)", ""],
  ["(O.S.):", "(O.S.)", ""],
  ["(V.O.) BUNNY: Hi.", "(V.O.) BUNNY", ""],
  ["(at 10:30) BUNNY: Hi.", "(at 10:30) BUNNY", ""],
  ["(10:30): Hi.", "(10:30)", ""],
  ["BUNNY (quiet: hello", "BUNNY (quiet", ""],
];

const NOT_CUES = [
  "((stop music # wait) here)) ADA: Hello.",
  "((sighs)): Hi.",
  "((RADIO as ada: Incoming.",
  "BUNNY (a (b (c))): Hi.",
  "(quiet: hello",
  "BUNNY (quiet: hello (beat) there",
  "BUNNY (Score: 42)",
  "(Score: 42)",
];

describe.each(ENGINES)("a cue's brackets close before its colon (I-4057), in %s", (_engine, stacksOf) => {
  test.each(CUES)("`%s` is a cue", async (line, name, parenthetical) => {
    expect(await read(stacksOf, line)).toEqual({ cue: true, name, parenthetical, directive: "" });
  });

  test("`(write banner Hello): Hi.` is a cue whose directive comes before it", async () => {
    expect(await read(stacksOf, "(write banner Hello): Hi.")).toMatchObject({ cue: true });
  });

  test.each(NOT_CUES)("`%s` is not a cue", async (line) => {
    expect(await read(stacksOf, line)).toMatchObject({ cue: false, name: "", parenthetical: "" });
  });
});

describe("the line of a block's cue counts as a gap between the lines that play (I-4057)", () => {
  test.each([
    ["BUNNY (at 10:30):", true],
    ["(at 10:30) BUNNY:", true],
    ["BUNNY (whispering):", true],
    ["BUNNY (at 10:30): Hi.", false],
  ])("`%s`: %s", (line, gap) => {
    const source = `scene start\n  ${line}\n    Hello.\nend\n`;
    const tree = parseSource(source);
    expect(isExecutionGapLine(() => tree, source.indexOf("  "), `  ${line}`)).toBe(gap);
  });

  test("an option that ends in a colon is no gap", () => {
    const line = "    * BUNNY (at 10:30):";
    const source = `scene start\n  choose\n${line}\n      Hello.\n  end\nend\n`;
    const tree = parseSource(source);
    expect(isExecutionGapLine(() => tree, source.indexOf(line), line)).toBe(false);
  });
});

describe("a cue with brackets typed one character at a time (I-4057)", () => {
  const URI = "inmemory:///cue.sd";

  test.each(["BUNNY (quiet): hello", "BUNNY (at 10:30): Hi.", "(V.O.) BUNNY: Hi."])(
    "`%s` reads at every step as it does opened afresh, with a line below it",
    (line) => {
      const before = "scene start\n  ";
      const text = `${before}\n  HERO: Below.\nend\n`;
      const editor = new Editor(openRegistry(URI, text), URI, text);
      Array.from(line).forEach((character, i) => {
        editor.replace(before.length + i, before.length + i, character);
        expectParity(editor.registry, URI, editor.text, editor.text);
      });
      expect(editor.text).toBe(`${before}${line}\n  HERO: Below.\nend\n`);
      expect(stripAnsi(dumpTree(editor.text)).match(/\bInlineDialogue \[/g)).toHaveLength(2);
    },
  );
});
