import { describe, expect, test } from "vitest";
import GRAMMAR from "../../language/sparkdown.language-grammar.json";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { MAIN_URI, programCompiler } from "../program/programHarness";

const OTHER_URI = "inmemory:///other.sd";
const SCENE = "\n\nscene start\n  Hi.\nend\n";

const reported = (program: SparkProgram): string[] =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ severity, range: { start, end }, message }) =>
      `${severity} ${start.line}:${start.character}-${end.line}:${end.character} ${typeof message === "string" ? message : message.value}`,
    );

const reports = (source: string, seedBuiltinsIntoStory = false) =>
  reported(programCompiler({ [MAIN_URI]: source + SCENE }, { seedBuiltinsIntoStory }).compile().program);

const FORMS = {
  define: ["define KIND.NAME as PARENT {", "define KIND.NAME {"],
  layout: ["layout NAME [in SCREEN] as PARENT {", "layout NAME [in SCREEN] {"],
  component: ["component NAME[(PARAMETERS)] as PARENT {", "component NAME[(PARAMETERS)] {"],
} as const;

const missing = (kind: keyof typeof FORMS, mode = "") =>
  `This ${mode}${kind} has no parent name after \`as\`. Write \`${mode}${FORMS[kind][0]}\`, or leave out \`as\`: \`${mode}${FORMS[kind][1]}\`.`;

const unknown = (kind: "layout" | "component", name: string) =>
  `No ${kind} is named \`${name}\`. The \`as\` parent of \`${kind} NAME as PARENT { … }\` is declared as \`${kind} PARENT { … }\`.`;

const self = (kind: "layout" | "component", name: string) =>
  `\`${kind} ${name}\` is never its own parent. Name another ${kind} after \`as\`, or remove \`as ${name}\`.`;

const NAME_RULE =
  "Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).";

describe("a header with no parent name after `as` (I-4039, I-3107)", () => {
  test.each([
    ["define character.bell as {", "0:22-0:24", "define"],
    ["define character.bell as{", "0:22-0:24", "define"],
    ["define character.bell as --[[later]] {", "0:22-0:24", "define"],
    ["define character.bell as\n{", "0:22-0:24", "define"],
    ["define bell as {", "0:12-0:14", "define"],
    ["layout hud as {", "0:11-0:13", "layout"],
    ["layout hud as{", "0:11-0:13", "layout"],
    ["layout hud as --[[later]] {", "0:11-0:13", "layout"],
    ["layout hud as\n{", "0:11-0:13", "layout"],
    ["layout hud in menu as {", "0:19-0:21", "layout"],
    ["layout hud as in menu {", "0:11-0:13", "layout"],
    ["component chip as {", "0:15-0:17", "component"],
    ["component chip(title) as {", "0:22-0:24", "component"],
  ] as const)("%j says that the name is missing, on `as`", (header, range, kind) => {
    expect(reports(`${header}\n}\n\nscreen menu {\n  slot\n}`)).toEqual([`1 ${range} ${missing(kind)}`]);
  });

  test.each([
    ["define character.bell as", "0:22-0:24", "define"],
    ["define character.bell as -- later", "0:22-0:24", "define"],
    ["layout hud as", "0:11-0:13", "layout"],
    ["component chip as -- later", "0:15-0:17", "component"],
  ] as const)("%j with no body says so too", (header, range, kind) => {
    expect(reports(header)).toEqual([`1 ${range} ${missing(kind)}`]);
  });

  test("a replaced layout says so in its own form", () => {
    expect(reports("replace layout main as {\n}")).toEqual([`2 0:20-0:22 ${missing("layout", "replace ")}`]);
  });

  test("a screen, which has no parent, keeps its message", () => {
    expect(reports("screen menu as {\n}")).toEqual([
      expect.stringMatching(/^1 0:0-0:11 This screen header cannot be read past `screen menu`\. A screen header is `screen NAME \{`/),
    ]);
    expect(reports("replace screen menu as {\n}")).toEqual([
      "2 0:0-0:19 This `replace` header cannot be read past `replace screen menu`. Write `replace screen menu { … }`, with its body inside the braces.",
    ]);
  });

  test("a declaration in the body gives its own `as` to no header around it", () => {
    const about = (source: string) => reports(source).filter((report) => report.includes("parent name after") || report.includes("is named"));
    expect(about("layout hud {\n  define character.bell as\n}")).toEqual([]);
    expect(about("layout hud {\n  layout inner as d {\n  }\n}")).toEqual([]);
    expect(about("define tool {\n  function use()\n    layout hud as\n  end\n}")).toEqual([`1 2:15-2:17 ${missing("layout")}`]);
  });

  test("a name that cannot be a parent keeps its message", () => {
    expect(reports("define character.bell as 2 {\n}")).toEqual([`1 0:25-0:26 \`2\` cannot be an \`as\` parent. ${NAME_RULE}`]);
    expect(reports("layout hud as 2 {\n}")).toEqual([expect.stringMatching(/^1 0:0-0:10 This layout header cannot be read past `layout hud`\./)]);
  });
});

describe("the parent of a layout and of a component (I-4039, I-3841)", () => {
  test("is reported on its name when nothing has it", () => {
    expect(reports("layout hud as d {\n}")).toEqual([`1 0:14-0:15 ${unknown("layout", "d")}`]);
    expect(reports("component chip(title) as c {\n}")).toEqual([`1 0:25-0:26 ${unknown("component", "c")}`]);
    expect(reports("replace layout main as d {\n}")).toEqual([`1 0:23-0:24 ${unknown("layout", "d")}`]);
  });

  test("is not a declaration of the other kind", () => {
    expect(reports("component card {\n}\n\nlayout hud as card {\n}")).toEqual([`1 3:14-3:18 ${unknown("layout", "card")}`]);
    expect(reports("layout base {\n}\n\ncomponent chip as base {\n}")).toEqual([`1 3:18-3:22 ${unknown("component", "base")}`]);
    expect(reports("component chip as main {\n}")).toEqual([`1 0:18-0:22 ${unknown("component", "main")}`]);
    expect(reports("layout hud as button {\n}")).toEqual([`1 0:14-0:20 ${unknown("layout", "button")}`]);
  });

  test.each([false, true])("may be declared or built in (builtins seeded: %s)", (seeded) => {
    expect(
      reports("layout hud as base {\n}\n\nlayout base {\n}\n\ncomponent chip as card {\n}\n\ncomponent card {\n}", seeded),
    ).toEqual([]);
    expect(reports("layout hud as main {\n}\n\nlayout pause as layout {\n}", seeded)).toEqual([]);
  });

  test("may be any builtin element, for a component", () => {
    const names = /\(([a-z0-9_|]+)\)/.exec(GRAMMAR.repository.BuiltinComponentName.match)![1]!.split("|");
    expect(names).toContain("button");
    expect(reports(names.map((name) => `component my_${name} as ${name} {\n}`).join("\n\n"))).toEqual([]);
  });

  test.each([false, true])("is never the declaration itself, unless that name is built in (builtins seeded: %s)", (seeded) => {
    expect(reports("layout hud as hud {\n}", seeded)).toEqual([`1 0:14-0:17 ${self("layout", "hud")}`]);
    expect(reports("component chip as chip {\n}", seeded)).toEqual([`1 0:18-0:22 ${self("component", "chip")}`]);
    expect(reports("layout main as main {\n}\n\ncomponent button as button {\n}", seeded)).toEqual([
      "2 0:0-0:11 Redefinition of layout `main`, previously defined in the built-in definitions. Use `replace layout main as main { … }` to replace it.",
    ]);
  });

  test("a header that cannot be read past its parent reports only that", () => {
    expect(reports("layout hud as d.e {\n}")).toEqual([expect.stringMatching(/^1 0:0-0:15 This layout header cannot be read past `layout hud as d`\./)]);
  });

  test("a declaration in a scene reports only its place", () => {
    expect(reports("scene first\n  layout hud as d {\n  }\nend")).toEqual([
      expect.stringMatching(/^1 1:\S+ layout must be at the top level/),
    ]);
  });
});

describe("a parent declared in another file", () => {
  test.each([
    ["layout", "hud", "0:14-0:18"],
    ["component", "chip", "0:18-0:22"],
  ] as const)("a %s's report follows the declaration as it is added, renamed and removed", (kind, name, range) => {
    const main = `${kind} ${name} as base {\n}${SCENE}`;
    const declared = `${kind} base {\n}\n`;
    const report = [`1 ${range} ${unknown(kind, "base")}`];
    const project = programCompiler({ [MAIN_URI]: main, [OTHER_URI]: "" });
    const cold = (other: string) => reported(programCompiler({ [MAIN_URI]: main, [OTHER_URI]: other }).compile().program);
    const written = (text: string, version: number, before: string) => {
      const lines = before.split("\n");
      project.compiler.updateDocument({
        textDocument: { uri: OTHER_URI, version },
        contentChanges: [
          { range: { start: { line: 0, character: 0 }, end: { line: lines.length - 1, character: lines.at(-1)!.length } }, text },
        ],
      });
      const warm = reported(project.compile().program);
      expect(warm).toEqual(cold(text));
      return warm;
    };

    expect(reported(project.compile().program)).toEqual(report);
    expect(cold("")).toEqual(report);
    expect(written(declared, 2, "")).toEqual([]);
    const renamed = declared.replace("base", "bass");
    expect(written(renamed, 3, declared)).toEqual(report);
    expect(written(declared, 4, renamed)).toEqual([]);
    expect(written("", 5, declared)).toEqual(report);
  });
});
