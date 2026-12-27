import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler, scriptFiles } from "../program/programHarness";
import { withTypes } from "../typecheck/compiledTypes";

const compile = (files: Record<string, string>) => programCompiler(files).compile().program as any;

const compileSeeded = (source: string) =>
  programCompiler({}, { seedBuiltinsIntoStory: true, files: scriptFiles({ [MAIN_URI]: source }) as never }).compile().program as any;

const reported = (files: Record<string, string>): string[] =>
  Object.values<any[]>(compile(files).diagnostics ?? {})
    .flat()
    .map((d) => `${d.severity} ${d.range.start.line}:${d.range.start.character} ${d.message.value ?? d.message}`);

const messages = (source: string) => reported({ [MAIN_URI]: source }).map((line) => line.replace(/^\d+ \d+:\d+ /, ""));

const written = (template: string, keyword: string) => template.replaceAll("PIECE", keyword);

const STORY = `
screen menu {
  panel {
    slot
  }
}

layout base {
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

describe("a piece of interface is declared with `layout` alone (I-3855, I-3860)", () => {
  test.each(FORMS)("%s written with `layout` declares it, and written with `view` declares nothing", (_label, declaration, parts) => {
    const template = STORY.replace("DECLARATION", () => declaration);
    const layout = compile({ [MAIN_URI]: written(template, "layout") });
    expect(layout.sparkle.layouts.hud).toMatchObject({ name: "hud", ...parts });
    expect(layout.context.layout.hud).toBeDefined();
    expect(Object.values<any[]>(layout.uiSpans).flat().length).toBeGreaterThan(2);
    expect(reported({ [MAIN_URI]: written(template, "layout") })).toEqual([]);

    const view = compile({ [MAIN_URI]: written(template, "view") });
    expect(Object.keys(view.sparkle.layouts)).toContain("base");
    expect(Object.keys(view.sparkle.layouts)).not.toContain("hud");
    expect(view.context.layout.hud).toBeUndefined();
  });

  test("`view` is no kind of define", () => {
    const source = "define view.hud {\n  color = 1\n}\n";
    expect(messages(source)).toContain("`view` is not a builtin kind or a type declared with `define view { … }`.");
  });

  test.each(["view", "layout"])("a line of prose, a store and a prop may use the word `%s`", (word) => {
    const source = `store ${word} = "a"\n\ndefine style.box {\n  transition_property = "${word}"\n  ${word} = 1\n}\n\nscene start\n  The ${word} stays, ${word} or not.\nend\n`;
    expect(reported({ [MAIN_URI]: source })).toEqual([]);
  });
});

const lines = (...text: string[]) => [...text, ""].join("\n");

describe("a compiled program names a piece of interface a layout (I-3861)", () => {
  const HUD = ["layout hud {", '  text "Hi"', "}", ""];

  test("the program lists layouts, and has no views", () => {
    const program = compile({ [MAIN_URI]: lines(...HUD, "scene start", "  Hello.", "end") });
    expect(program.layouts.hud).toMatchObject({ $type: "layout", $name: "hud" });
    expect(program.context.layout.hud).toMatchObject({ $type: "layout", $name: "hud" });
    expect(program.sparkle.layouts.hud).toMatchObject({ kind: "layout", name: "hud" });
    for (const names of [program, program.sparkle, program.context]) {
      expect(Object.keys(names).filter((name) => /view/i.test(name))).toEqual([]);
    }
  });

  test.each([
    ["[[open hud]]", { control: "open", target: "hud" }],
    ["[[close hud]]", { control: "close", target: "hud" }],
    ["[[clear hud]]", { control: "clear", target: "hud" }],
    ["[[open menu to hud]]", { control: "open", target: "menu", to: ["hud"] }],
  ])("%s compiles to a directive of the kind layout", (written, parts) => {
    const program = compile({
      [MAIN_URI]: lines("layout menu {", "  slot { hud }", "}", "", ...HUD, "scene start", `  ${written}`, "  Hello.", "end"),
    });
    expect(program.chunks.table.directives).toMatchObject([{ kind: "layout", ...parts }]);
  });

  test.each([
    ["a store", ['store view = "a"', "", "scene start", "  {view}", "end"]],
    ["a parameter and a local", ["function f(view)", "  local views = view", "  return views", "end", "", "scene start", "  {f(1)}", "end"]],
  ])("%s may be named with the word `view`", (_label, source) => {
    expect(reported({ [MAIN_URI]: lines(...source) })).toEqual([]);
  });

  test("a type annotation may name `layout`, as it may name `screen` and `component`, and `view` is no type", async () => {
    const types = async (type: string) => {
      const source = lines(...HUD, `function f(target: ${type})`, "  return target", "end", "", "scene start", "  {f(1)}", "end");
      const { compiler, compile } = programCompiler({ [MAIN_URI]: source });
      const { program } = await withTypes(compiler, compile().program);
      return Object.values(program.diagnostics ?? {}).flat().map(({ message }) => message);
    };
    for (const type of ["layout", "screen", "component"]) expect(await types(type), type).toEqual([]);
    expect(await types("view")).toEqual(["Unknown type 'view'"]);
  });
});

describe("messages about a piece of interface call it a layout (I-3860)", () => {
  test.each([
    [
      "inside a function",
      'function f()\n  layout hud {\n    text "Hi"\n  }\nend\n',
      "'layout' is a top-level declaration and cannot be written inside a function",
    ],
    ["inside a scene", 'scene start\n  Hi.\n  layout hud {\n    text "Hi"\n  }\nend\n', "layout must be at the top level"],
    [
      "inside an `if` of a scene",
      'scene start\n  if true then\n    layout hud {\n      text "Hi"\n    }\n  end\nend\n',
      "layout must be at the top level",
    ],
    ["as a define's parent", "define style.box as layout {\n  color = 1\n}\n", "A layout is declared with its own keyword: `layout NAME { … }`."],
    ["with no body", "layout hud\n\nscene start\n  Hi.\nend\n", "A layout body goes in braces: `layout NAME { … }`."],
    [
      "with a header that cannot be read",
      'layout hud: {\n  text "Hi"\n}\n',
      "This layout header cannot be read past `layout hud`. A layout header is `layout NAME [in SCREEN] [as PARENT] {`",
    ],
    [
      "with its `{` on the next line",
      'layout hud\n{\n  text "Hi"\n}\n',
      "A layout's `{` goes at the end of its header line: `layout NAME [in SCREEN] [as PARENT] {`.",
    ],
    ["with no `}`", 'layout hud {\n  text "Hi"\n', "This layout is missing its closing `}`"],
    ["as a define's kind", "define layout.box {\n  color = 1\n}\n", "A layout is declared with its own keyword: `layout NAME { … }`."],
    ["that `[[open]]` cannot find", "scene start\n  [[open attic]]\n  Hi.\nend\n", "Cannot find layout named `attic`"],
    [
      "that `[[open … to …]]` cannot find",
      "layout menu {\n  slot { cellar }\n}\n\nlayout cellar {\n}\n\nscene start\n  [[open menu to attic]]\n  Hi.\nend\n",
      "Cannot find layout named `attic`",
    ],
    ["left out of `[[clear]]`", "scene start\n  [[clear]]\n  Hi.\nend\n", "Incomplete `clear`: name the layout to clear"],
    [
      "cleared with a transition",
      "scene start\n  [[clear textstream using fade]]\n  Hi.\nend\n",
      "`using` names how a layout arrives or leaves, and `clear` opens and closes none",
    ],
    [
      "that `@showing` names",
      "define style.box {\n  (@showing(attic)) {\n    opacity = 1\n  }\n}\n",
      "No layout or element is named `attic`.",
    ],
    [
      "that a line writes to and none holds",
      "scene start\n  @attic: Hello.\nend\n",
      "No layout element is named `attic`, so this line draws nothing.",
    ],
    [
      "that `(write …)` names and none holds",
      "scene start\n  (write this down.)\nend\n",
      "No layout element is named `this`, so this is read as a bare parenthetical.",
    ],
    [
      "that could hold the name `(write …)` uses",
      "scene start\n  (write this down.)\nend\n",
      " Name a layout element after it, such as `this { text }`.",
    ],
    [
      "that lacks the element of a bare parenthetical",
      'define config.interpreter {\n  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen" }\n}\n\nscene start\n  A young man (age 18) looks up.\nend\n',
      "which the `action` layout does not hold, so it is written off screen.",
    ],
    [
      "to add the element of a bare parenthetical to",
      'define config.interpreter {\n  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen" }\n}\n\nscene start\n  A young man (age 18) looks up.\nend\n',
      "or add `speakerparen` to the `action` layout.",
    ],
  ])("one %s", (_label, source, message) => {
    expect(messages(source)).toContainEqual(expect.stringContaining(message));
    expect(messages(source).join("\n")).not.toMatch(/\bviews?\b/i);
  });

  test.each(["layout", "screen", "component"])("a define of the kind `%s` gets that message alone", (word) => {
    const message = expect.stringMatching(`^A ${word} is declared with its own keyword`);
    const scene = "\n\nscene start\n  Hi.\nend\n";
    expect(messages(`define ${word}.box {\n  color = 1\n}${scene}`)).toEqual([message]);
    expect(messages(`define ${word} {\n  color = 1\n}${scene}`)).toEqual([message]);
    expect(messages(`define ${word} {\n}${scene}`)).toEqual([message]);
    expect(messages(`define ${word} {\n  ["$recursive"] = true\n  color = 1\n}${scene}`)).toEqual([message]);
    expect(messages(`define ${word} {\n  ["$recursive"] = true\n}${scene}`)).toEqual([]);
    expect(messages(`define box as ${word} {\n  color = 1\n}${scene}`).join("\n")).not.toContain("Cannot find type");
  });

  test.each([
    ["a kind", "define view {\n  price = 1\n}\n", { $default: { price: 1 } }],
    [
      "a kind and a definition named `main`",
      "define view {\n  price = 1\n}\n\ndefine view.main {\n  price = 2\n}\n",
      { $default: { price: 1 }, main: { price: 2 } },
    ],
  ])("%s that the author names `view` holds what the author wrote and changes no layout", (_label, defines, held) => {
    const scene = "\nscene start\n  Hi.\nend\n";
    const plain = compileSeeded(scene);
    expect(Object.values(plain.diagnostics ?? {}).flat()).toEqual([]);
    const program = compileSeeded(defines + scene);
    expect(messages(defines + scene)).toEqual([]);
    expect(program.context.view).toMatchObject(held);
    expect(Object.keys(program.context.view)).toEqual(Object.keys(held));
    expect(plain.context.layout.main).toMatchObject({ $type: "layout", $name: "main", stage: { backdrop: { image: "transparent" } } });
    expect(program.context.layout).toEqual(plain.context.layout);
    expect(program.sparkle.layouts).toEqual(plain.sparkle.layouts);
  });

  test("one declared in two scripts", () => {
    const lines = reported({
      [MAIN_URI]: 'layout hud {\n  text "One"\n}\n',
      [MAIN_URI.replace("main.sd", "other.sd")]: 'layout hud {\n  text "Two"\n}\n',
    });
    expect(lines).toContainEqual(expect.stringContaining("Redefinition of layout `hud`, previously defined at line 1 of "));
  });
});
