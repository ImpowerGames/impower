import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";

const SPELLINGS = { layout: "layout", view: "view  " };

type Spelling = keyof typeof SPELLINGS;

const compile = (source: string) => programCompiler({ [MAIN_URI]: source }).compile().program as any;

const written = (template: string, spelling: Spelling) => template.replaceAll("PIECE", SPELLINGS[spelling]);

const reported = (source: string): string[] =>
  Object.values<any[]>(compile(source).diagnostics ?? {})
    .flat()
    .map((d) => `${d.severity} ${JSON.stringify(d.range)} ${d.message.value ?? d.message}`);

const saved = (program: any) => {
  const { contextRevision, ...rest } = JSON.parse(JSON.stringify(program));
  expect(contextRevision).toBeDefined();
  return rest;
};

const STORY = `
screen menu {
  panel {
    slot
  }
}

PIECE base {
  column { text "Base" }
}

DECLARATION

scene start
  [[open hud]]
  Hello.
end
`;

const FORMS = [
  ["a plain declaration", 'PIECE hud {\n  text "Hi"\n}'],
  ["a declaration with `in`", 'PIECE hud in menu {\n  text "Hi"\n}'],
  ["a declaration with `as`", 'PIECE hud as base {\n  text "Hi"\n}'],
  ["a declaration with `in` and `as`", 'PIECE hud in menu as base {\n  text "Hi"\n}'],
  ["a declaration on one line", 'PIECE hud { text "Hi" }'],
] as const;

describe("a piece of interface written with `view` (I-3765)", () => {
  test.each(FORMS)("%s compiles to the program `layout` gives", (_label, declaration) => {
    const template = STORY.replace("DECLARATION", () => declaration);
    const layout = compile(written(template, "layout"));
    const view = compile(written(template, "view"));
    expect(view.sparkle.layouts.hud).toMatchObject({ kind: "layout", name: "hud" });
    expect(view.context.layout.hud.$type).toBe("layout");
    expect(view.uiSpans).toBeDefined();
    expect(saved(view)).toEqual(saved(layout));
  });

  test.each([
    [
      "inside a function",
      'function f()\n  PIECE hud {\n    text "Hi"\n  }\nend\n',
      "is a top-level declaration and cannot be written inside a function",
    ],
    ["inside a scene", 'scene start\n  Hi.\n  PIECE hud {\n    text "Hi"\n  }\nend\n', "must be at the top level"],
    ["with no body", "PIECE hud\n\nscene start\n  Hi.\nend\n", "body goes in braces"],
    ["with a header that cannot be read", 'PIECE hud: {\n  text "Hi"\n}\n', "cannot be read past"],
    ["with its `{` on the next line", 'PIECE hud\n{\n  text "Hi"\n}\n', "goes at the end of its header line"],
    ["with no `}`", 'PIECE hud {\n  text "Hi"\n', "missing its closing"],
  ])("%s reports what `layout` reports", (_label, template, message) => {
    const layout = reported(written(template, "layout"));
    expect(layout.some((line) => line.includes(message))).toBe(true);
    const keywordEnd = (line: string) =>
      line.includes("'layout' is a top-level") ? line.replace('"end":{"line":1,"character":8}', '"end":{"line":1,"character":6}') : line;
    expect(reported(written(template, "view"))).toEqual(
      layout.map((line) => keywordEnd(line).replaceAll("past `layout hud`", "past `view   hud`")),
    );
  });

  test("ends an unfinished list on the line before it as `layout` does", () => {
    const messages = (spelling: Spelling) =>
      reported(
        written(
          'store a = 1\nstore b = 1\nfunction f()\n  a, b = 1,\n  PIECE hud {\n    text "Hi"\n  }\nend\n\nscene start\n  {f()}\nend\n',
          spelling,
        ),
      ).map((line) => line.replace(/^\d+ \{.*?\}\} /, ""));
    expect(messages("layout")).toContain("Expected identifier when parsing expression, got 'layout'");
    expect(messages("view")).toEqual(
      messages("layout").map((message) => message.replace("got 'layout'", "got 'view'")),
    );
  });

  test.each([
    ["a kind", (kind: string) => `define ${kind}.box {\n  color = 1\n}\n`],
    ["an `as` parent", (kind: string) => `define character.X as ${kind} {\n  name = "X"\n}\n`],
  ])("%s of a define is refused as `layout` is", (_label, source) => {
    const refusals = (kind: string) =>
      Object.values<any[]>(compile(source(kind)).diagnostics ?? {})
        .flat()
        .map((d) => `${d.severity} ${d.range.start.line}:${d.range.start.character} ${d.message.value ?? d.message}`);
    const layout = refusals("layout");
    expect(layout).toContainEqual(
      expect.stringContaining("A layout is declared with its own keyword: `layout NAME { … }`."),
    );
    expect(refusals("view")).toEqual(layout.map((line) => line.replaceAll("layout", "view")));
  });
});
