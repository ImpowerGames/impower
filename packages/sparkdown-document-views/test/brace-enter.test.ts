import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { vscodeLanguage } from "@impower/codemirror-vscode-language/src";
import { onEnterRulesCommand } from "@impower/codemirror-vscode-language/src/extensions/vscodeOnEnterRules";
import { sparkdownGrammarFor } from "@impower/sparkdown/src/compiler/utils/sparkdownGrammarFor";
import { SPARKDOWN_EMBEDDED_LANGUAGES } from "@impower/sparkdown/src/compiler/utils/sparkdownLanguageFor";
import LUAU_CONFIG_DEFINITION from "@impower/sparkdown/language/sparkdown-luau.language-config.json";
import STORY_CONFIG_DEFINITION from "@impower/sparkdown/language/sparkdown.language-config.json";
import { afterEach, describe, expect, it } from "vitest";

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

const pressEnter = (source: string, config: unknown): string => {
  const cursor = source.indexOf("|");
  view = new EditorView({
    state: EditorState.create({
      doc: source.replace("|", ""),
      selection: EditorSelection.cursor(cursor),
      extensions: vscodeLanguage({
        name: "sparkdown",
        grammar: sparkdownGrammarFor("file:///main.sd"),
        language: "sparkdown",
        configs: { sparkdown: config as never },
        embeddedLanguages: SPARKDOWN_EMBEDDED_LANGUAGES,
      }),
    }),
    parent: document.body,
  });
  expect(onEnterRulesCommand(view)).toBe(true);
  const doc = view.state.doc.toString();
  const head = view.state.selection.main.head;
  return doc.slice(0, head) + "|" + doc.slice(head);
};

describe.each([
  ["sparkdown.language-config.json", STORY_CONFIG_DEFINITION],
  ["sparkdown-luau.language-config.json", LUAU_CONFIG_DEFINITION],
])("Enter between `{` and `}` in a brace body with %s", (_file, config) => {
  it.each([
    [
      "an accepted block completion, `{ | }`",
      "layout hud {\n  column.panel {\n    row.item { | }\n  }\n}\n",
      "layout hud {\n  column.panel {\n    row.item {\n      |\n    }\n  }\n}\n",
    ],
    [
      "an auto-closed `{|}`",
      "define style.card {\n  (&.wide) {\"|\"}\n}\n",
      "define style.card {\n  (&.wide) {\n    \"|\"\n  }\n}\n",
    ],
    [
      "a block in a body with no indentation",
      "define animation.fade {\ntiming {  \"|\"  }\n}\n",
      "define animation.fade {\ntiming {\n  \"|\"\n}\n}\n",
    ],
    [
      "a block opened inside another on one line",
      "define morph.blink {\n  keyframes { (from) { \"|\"} }\n}\n",
      "define morph.blink {\n  keyframes { (from) {\n    \"|\"\n  } }\n}\n",
    ],
  ])("%s", (_name, before, after) => {
    expect(pressEnter(before, config)).toBe(after);
  });
});
