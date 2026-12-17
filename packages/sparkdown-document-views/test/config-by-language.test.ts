import { insertNewlineAndIndent } from "@codemirror/commands";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { vscodeLanguage } from "@impower/codemirror-vscode-language/src";
import { onEnterRulesCommand } from "@impower/codemirror-vscode-language/src/extensions/vscodeOnEnterRules";
import { sparkdownGrammarFor } from "@impower/sparkdown/src/compiler/utils/sparkdownGrammarFor";
import {
  SPARKDOWN_EMBEDDED_LANGUAGES,
  SPARKDOWN_LANGUAGE_CONFIGS,
  sparkdownLanguageFor,
} from "@impower/sparkdown/src/compiler/utils/sparkdownLanguageFor";
import { afterEach, describe, expect, it, vi } from "vitest";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}

const SD_URI = "file:///main.sd";
const LUAU_URI = "file:///module.luau";

const languageExtension = (uri: string) =>
  vscodeLanguage({
    name: "sparkdown",
    grammar: sparkdownGrammarFor(uri),
    language: sparkdownLanguageFor(uri),
    configs: SPARKDOWN_LANGUAGE_CONFIGS as never,
    embeddedLanguages: SPARKDOWN_EMBEDDED_LANGUAGES,
  });

const EXTENSIONS = new Map([
  [SD_URI, languageExtension(SD_URI)],
  [LUAU_URI, languageExtension(LUAU_URI)],
]);

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

const createState = (source: string, uri: string) => {
  const cursor = source.indexOf("|");
  expect(cursor).toBeGreaterThanOrEqual(0);
  return EditorState.create({
    doc: source.replace("|", ""),
    selection: EditorSelection.cursor(cursor),
    extensions: EXTENSIONS.get(uri)!,
  });
};

const open = (state: EditorState) => {
  view = new EditorView({ state, parent: document.body });
  return view;
};

const parsedView = (source: string, uri: string) => {
  const state = createState(source, uri);
  expect(ensureSyntaxTree(state, state.doc.length, 10_000)).not.toBeNull();
  return open(state);
};

const withCursor = (editor: EditorView) => {
  const doc = editor.state.doc.toString();
  const head = editor.state.selection.main.head;
  return doc.slice(0, head) + "|" + doc.slice(head);
};

const pressEnter = (editor: EditorView) => {
  expect(onEnterRulesCommand(editor) || insertNewlineAndIndent(editor)).toBe(
    true,
  );
  return withCursor(editor);
};

const type = (editor: EditorView, text: string) => {
  for (const ch of text) {
    const { from, to } = editor.state.selection.main;
    const insert = () =>
      editor.state.update({
        changes: { from, to, insert: ch },
        selection: EditorSelection.cursor(from + ch.length),
      });
    const handled = editor.state
      .facet(EditorView.inputHandler)
      .some((handler) => handler(editor, from, to, ch, insert));
    if (!handled) {
      editor.dispatch(insert());
    }
  }
  return withCursor(editor);
};

const STRING_HEADERS = [
  ['if url == "https://example.com" then'],
  ['if s == "a--b" then'],
  ["if url == `https://example.com` then"],
  ["if s == `a--b` then"],
  ["if s == [[a--b]] then"],
  ["if s == [=[a//b]=] then"],
  ["if s == `{`a--b`}` then"],
  ['if s == `{[["]]}--` then'],
];

const SCENE = (line: string) => `scene start()\n  ${line}\nend\n`;
const FUNCTION = (line: string) => `function f()\n  ${line}\nend\n`;

describe("Enter in the web editor follows the language at the cursor", () => {
  it("keeps the indentation after a prose line ending in `do`", () => {
    const editor = parsedView(SCENE("What should I do|"), SD_URI);
    expect(pressEnter(editor)).toBe(SCENE("What should I do\n  |"));
  });

  it.each([
    "And then",
    "Or else",
    "She left the scene",
    "We reached a new branch",
    "He asked what the function (the old one) did",
    "The function (a, b) works fine",
    "Every function f(x) did",
    "Function (the new one) and function (the old one) work differently",
    "He walked in and function (x) began",
  ])(
    "keeps the indentation after the prose line `%s`",
    (line) => {
      const editor = parsedView(SCENE(`${line}|`), SD_URI);
      expect(pressEnter(editor)).toBe(SCENE(`${line}\n  |`));
    },
  );

  it("indents after `if x then` in a scene", () => {
    const editor = parsedView(SCENE("if x then|"), SD_URI);
    expect(pressEnter(editor)).toBe(SCENE("if x then\n    |"));
  });

  it.each(STRING_HEADERS)("indents after `%s` in a scene, whose string holds a comment marker", (line) => {
    const editor = parsedView(SCENE(`${line}|`), SD_URI);
    expect(pressEnter(editor)).toBe(SCENE(`${line}\n    |`));
  });

  it.each(STRING_HEADERS)("indents after `%s` inside a function body", (line) => {
    const editor = parsedView(FUNCTION(`${line}|`), SD_URI);
    expect(pressEnter(editor)).toBe(FUNCTION(`${line}\n    |`));
  });

  it("indents after `for i = 1, 3 do` in a scene, whose last word is story text", () => {
    const editor = parsedView(SCENE("for i = 1, 3 do|"), SD_URI);
    expect(pressEnter(editor)).toBe(SCENE("for i = 1, 3 do\n    |"));
  });

  it("indents after `if a then` inside a function body", () => {
    const editor = parsedView(FUNCTION("if a then|"), SD_URI);
    expect(pressEnter(editor)).toBe(FUNCTION("if a then\n    |"));
  });

  it("splits `if a then` from its `end` inside a function body", () => {
    const editor = parsedView(FUNCTION("if a then| end"), SD_URI);
    expect(pressEnter(editor)).toBe(FUNCTION("if a then\n    |\n  end"));
  });

  it("keeps a bullet's indentation in a scene", () => {
    const editor = parsedView(SCENE("+ Go left|"), SD_URI);
    expect(pressEnter(editor)).toBe(SCENE("+ Go left\n  |"));
  });
});

const VSCODE_HEADER_ENTER: [header: string, close: string, indent: string, indents: boolean][] = [
  ["scene name", "end", "", true],
  ["branch name", "end", "", true],
  ["define Hero {", "}", "", true],
  ["define character.companion {", "}", "", true],
  ["function f()", "end", "", true],
  ["function f(callback: () -> ())", "end", "", true],
  ["define character.Hero as Actor {", "}", "", true],
  ["function f(a: number): number", "end", "", false],
  ["layout sheet {", "}", "", true],
  ["define style.list {", "}", "", true],
  ["component card(title) {", "}", "", true],
  ["screen hud {", "}", "", true],
  ["define animation.fade {", "}", "", true],
  ["define theme.label {", "}", "", true],
  ["define morph.blink {", "}", "", true],
  ["if x then", "end", "  ", true],
  ["for i = 1, 3 do", "end", "  ", true],
  ["while x do", "end", "  ", true],
];

const headerSource = (header: string, close: string, indent: string, body: string) => {
  const block = `${indent}${header}${body}\n${indent}${close}\n`;
  return indent ? `scene start()\n${block}end\n` : block;
};

describe("Enter after a block header agrees with VS Code, which reads the cursor's run of one language", () => {
  it.each(VSCODE_HEADER_ENTER)("`%s`", (header, close, indent, indents) => {
    const editor = parsedView(headerSource(header, close, indent, "|"), SD_URI);
    const next = indents ? `${indent}  ` : indent;
    expect(pressEnter(editor)).toBe(headerSource(header, close, indent, `\n${next}|`));
  });

  const LUAU_BODY_HEADERS: [header: string, body: string][] = [
    ["define Hero with", "  x = 1"],
    ["define companion as character with", "  x = 1"],
    ["function f()", "  return 1"],
  ];

  it.each(LUAU_BODY_HEADERS)("indents after `%s` with a Luau body line directly below (I-2090)", (header, body) => {
    const editor = parsedView(`${header}|\n${body}\nend\n`, SD_URI);
    expect(pressEnter(editor)).toBe(`${header}\n  |\n${body}\nend\n`);
  });

  it.each(LUAU_BODY_HEADERS)("indents after `%s` as the document's last line (I-2090)", (header) => {
    const editor = parsedView(`scene s\n  Hello.\nend\n${header}|`, SD_URI);
    expect(pressEnter(editor)).toBe(`scene s\n  Hello.\nend\n${header}\n  |`);
  });

  it("keeps the indentation after a Luau `if a then` whose next line starts in story text (I-2090)", () => {
    const editor = parsedView("function f()\n  if a then|\nscene s\n  Hello.\nend\n", SD_URI);
    expect(pressEnter(editor)).toBe("function f()\n  if a then\n  |\nscene s\n  Hello.\nend\n");
  });

  it("indents after a Luau `if a then` whose next line starts in Luau", () => {
    const editor = parsedView("function f()\n  if a then|\n  return 1\nend\n", SD_URI);
    expect(pressEnter(editor)).toBe("function f()\n  if a then\n    |\n  return 1\nend\n");
  });
});

describe("auto-closing pairs in the web editor follow the language at the cursor", () => {
  it("inserts `::` alone inside a Luau expression", () => {
    const editor = parsedView(FUNCTION("local y = x :|"), SD_URI);
    expect(type(editor, ":")).toBe(FUNCTION("local y = x ::|"));
  });

  it("closes each cursor's pair by the language at that cursor", () => {
    const doc = `${SCENE("Hello :")}\n${FUNCTION("local y = x :")}`;
    const story = doc.indexOf("Hello :") + "Hello :".length;
    const luau = doc.indexOf("x :") + "x :".length;
    for (const main of [0, 1]) {
      const state = EditorState.create({
        doc,
        selection: EditorSelection.create(
          [EditorSelection.cursor(story), EditorSelection.cursor(luau)],
          main,
        ),
        extensions: [EXTENSIONS.get(SD_URI)!, EditorState.allowMultipleSelections.of(true)],
      });
      expect(ensureSyntaxTree(state, state.doc.length, 10_000)).not.toBeNull();
      const editor = open(state);
      type(editor, ":");
      expect(editor.state.doc.toString()).toBe(
        `${SCENE("Hello ::::")}\n${FUNCTION("local y = x ::")}`,
      );
      expect(editor.state.selection.ranges.map((range) => range.head)).toEqual([
        story + 1,
        luau + 4,
      ]);
      editor.destroy();
      view = undefined;
    }
  });

  it("inserts the closing `::` in story text", () => {
    const editor = parsedView(SCENE("Hello :|"), SD_URI);
    expect(type(editor, ":")).toBe(SCENE("Hello ::|::"));
  });

  it("inserts `]]` after `--[[` inside a function body", () => {
    const editor = parsedView(FUNCTION("--[|"), SD_URI);
    expect(type(editor, "[")).toBe(FUNCTION("--[[|]]"));
  });

  it("inserts nothing more than the bracket's own `]` after `--[[` in story text", () => {
    const editor = parsedView(SCENE("--[|"), SD_URI);
    expect(type(editor, "[")).toBe(SCENE("--[[|]"));
  });

  it("closes a typed `--[=[` with `]=]` inside a function body", () => {
    const editor = parsedView(FUNCTION("|"), SD_URI);
    expect(type(editor, "--[=[")).toBe(FUNCTION("--[=[|]=]"));
  });

  it("closes a typed `--[=[` as brackets only in story text", () => {
    const editor = parsedView(SCENE("|"), SD_URI);
    expect(type(editor, "--[=[")).toBe(SCENE("--[=[|]]"));
  });
});

describe("a .luau document", () => {
  it("indents after `if a then`", () => {
    const editor = parsedView("if a then|\n", LUAU_URI);
    expect(pressEnter(editor)).toBe("if a then\n  |\n");
  });

  it("indents after a header whose interpolated string holds a string with `--`", () => {
    const editor = parsedView("if s == `{`a--b`}` then|\nend\n", LUAU_URI);
    expect(pressEnter(editor)).toBe("if s == `{`a--b`}` then\n  |\nend\n");
  });

  it("indents after a header whose interpolation holds a long-bracket string with a quote", () => {
    const editor = parsedView('if s == `{[["]]}--` then|\nend\n', LUAU_URI);
    expect(pressEnter(editor)).toBe('if s == `{[["]]}--` then\n  |\nend\n');
  });

  it("indents after `local f = function()`", () => {
    const editor = parsedView("local f = function()|\n", LUAU_URI);
    expect(pressEnter(editor)).toBe("local f = function()\n  |\n");
  });

  it("closes `--[[` with `]]`", () => {
    const editor = parsedView("--[|\n", LUAU_URI);
    expect(type(editor, "[")).toBe("--[[|]]\n");
  });
});

const withParseBudgetSpent = <T>(f: () => T): T => {
  let now = Date.now();
  const spy = vi.spyOn(Date, "now").mockImplementation(() => (now += 1_000));
  try {
    return f();
  } finally {
    spy.mockRestore();
  }
};

describe("a line the state's tree stops short of, after the parse budget ran out", () => {
  const STORY_LINES = Array.from({ length: 30 }, (_, i) => `  Line ${i}`);
  const source = (line: string) =>
    ["scene start()", ...STORY_LINES, "end", "", FUNCTION(line)].join("\n");

  const budgetSpentView = (line: string) => {
    const state = withParseBudgetSpent(() =>
      createState(source(line), SD_URI),
    );
    expect(syntaxTree(state).length).toBeLessThan(state.selection.main.head);
    return open(state);
  };

  it("inserts `::` alone inside a Luau expression", () => {
    const editor = budgetSpentView("local y = x :|");
    expect(type(editor, ":")).toBe(source("local y = x ::|"));
  });

  it("inserts `]]` after `--[[` inside a function body", () => {
    const editor = budgetSpentView("--[|");
    expect(type(editor, "[")).toBe(source("--[[|]]"));
  });

  it("splits `if a then` from its `end` inside a function body", () => {
    const editor = budgetSpentView("if a then| end");
    expect(pressEnter(editor)).toBe(source("if a then\n    |\n  end"));
  });
});
