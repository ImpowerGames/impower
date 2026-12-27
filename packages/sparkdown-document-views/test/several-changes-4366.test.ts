import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { vscodeLanguage } from "@impower/codemirror-vscode-language/src";
import {
  SPARKDOWN_EMBEDDED_LANGUAGES,
  SPARKDOWN_LANGUAGE_CONFIGS,
  SPARKDOWN_LANGUAGE_SNIPPETS,
  sparkdownGrammarFor,
  sparkdownLanguageFor,
} from "@impower/sparkdown/src/compiler/syntax";
import { parityEditor } from "@impower/sparkdown/test/program/coldParity";
import { describe, expect, it } from "vitest";

const URI = "file:///main.sd";
const LINE = "Hello there, friend.\n";
const LONG = "A longer line of narration, long enough to pass the next line.\n";

const language = vscodeLanguage({
  name: "sparkdown",
  grammar: sparkdownGrammarFor(URI),
  language: sparkdownLanguageFor(URI),
  configs: SPARKDOWN_LANGUAGE_CONFIGS,
  embeddedLanguages: SPARKDOWN_EMBEDDED_LANGUAGES,
  snippets: SPARKDOWN_LANGUAGE_SNIPPETS,
});

const create = (doc: string) => EditorState.create({ doc, extensions: [language] });

const nodes = (state: EditorState) => {
  const out: string[] = [];
  const tree = ensureSyntaxTree(state, state.doc.length, 60000)!;
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== "Newline") {
      out.push(`${node.name} ${node.from}-${node.to} ${JSON.stringify(state.sliceDoc(node.from, node.to))}`);
    }
  }
  return out;
};

const edited = (source: string, changes: { from: number; to?: number; insert: string }[]) => {
  const before = create(source);
  nodes(before);
  const { chunks } = parityEditor(source).edit(changes.map(({ from, to = from, insert }) => ({ from, to, insert })));
  expect(chunks).not.toBeNull();
  return before.update({ changes }).state;
};

describe("one edit that changes two places in the editor (I-4366)", () => {
  it("adds a line at line 2 and at line 20 of 40", () => {
    const after = edited(LINE.repeat(40), [
      { from: LINE.length, insert: LONG },
      { from: LINE.length * 19, insert: LONG },
    ]);
    expect(nodes(after)).toEqual(nodes(create(after.doc.toString())));
  });

  it("adds a line at line 20 and at line 30 of 40", () => {
    const after = edited(LINE.repeat(40), [
      { from: LINE.length * 19, insert: LONG },
      { from: LINE.length * 29, insert: LONG },
    ]);
    expect(nodes(after)).toEqual(nodes(create(after.doc.toString())));
  });

  it("renames a scene at its header and at a jump further down", () => {
    const source = `scene a\n  -> b\nend\nscene b\n${LINE.repeat(10)}  -> a\nend\n`;
    const jump = source.lastIndexOf("-> a") + 3;
    const after = edited(source, [
      { from: 6, to: 7, insert: "arrival" },
      { from: jump, to: jump + 1, insert: "arrival" },
    ]);
    expect(nodes(after)).toEqual(nodes(create(after.doc.toString())));
  });
});
