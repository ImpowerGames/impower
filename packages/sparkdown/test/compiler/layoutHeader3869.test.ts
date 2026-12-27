import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { errorsOf, MAIN_URI, programCompiler, scriptFiles } from "../program/programHarness";
import { tokenize } from "./vscodeGrammarSnapshot";

const SCENE = "\n\nscene start\n  Hi.\nend\n";

const compile = (source: string): SparkProgram => programCompiler({ [MAIN_URI]: source + SCENE }).compile().program;

const compileSeeded = (source: string): SparkProgram =>
  programCompiler({}, { seedBuiltinsIntoStory: true, files: scriptFiles({ [MAIN_URI]: source + SCENE }) as never }).compile().program;

const namesOf = (table: object | undefined) => Object.keys(table ?? {});

const withoutPlaces = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (key, inner) => (key === "span" || key === "exprId" ? undefined : inner)));

const BASE = 'layout base {\n  column { text "Base" }\n}\n\nlayout frame {\n  slot { hud }\n}\n\n';

const partsOf = (program: SparkProgram, name: string) => ({
  context: withoutPlaces(program.context?.["layout"]?.[name]),
  tree: withoutPlaces(program.sparkle?.layouts?.[name]),
});

describe("a layout is declared by `layout NAME { … }` and nothing else (I-3869)", () => {
  test.each(["screen menu {\n  panel { slot }\n}", "screen menu {}", "screen menu { slot }"])("%j declares no layout", (source) => {
    const plain = compile("");
    const program = compile(source);
    expect(namesOf(program.sparkle)).toEqual(namesOf(plain.sparkle));
    expect(namesOf(program.sparkle?.layouts)).toEqual(namesOf(plain.sparkle?.layouts));
    expect(namesOf(program.context)).toEqual(namesOf(plain.context));
    expect(namesOf(program.context?.["layout"])).toEqual(namesOf(plain.context?.["layout"]));
    expect(errorsOf(program)).toEqual([[0, expect.stringContaining("statement must be inside a scene or branch")]]);
  });

  test.each(["in frame", "as base", "in frame as base", "as main"])("`%s` after a layout's name joins it to nothing and gives it no parent", (words) => {
    const body = '{\n  text "Hi"\n}';
    const plain = partsOf(compile(`${BASE}layout hud ${body}`), "hud");
    expect(plain.tree).toEqual({ kind: "layout", name: "hud", children: [expect.objectContaining({ tag: "text" })] });
    expect(plain.context).toEqual({ $type: "layout", $name: "hud", $recursive: true, text: expect.anything() });
    const program = compile(`${BASE}layout hud ${words} ${body}`);
    expect(partsOf(program, "hud")).toEqual(plain);
    expect(errorsOf(program)).toEqual([
      [BASE.split("\n").length - 1, expect.stringMatching(/^This layout header cannot be read past `layout hud`\. A layout header is `layout NAME \{`,/)],
    ]);
  });

  test("a component's `as` still compiles to the parent it names", () => {
    const program = compile('component card(title) {\n  text title\n}\n\ncomponent tile(title) as card {\n  text title\n}');
    expect(errorsOf(program)).toEqual([]);
    expect(program.sparkle?.components?.["tile"]).toMatchObject({ name: "tile", extends: "card", params: ["title"] });
    expect(program.context?.["component"]?.["tile"]).toMatchObject({ $extends: "card" });
  });

  test.each([
    ["screen menu {}", []],
    ["layout hud in frame {}", ["layout", "hud"]],
    ["layout hud as base {}", ["layout", "hud"]],
    ["replace layout hud in frame {}", ["replace", "layout", "hud"]],
    ["component hud as base {}", ["component", "hud", "as", "base"]],
  ])("the words of %j coloured as a declaration's are %j", async (header, coloured) => {
    const [line] = await tokenize(`${header}\n`);
    const declaring = line!.tokens.filter(({ scopes }) => /^(?:keyword\.control\.|entity\.name\.type\.define\.)/.test(scopes.at(-1)!));
    expect(declaring.map(({ text }) => text)).toEqual(coloured);
  });

  test.each([
    ["the project's own layouts", compile],
    ["the built-in ones among them", compileSeeded],
  ])("a compiled program has no list of screens, with %s", (_, compiled) => {
    const program = compiled('layout frame {\n  slot { hud }\n}\n\nlayout hud {\n  text "Hi"\n}');
    expect(errorsOf(program)).toEqual([]);
    expect(namesOf(program.sparkle?.layouts)).toEqual(expect.arrayContaining(["frame", "hud", "main"]));
    for (const table of [program, program.sparkle, program.context]) expect(namesOf(table)).not.toContain("screens");
    expect(namesOf(program.context)).not.toContain("screen");
  });
});
