import { describe, expect, test } from "vitest";
import BUILTINS_PRELUDE from "../../src/compiler/builtins/builtins.sd?raw";
import { BUILTINS_PRELUDE_URI } from "../../src/compiler/builtins/preludeTypes";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { MAIN_URI, programCompiler } from "../program/programHarness";

const compile = (files: Record<string, string>) => programCompiler(files).compile().program as any;

const reported = (files: Record<string, string>): string[] =>
  Object.values<any[]>(compile(files).diagnostics ?? {})
    .flat()
    .map((d) => `${d.severity} ${d.range.start.line}:${d.range.start.character} ${d.message.value ?? d.message}`);

const messages = (source: string) => reported({ [MAIN_URI]: source }).map((line) => line.replace(/^\d+ \d+:\d+ /, ""));

const written = (template: string, keyword: string) => template.replaceAll("PIECE", keyword);

const VIEW = "view  ";

const LAYOUT = "layout";

const compiled = ({ contextRevision, ...program }: Record<string, unknown>) => program;

const STORY = `
screen menu {
  panel {
    slot
  }
}

view base {
  column { text "Base" }
}

DECLARATION

scene start
  Hello.
end
`;

const FORMS = [
  ["a plain declaration", 'PIECE hud {\n  text "Hi"\n}', {}],
  ["a declaration with `in`", 'PIECE hud in menu {\n  text "Hi"\n}', { screen: "menu" }],
  ["a declaration with `as`", 'PIECE hud as base {\n  text "Hi"\n}', { extends: "base" }],
  ["a declaration with `in` and `as`", 'PIECE hud in menu as base {\n  text "Hi"\n}', { screen: "menu", extends: "base" }],
  ["a declaration on one line", 'PIECE hud { text "Hi" }', {}],
] as const;

describe("a piece of interface is declared with `view` or with `layout` (I-3855)", () => {
  test.each(FORMS)("%s compiles to the same program with either word", (_label, declaration, parts) => {
    const template = STORY.replace("DECLARATION", () => declaration);
    const files = (keyword: string) => ({ [MAIN_URI]: written(template, keyword) });
    const view = compile(files(VIEW));
    const layout = compile(files(LAYOUT));
    expect(view.sparkle.views.hud).toMatchObject({ name: "hud", ...parts });
    expect(view.context.view.hud).toBeDefined();
    expect(Object.values<any[]>(view.uiSpans).flat().length).toBeGreaterThan(2);
    expect(reported(files(VIEW))).toEqual([]);
    expect(compiled(layout)).toEqual(compiled(view));
  });

  test("the built-ins compile to the same program written with either word", () => {
    const prelude = (text: string) => {
      const compiler = new SparkdownCompiler();
      compiler.configure({
        useBuiltinsPrelude: false,
        skipValidation: true,
        definitions: { builtins: {} as never },
        files: [
          { uri: BUILTINS_PRELUDE_URI, type: "script", name: "__builtins__", ext: "sd", text, version: 0, languageId: "sparkdown" } as never,
        ],
      });
      return compiler.compile({ textDocument: { uri: BUILTINS_PRELUDE_URI } }).program as any;
    };
    const withView = BUILTINS_PRELUDE.replace(/^layout(?= )/gm, VIEW);
    expect(BUILTINS_PRELUDE).not.toMatch(/^view /m);
    expect(withView.match(/^view /gm)).toHaveLength(12);
    const layout = prelude(BUILTINS_PRELUDE);
    expect(Object.keys(layout.sparkle.views)).toHaveLength(12);
    expect(compiled(layout)).toEqual(compiled(prelude(withView)));
  });

  test("a line of prose, a store and a prop may use the word `layout`", () => {
    const source =
      'store layout = "a"\n\ndefine style.box {\n  transition_property = "layout"\n  layout = 1\n}\n\nscene start\n  The layout stays, layout or not.\nend\n';
    expect(reported({ [MAIN_URI]: source })).toEqual([]);
  });
});

const lines = (...text: string[]) => [...text, ""].join("\n");

describe("a compiled program names a piece of interface a view (I-3771)", () => {
  const HUD = ["view hud {", '  text "Hi"', "}", ""];

  test("the program lists views, and has no layouts", () => {
    const program = compile({ [MAIN_URI]: lines(...HUD, "scene start", "  Hello.", "end") });
    expect(program.views.hud).toMatchObject({ $type: "view", $name: "hud" });
    expect(program.context.view.hud).toMatchObject({ $type: "view", $name: "hud" });
    expect(program.sparkle.views.hud).toMatchObject({ kind: "view", name: "hud" });
    for (const names of [program, program.sparkle, program.context]) {
      expect(Object.keys(names).filter((name) => /layout/i.test(name))).toEqual([]);
    }
  });

  test.each([
    ["[[open hud]]", { control: "open", target: "hud" }],
    ["[[close hud]]", { control: "close", target: "hud" }],
    ["[[clear hud]]", { control: "clear", target: "hud" }],
    ["[[navigate menu to hud]]", { control: "navigate", target: "menu" }],
  ])("%s compiles to a directive of the kind view", (written, parts) => {
    const program = compile({
      [MAIN_URI]: lines("screen menu {", "  slot", "}", "", ...HUD, "scene start", `  ${written}`, "  Hello.", "end"),
    });
    expect(program.chunks.table.directives).toMatchObject([{ kind: "view", ...parts }]);
  });

  test.each([
    ["a store", ['store view = "a"', "", "scene start", "  {view}", "end"]],
    ["a parameter and a local", ["function f(view)", "  local views = view", "  return views", "end", "", "scene start", "  {f(1)}", "end"]],
  ])("%s may be named with the word `view`", (_label, source) => {
    expect(reported({ [MAIN_URI]: lines(...source) })).toEqual([]);
  });

  test("a type annotation may name `view`, as it may name `screen` and `component`, and `layout` is no type", () => {
    const types = (type: string) =>
      messages(lines(...HUD, `function f(target: ${type})`, "  return target", "end", "", "scene start", "  {f(1)}", "end"));
    expect(["view", "screen", "component"].flatMap(types)).toEqual([]);
    expect(types("layout")).toEqual(["Unknown type 'layout'"]);
  });
});

describe("messages about a piece of interface call it a view (I-3770)", () => {
  test.each([
    [
      "inside a function",
      'function f()\n  view hud {\n    text "Hi"\n  }\nend\n',
      "'view' is a top-level declaration and cannot be written inside a function",
    ],
    ["inside a scene", 'scene start\n  Hi.\n  view hud {\n    text "Hi"\n  }\nend\n', "view must be at the top level"],
    ["with no body", "view hud\n\nscene start\n  Hi.\nend\n", "A view body goes in braces: `view NAME { … }`."],
    [
      "with a header that cannot be read",
      'view hud: {\n  text "Hi"\n}\n',
      "This view header cannot be read past `view hud`. A view header is `view NAME [in SCREEN] [as PARENT] {`",
    ],
    [
      "with its `{` on the next line",
      'view hud\n{\n  text "Hi"\n}\n',
      "A view's `{` goes at the end of its header line: `view NAME [in SCREEN] [as PARENT] {`.",
    ],
    ["with no `}`", 'view hud {\n  text "Hi"\n', "This view is missing its closing `}`"],
    ["as a define's kind", "define view.box {\n  color = 1\n}\n", "A view is declared with its own keyword: `view NAME { … }`."],
    ["that `[[open]]` cannot find", "scene start\n  [[open attic]]\n  Hi.\nend\n", "Cannot find view named `attic`"],
    [
      "that `[[navigate]]` cannot find",
      "screen menu {\n  slot\n}\n\nscene start\n  [[navigate menu to attic]]\n  Hi.\nend\n",
      "Cannot find view named `attic`",
    ],
    ["left out of `[[clear]]`", "scene start\n  [[clear]]\n  Hi.\nend\n", "Incomplete `clear`: name the view to clear"],
    [
      "cleared with a transition",
      "scene start\n  [[clear textstream using fade]]\n  Hi.\nend\n",
      "`using` names how a view arrives or leaves, and `clear` opens and closes none",
    ],
    [
      "whose `#clear` is bound",
      "store wipes = true\n\nview hud {\n  hud #clear={wipes} {\n    text\n  }\n}\n",
      "the mark is read once when the view is built",
    ],
    [
      "that `@showing` names",
      "define style.box {\n  (@showing(attic)) {\n    opacity = 1\n  }\n}\n",
      "No view or element is named `attic`.",
    ],
    [
      "that a line writes to and none holds",
      "scene start\n  @attic: Hello.\nend\n",
      "No view element is named `attic`, so this line draws nothing.",
    ],
    [
      "that `(write …)` names and none holds",
      "scene start\n  (write this down.)\nend\n",
      "No view element is named `this`, so this is read as a bare parenthetical.",
    ],
    [
      "that could hold the name `(write …)` uses",
      "scene start\n  (write this down.)\nend\n",
      " Name a view element after it, such as `this { text }`.",
    ],
    [
      "that lacks the element of a bare parenthetical",
      'define config.interpreter {\n  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen" }\n}\n\nscene start\n  A young man (age 18) looks up.\nend\n',
      "which the `action` view does not hold, so it is written off screen.",
    ],
    [
      "to add the element of a bare parenthetical to",
      'define config.interpreter {\n  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen" }\n}\n\nscene start\n  A young man (age 18) looks up.\nend\n',
      "or add `speakerparen` to the `action` view.",
    ],
  ])("one %s", (_label, source, message) => {
    expect(messages(source)).toContainEqual(expect.stringContaining(message));
    expect(messages(source).join("\n")).not.toMatch(/\blayouts?\b/i);
  });

  test.each([
    ["inside a function", 'function f()\n  PIECE hud {\n    text "Hi"\n  }\nend\n'],
    ["inside a scene", 'scene start\n  Hi.\n  PIECE hud {\n    text "Hi"\n  }\nend\n'],
    ["inside an `if` of a scene", 'scene start\n  if true then\n    PIECE hud {\n      text "Hi"\n    }\n  end\nend\n'],
    ["with no body", "PIECE hud\n\nscene start\n  Hi.\nend\n"],
    ["with a header that cannot be read", 'PIECE hud: {\n  text "Hi"\n}\n'],
    ["with its `{` on the next line", 'PIECE hud\n{\n  text "Hi"\n}\n'],
    ["with no `}`", 'PIECE hud {\n  text "Hi"\n'],
    ["as a define's kind", "define PIECE.box {\n  color = 1\n}\n"],
    ["as a define's parent", "define style.box as PIECE {\n  color = 1\n}\n"],
    ["after a list a function left open", 'function f()\n  local a = 1,\n  PIECE hud {\n    text "Hi"\n  }\nend\n'],
  ])("one %s is reported with the word that was written, in the same places", (_label, template) => {
    const places = (source: string) =>
      Object.values<any[]>(compile({ [MAIN_URI]: source }).diagnostics ?? {})
        .flat()
        .map((d) => [d.range.start.line, d.message.value ?? d.message]);
    const view = places(written(template, "view"));
    const layout = places(written(template, "layout"));
    expect(view.length).toBeGreaterThan(0);
    expect(view.map(([, message]) => message).join("\n")).toMatch(/\bview\b/);
    expect(layout).toEqual(view.map(([line, message]) => [line, message.replace(/\bview\b/g, "layout")]));
  });

  test("one declared in two scripts", () => {
    const lines = reported({
      [MAIN_URI]: 'view hud {\n  text "One"\n}\n',
      [MAIN_URI.replace("main.sd", "other.sd")]: 'view hud {\n  text "Two"\n}\n',
    });
    expect(lines).toContainEqual(expect.stringContaining("View `hud` is declared in"));
  });
});
