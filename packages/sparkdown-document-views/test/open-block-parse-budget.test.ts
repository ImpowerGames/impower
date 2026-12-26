import { ensureSyntaxTree, language, syntaxTree, syntaxTreeAvailable } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { vscodeLanguage } from "@impower/codemirror-vscode-language/src";
import {
  SPARKDOWN_EMBEDDED_LANGUAGES,
  SPARKDOWN_LANGUAGE_CONFIGS,
  SPARKDOWN_LANGUAGE_SNIPPETS,
  sparkdownGrammarFor,
  sparkdownLanguageFor,
} from "@impower/sparkdown/src/compiler/syntax";
import { TextmateGrammarParse } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParse";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const URI = "file:///main.sd";
const LINES = 1000;
const TICKS_PER_BUDGET = 25;

const body = (line: (i: number) => string) => Array.from({ length: LINES }, (_, i) => line(i));

const BLOCKS: Record<string, string> = {
  "one function": ["function f()", ...body((i) => `  local v${i} = ${i}`), "end"].join("\n"),
  "one scene": ["scene start", ...body((i) => `  Story line ${i} goes here.`), "end"].join("\n"),
  "a branch in a scene": [
    "scene start",
    "  branch aside",
    ...body((i) => `    Story line ${i} goes here.`),
    "  end",
    "end",
  ].join("\n"),
  "one if": ["if ready then", ...body((i) => `  Story line ${i} goes here.`), "end"].join("\n"),
  "a loop in a function": [
    "function f()",
    "  while ready do",
    ...body((i) => `    count = count + ${i}`),
    "  end",
    "end",
  ].join("\n"),
  "a table over many lines": ["function f()", "  local t = {", ...body((i) => `    k${i} = ${i},`), "  }", "end"].join("\n"),
};

const createState = (doc: string) =>
  EditorState.create({
    doc,
    extensions: [
      vscodeLanguage({
        name: "sparkdown",
        grammar: sparkdownGrammarFor(URI),
        language: sparkdownLanguageFor(URI),
        configs: SPARKDOWN_LANGUAGE_CONFIGS,
        embeddedLanguages: SPARKDOWN_EMBEDDED_LANGUAGES,
        snippets: SPARKDOWN_LANGUAGE_SNIPPETS,
      }),
    ],
  });

const shape = (tree: Tree) => {
  const nodes: string[] = [];
  tree.iterate({
    enter: (node) => {
      nodes.push(`${node.name} ${node.from} ${node.to}`);
    },
  });
  return nodes.join("\n");
};

let advances = 0;

beforeEach(() => {
  let now = 0;
  advances = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const advance = TextmateGrammarParse.prototype.advance;
  vi.spyOn(TextmateGrammarParse.prototype, "advance").mockImplementation(function (this: TextmateGrammarParse) {
    advances++;
    now++;
    return advance.call(this);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("a scene of 10,000 lines stops the first parse before its end", () => {
  const story = Array.from({ length: 10_000 }, (_, i) => `  This is story line number ${i} of the scene.`);
  const doc = ["scene start", ...story, "end"].join("\n");
  const state = createState(doc);
  expect(advances).toBeLessThan(TICKS_PER_BUDGET);
  expect(syntaxTree(state).length).toBeGreaterThan(0);
  expect(syntaxTree(state).length).toBeLessThan(doc.length / 40);
});

describe.each(Object.keys(BLOCKS))("a document that is %s (I-2051)", (name) => {
  const doc = BLOCKS[name]!;

  it("stops the first parse at the budget", () => {
    const state = createState(doc);
    expect(advances).toBeLessThan(TICKS_PER_BUDGET);
    expect(syntaxTree(state).length).toBeGreaterThan(0);
    expect(syntaxTree(state).length).toBeLessThan(doc.length / 4);
    expect(syntaxTreeAvailable(state, state.doc.line(state.doc.lines).from)).toBe(false);
  });

  it("stops the parse after a change at the budget and finishes with the tree of a cold parse", () => {
    const state = createState(doc);
    advances = 0;
    const at = state.doc.line(5).to;
    const edited = state.update({ changes: { from: at, insert: " " } }).state;
    expect(advances).toBeLessThan(2 * TICKS_PER_BUDGET);
    expect(syntaxTree(edited).length).toBeLessThan(doc.length / 4);
    const finished = ensureSyntaxTree(edited, edited.doc.length, Number.MAX_SAFE_INTEGER)!;
    const cold = edited.facet(language)!.parser.parse(edited.doc.toString());
    expect(shape(finished)).toBe(shape(cold));
  });
});
