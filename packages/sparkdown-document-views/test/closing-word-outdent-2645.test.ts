import { indentSelection, insertNewlineAndIndent } from "@codemirror/commands";
import { ensureSyntaxTree, indentUnit } from "@codemirror/language";
import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { vscodeLanguage } from "@impower/codemirror-vscode-language/src";
import {
  SPARKDOWN_EMBEDDED_LANGUAGES,
  SPARKDOWN_LANGUAGE_CONFIGS,
  sparkdownGrammarFor,
  sparkdownLanguageFor,
} from "@impower/sparkdown/src/compiler/syntax";
import { afterEach, describe, expect, it } from "vitest";

const URI = "file:///main.sd";

const language = vscodeLanguage({
  name: "sparkdown",
  grammar: sparkdownGrammarFor(URI),
  language: sparkdownLanguageFor(URI),
  configs: SPARKDOWN_LANGUAGE_CONFIGS as never,
  embeddedLanguages: SPARKDOWN_EMBEDDED_LANGUAGES,
});

const views: EditorView[] = [];

afterEach(() => {
  for (const view of views.splice(0)) {
    view.destroy();
  }
});

const open = (source: string, extensions: Extension = []): EditorView => {
  const parts = source.split("|");
  let offset = 0;
  const cursors = parts.slice(0, -1).map((part) => {
    offset += part.length;
    return EditorSelection.cursor(offset);
  });
  const state = EditorState.create({
    doc: parts.join(""),
    selection: EditorSelection.create(cursors),
    extensions: [
      language,
      extensions,
      indentUnit.of("  "),
      EditorState.allowMultipleSelections.of(true),
    ],
  });
  expect(ensureSyntaxTree(state, state.doc.length, 60_000)).not.toBeNull();
  const view = new EditorView({ state, parent: document.body });
  views.push(view);
  return view;
};

const withCursors = (editor: EditorView): string => {
  let doc = editor.state.doc.toString();
  for (const { head } of [...editor.state.selection.ranges].reverse()) {
    doc = doc.slice(0, head) + "|" + doc.slice(head);
  }
  return doc;
};

const type = (editor: EditorView, text: string): string => {
  for (const ch of text) {
    editor.dispatch(editor.state.replaceSelection(ch), { userEvent: "input.type" });
  }
  return withCursors(editor);
};

const IF = (line: string) => `if true then\n    x = 1\n${line}\nend\n`;

describe("typing a closing word outdents its line once (I-2645)", () => {
  it.each(["end", "end ", "end = 66", "end -- note"])("typing `%s` in a block body", (text) => {
    expect(type(open(IF("    |")), text)).toBe(IF(`${text}|`));
  });

  it.each([
    ["else", "scene s\n  if a then\n    Hello.\n    |\n  end\nend\n", "else x", "scene s\n  if a then\n    Hello.\n  else x|\n  end\nend\n"],
    ["a line indented too far", "function f(a)\n  if a then\n    local t = 1\n      |\nend\n", "end x", "function f(a)\n  if a then\n    local t = 1\n  end x|\nend\n"],
    ["until", "function f(a)\n  repeat\n    a = 2\n    |\nend\n", "until a", "function f(a)\n  repeat\n    a = 2\n  until a|\nend\n"],
    ["a brace", "override style.card {\n  color = 1\n  |\n", "} x", "override style.card {\n  color = 1\n} x|\n"],
    ["a line below a finished block", "scene s\n  if a then\n    Hello.\n  end\n    |\n", "end", "scene s\n  if a then\n    Hello.\n  end\nend|\n"],
    ["a value on its own line", "function g(a)\n  local t =\n    1\n      |\n", "end", "function g(a)\n  local t =\n    1\nend|\n"],
    ["a parenthesis", "function h(a)\n  c = foo(\n    1,\n      |\nend\n", ") x", "function h(a)\n  c = foo(\n    1,\n  ) x|\nend\n"],
    ["a square bracket", "function h(a)\n  c = list[\n    1\n      |\nend\n", "] x", "function h(a)\n  c = list[\n    1\n  ] x|\nend\n"],
    ["a line indented too little", "scene s\n  if a then\n    Hello.\n|\nend\n", "end x", "scene s\n  if a then\n    Hello.\n  end x|\nend\n"],
    ["a line below an unfinished assignment", "function g(a)\n  local t =\n      |\nend\n", "end x", "function g(a)\n  local t =\n  end x|\nend\n"],
    ["a line below two unfinished assignments", "function g(a)\n  a =\n    b =\n      1\n        |\n", "end x", "function g(a)\n  a =\n    b =\n      1\nend x|\n"],
    ["a line below a `#!` line", "function g(a)\n  local t =\n#! note\n      |\nend\n", "end x", "function g(a)\n  local t =\n#! note\n  end x|\nend\n"],
    ["a line with no block above it", "    Hello.\n    There.\n      |\n", "end x", "    Hello.\n    There.\n  end x|\n"],
    ["the first line", "  |\nHello.\n", "end x", "end x|\nHello.\n"],
    ["a function header directly above", "function f(a)\n  |\n", "end", "function f(a)\nend|\n"],
  ])("%s", (_name, before, text, after) => {
    expect(type(open(before), text)).toBe(after);
  });

  const LAYOUT = (line: string) =>
    `replace layout main {\n  column {\n    if hp == 5 then\n      text "Five"\n${line}\n      text "More"\n    end\n  }\n}\n`;

  it("leaves an `elseif` beside its `if` where it is", () => {
    expect(type(open(LAYOUT("    elseif | > 5 then")), "a")).toBe(LAYOUT("    elseif a| > 5 then"));
  });

  it("leaves a closing word beside its opener where it is when the word is finished", () => {
    expect(type(open(LAYOUT("    els|")), "e")).toBe(LAYOUT("    else|"));
  });

  it("leaves a closing word the author moved where it is", () => {
    expect(type(open(IF("      end|")), " x")).toBe(IF("      end x|"));
  });

  it("outdents the line of each cursor", () => {
    const source = "scene s\n  if a then\n    A.\n    |\n  if b then\n    B.\n    |\nend\n";
    expect(type(open(source), "end x")).toBe(
      "scene s\n  if a then\n    A.\n  end x|\n  if b then\n    B.\n  end x|\nend\n",
    );
  });

  it("outdents when a completion finishes the word, and not when one replaces a finished word", () => {
    const complete = (source: string, from: string, insert: string) => {
      const editor = open(source);
      const { head } = editor.state.selection.main;
      editor.dispatch({
        changes: { from: head - from.length, to: head, insert },
        selection: { anchor: head - from.length + insert.length },
        userEvent: "input.complete",
      });
      return withCursors(editor);
    };
    expect(complete(IF("    en|"), "en", "end")).toBe(IF("end|"));
    expect(complete(IF("    else|"), "else", "elseif")).toBe(IF("    elseif|"));
  });

  it("outdents in the units of a document indented with tabs", () => {
    const editor = open("scene s\n\tif a then\n\t\tHello.\n\t\t|\nend\n", [indentUnit.of("\t")]);
    expect(type(editor, "end x")).toBe("scene s\n\tif a then\n\t\tHello.\n\tend x|\nend\n");
  });
});

describe("the other indentation commands beside a closing word", () => {
  it("Enter before a closing word outdents it once", () => {
    const editor = open("scene s\n  if a then\n    Hello.|end\nend\n");
    insertNewlineAndIndent(editor);
    expect(withCursors(editor)).toBe("scene s\n  if a then\n    Hello.\n  |end\nend\n");
  });

  it("pasting a closing word keeps its indentation", () => {
    const editor = open(IF("    |"));
    editor.dispatch(editor.state.replaceSelection("end"), { userEvent: "input.paste" });
    expect(withCursors(editor)).toBe(IF("    end|"));
  });

  it("Reindent Lines moves a closing line one step out", () => {
    const editor = open(IF("    end|"));
    indentSelection(editor);
    expect(withCursors(editor)).toBe(IF("  end|"));
  });
});
