import { insertNewlineAndIndent } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { vscodeLanguage } from "@impower/codemirror-vscode-language/src";
import { onEnterRulesCommand } from "@impower/codemirror-vscode-language/src/extensions/vscodeOnEnterRules";
import {
  SPARKDOWN_EMBEDDED_LANGUAGES,
  SPARKDOWN_LANGUAGE_CONFIGS,
  sparkdownGrammarFor,
} from "@impower/sparkdown/src/compiler/syntax";
import { afterEach, describe, expect, it } from "vitest";

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

const pressEnter = (before: string, after: string) => {
  view = new EditorView({
    state: EditorState.create({
      doc: before + after,
      selection: EditorSelection.cursor(before.length),
      extensions: vscodeLanguage({
        name: "sparkdown",
        grammar: sparkdownGrammarFor("file:///main.sd"),
        language: "sparkdown",
        configs: SPARKDOWN_LANGUAGE_CONFIGS as never,
        embeddedLanguages: SPARKDOWN_EMBEDDED_LANGUAGES,
      }),
    }),
    parent: document.body,
  });
  if (!onEnterRulesCommand(view)) {
    insertNewlineAndIndent(view);
  }
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  return { line: line.number, column: head - line.from, rest: view.state.sliceDoc(head) };
};

describe.each([
  ["no whitespace", ""],
  ["a space", " "],
  ["three spaces", "   "],
  ["a tab", "\t"],
])("Enter after a function header and %s", (_name, whitespace) => {
  it.each([
    ["function blah()", ""],
    ["function blah(a, b)", ""],
    ["function blah(a: number)", ""],
    ["function blah<T>(a: T)", ""],
    ["function a.b:c()", ""],
    ["local function blah()", ""],
    ["export function blah()", ""],
    ["type function blah()", ""],
    ["export type function blah()", ""],
    ["type function blah(a, b)", ""],
    ["export function blah(", ""],
    ["type function blah(", ""],
    ["export type function blah(", ""],
    ["export type function blah() -- note (one)", ""],
    ["function blah(", ""],
    ["function blah(", ")"],
    ["function blah() -- note", ""],
    ["function blah()", "\nHello.\n"],
  ])("%j before %j indents one level", (header, after) => {
    expect(pressEnter(header + whitespace, after)).toMatchObject({ line: 2, column: 2 });
  });

  it.each([
    ["override style.card {\n  function m()", "\n}\n", 3],
    ["function outer()\n  local function m()", "\nend\n", 3],
  ])("%j before %j indents one level", (header, after, line) => {
    expect(pressEnter(header + whitespace, after)).toMatchObject({ line, column: 4 });
  });

  it.each(["end", " end"])("before %j keeps the header's indentation", (after) => {
    expect(pressEnter(`function blah()${whitespace}`, after)).toEqual({ line: 2, column: 0, rest: "end" });
  });

  it.each(["type function blah()", "export type function blah()"])("%j before `end` keeps the header's indentation", (header) => {
    expect(pressEnter(header + whitespace, "end")).toEqual({ line: 2, column: 0, rest: "end" });
  });
});

describe("Enter after an option's label", () => {
  it.each([
    ["    * label sore", 6],
    ["    + label sore", 6],
    ["    * label sore // note", 6],
    ["    * label sore text", 4],
    ["    * Ask", 4],
  ])("after %j the next line starts at column %i", (before, column) => {
    expect(pressEnter(before, "\n  end\n")).toMatchObject({ line: 2, column });
  });
});
