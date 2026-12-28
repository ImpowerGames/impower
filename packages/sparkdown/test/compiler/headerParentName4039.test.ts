import { describe, expect, test } from "vitest";
import GRAMMAR from "../../language/sparkdown.language-grammar.json";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { coded, reportText } from "../reportText";

const OTHER_URI = "inmemory:///other.sd";
const SCENE = "\n\nscene start\n  Hi.\nend\n";

const reported = (program: SparkProgram): string[] =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ severity, range: { start, end }, code, data, message }) =>
      `${severity} ${start.line}:${start.character}-${end.line}:${end.character} ${reportText({ code, message, data })}`,
    );

const reports = (source: string, seedBuiltinsIntoStory = false) =>
  reported(programCompiler({ [MAIN_URI]: source + SCENE }, { seedBuiltinsIntoStory }).compile().program);

const FORMS = {
  define: ["define KIND.NAME as PARENT {", "define KIND.NAME {"],
  component: ["component NAME[(PARAMETERS)] as PARENT {", "component NAME[(PARAMETERS)] {"],
} as const;

const missing = (kind: keyof typeof FORMS, mode = "") =>
  coded(mode ? "missing-parent-name-in-amendment" : "missing-parent-name", { declaration: `${mode}${kind}`, header_with_parent: `${mode}${FORMS[kind][0]}`, header: `${mode}${FORMS[kind][1]}` });

const unknown = (name: string) =>
  `No component is named \`${name}\`. The \`as\` parent of \`component NAME as PARENT { … }\` is declared as \`component PARENT { … }\`.`;

const self = (name: string) =>
  `\`component ${name}\` is never its own parent. Name another component after \`as\`, or remove \`as ${name}\`.`;

const NAME_RULE =
  "Define names and `as` parents use only A–Z, a–z, 0–9 and `_`, start with a letter or `_`, and may hold an `@` between two of those characters (`mia@night`).";

describe("a header with no parent name after `as` (I-4039, I-3107)", () => {
  test.each([
    ["define character.bell as {", "0:22-0:24", "define"],
    ["define character.bell as{", "0:22-0:24", "define"],
    ["define character.bell as --[[later]] {", "0:22-0:24", "define"],
    ["define character.bell as\n{", "0:22-0:24", "define"],
    ["define bell as {", "0:12-0:14", "define"],
    ["component chip as {", "0:15-0:17", "component"],
    ["component chip as{", "0:15-0:17", "component"],
    ["component chip as --[[later]] {", "0:15-0:17", "component"],
    ["component chip as\n{", "0:15-0:17", "component"],
    ["component chip(title) as {", "0:22-0:24", "component"],
  ] as const)("%j says that the name is missing, on `as`", (header, range, kind) => {
    expect(reports(`${header}\n}`)).toEqual([`1 ${range} ${missing(kind)}`]);
  });

  test.each([
    ["define character.bell as", "0:22-0:24", "define"],
    ["define character.bell as -- later", "0:22-0:24", "define"],
    ["component chip as", "0:15-0:17", "component"],
    ["component chip as -- later", "0:15-0:17", "component"],
  ] as const)("%j with no body says so too", (header, range, kind) => {
    expect(reports(header)).toEqual([`1 ${range} ${missing(kind)}`]);
  });

  test("a replaced component says so in its own form", () => {
    expect(reports("component chip {\n}\n\nreplace component chip as {\n}")).toEqual([`2 3:23-3:25 ${missing("component", "replace ")}`]);
  });

  test("a declaration in the body gives its own `as` to no header around it", () => {
    const about = (source: string) => reports(source).filter((report) => report.includes("missing-parent-name") || report.includes("is named"));
    expect(about("layout hud {\n  define character.bell as\n}")).toEqual([]);
    expect(about("component hud {\n  component inner as d {\n  }\n}")).toEqual([]);
    expect(about("define tool {\n  function use()\n    component hud as\n  end\n}")).toEqual([`1 2:18-2:20 ${missing("component")}`]);
  });

  test("a name that cannot be a parent keeps its message", () => {
    expect(reports("define character.bell as 2 {\n}")).toEqual([`1 0:25-0:26 \`2\` cannot be an \`as\` parent. ${NAME_RULE}`]);
    expect(reports("component hud as 2 {\n}")).toEqual([expect.stringMatching(/^1 0:0-0:13 This component header cannot be read past `component hud`\./)]);
  });
});

describe("the parent of a component (I-4039, I-3841)", () => {
  test("is reported on its name when nothing has it", () => {
    expect(reports("component chip as d {\n}")).toEqual([`1 0:18-0:19 ${unknown("d")}`]);
    expect(reports("component chip(title) as c {\n}")).toEqual([`1 0:25-0:26 ${unknown("c")}`]);
    expect(reports("component chip {\n}\n\nreplace component chip as d {\n}")).toEqual([`1 3:26-3:27 ${unknown("d")}`]);
  });

  test("is not a layout", () => {
    expect(reports("layout base {\n}\n\ncomponent chip as base {\n}")).toEqual([`1 3:18-3:22 ${unknown("base")}`]);
    expect(reports("component chip as main {\n}")).toEqual([`1 0:18-0:22 ${unknown("main")}`]);
  });

  test.each([false, true])("may be declared or built in (builtins seeded: %s)", (seeded) => {
    expect(reports("component chip as card {\n}\n\ncomponent card {\n}", seeded)).toEqual([]);
    expect(reports("component chip as button {\n}\n\ncomponent tag as component {\n}", seeded)).toEqual([]);
  });

  test("may be any builtin element, for a component", () => {
    const names = /\(([a-z0-9_|]+)\)/.exec(GRAMMAR.repository.BuiltinComponentName.match)![1]!.split("|");
    expect(names).toContain("button");
    expect(reports(names.map((name) => `component my_${name} as ${name} {\n}`).join("\n\n"))).toEqual([]);
  });

  test.each([false, true])("is never the declaration itself, unless that name is built in (builtins seeded: %s)", (seeded) => {
    expect(reports("component chip as chip {\n}", seeded)).toEqual([`1 0:18-0:22 ${self("chip")}`]);
    expect(reports("component button as button {\n}", seeded)).toEqual([]);
  });

  test("a header that cannot be read past its parent reports only that", () => {
    expect(reports("component hud as d.e {\n}")).toEqual([expect.stringMatching(/^1 0:0-0:18 This component header cannot be read past `component hud as d`\./)]);
  });

  test("a declaration in a scene reports only its place", () => {
    expect(reports("scene first\n  component hud as d {\n  }\nend")).toEqual([
      expect.stringMatching(/^1 1:\S+ definition-inside-flow \{"keyword":"component"\}$/),
    ]);
  });
});

describe("a parent declared in another file", () => {
  test("a component's report follows the declaration as it is added, renamed and removed", () => {
    const main = `component chip as base {\n}${SCENE}`;
    const declared = "component base {\n}\n";
    const report = [`1 0:18-0:22 ${unknown("base")}`];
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
