import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { compileScript, MAIN_URI, programSession } from "../program/programHarness";

const SCENE = "scene start\n  Hi.\nend\n\n";
const GADGET = "define gadget {\n  power = 0\n}\n\n";

const reported = (program: SparkProgram): string[] =>
  (program.diagnostics?.[MAIN_URI] ?? []).map(({ range: { start, end }, severity, message }) => {
    const text = typeof message === "string" ? message : message.value;
    return `${start.line}:${start.character}-${end.line}:${end.character} ${severity} ${text}`;
  });

const messages = (program: SparkProgram): string[] => reported(program).map((report) => report.slice(report.indexOf(" ") + 1));

const repeated = (program: SparkProgram): string[] => reported(program).filter((report) => report.includes("Duplicate identifier"));

const duplicate = (at: string, name: string, line: number) =>
  `${at} 1 Duplicate identifier \`${name}\`. A property named \`${name}\` already exists on line ${line}`;

const structOf = (program: SparkProgram, type: string, name: string) =>
  (program.context as Record<string, Record<string, Record<string, unknown>>>)[type]?.[name];

describe("a key written twice in one define body is reported on the second key (I-3918)", () => {
  test.each([
    ["a field", `${GADGET}define gadget.mine {\n  power = 1\n  power = 2\n}\n`, [duplicate("10:2-10:7", "power", 10)]],
    ["a block", "define character.x {\n  steps {\n    1\n  }\n  steps {\n    2\n  }\n}\n", [duplicate("8:2-8:7", "steps", 6)]],
    ["the kind itself", "define gadget {\n  power = 0\n  power = 1\n}\n", [duplicate("6:2-6:7", "power", 6)]],
    [
      "an `override`",
      `${GADGET}define gadget.mine {\n  power = 1\n}\n\noverride gadget.mine {\n  power = 2\n  power = 3\n}\n`,
      [duplicate("14:2-14:7", "power", 14)],
    ],
    ["an `override` of the kind", `${GADGET}override gadget {\n  power = 2\n  power = 3\n}\n`, [duplicate("10:2-10:7", "power", 10)]],
    ["a key in brackets", `${GADGET}define gadget.mine {\n  power = 1\n  ["power"] = 2\n}\n`, [duplicate("10:2-10:11", "power", 10)]],
    [
      "a third time",
      `${GADGET}define gadget.mine {\n  power = 1\n  power = 2\n  power = 3\n}\n`,
      [duplicate("10:2-10:7", "power", 10), duplicate("11:2-11:7", "power", 10)],
    ],
  ])("%s", (_name, body, expected) => {
    expect(repeated(compileScript(SCENE + body).program)).toEqual(expected);
  });

  test("the last value written is the one kept", () => {
    const { program } = compileScript(`${SCENE}${GADGET}define gadget.mine {\n  power = 1\n  power = 2\n}\n`);
    expect(structOf(program, "gadget", "mine")).toMatchObject({ power: 2 });
  });

  test("two keys whose bytes are not text are told apart", () => {
    const body = 'define gadget {\n  ["\\xff"] = 1\n  ["\\xfe"] = 2\n}\n';
    expect(repeated(compileScript(SCENE + body).program)).toEqual([]);
  });

  test("an edit above the define moves the report and the line it names", () => {
    const session = programSession(`${SCENE}${GADGET}define gadget.mine {\n  power = 1\n  power = 2\n}\n`);
    session.edit("  Hi.\n", "  Hi.\n  Again.\n");
    expect(repeated(session.program)).toEqual([duplicate("11:2-11:7", "power", 11)]);
  });
});

const NOTE = " --[[ note\n    ]] ";
const NEW_LINE = "\n    ";

describe("a comment that spans lines ends a list entry (I-4042)", () => {
  test.each([
    ["style", "mine", (between: string) => `define style.mine {\n  names {\n    "a"${between}"b"\n  }\n}\n`],
    ["gadget", "lamp", (between: string) => `${GADGET}define gadget.lamp {\n  names {\n    "a"${between}"b"\n  }\n}\n`],
    ["gadget", "lamp", (between: string) => `${GADGET}define gadget.lamp {\n  names {\n    upper${between}lower\n  }\n}\n`],
    ["gadget", "lamp", (between: string) => `${GADGET}define gadget.lamp {\n  names {\n    upper${between}"b"\n  }\n}\n`],
    ["style", "mine", (between: string) => `define style.mine {\n  names {\n    upper${between}lower\n  }\n}\n`],
    ["gadget", "lamp", (between: string) => `${GADGET}define gadget.lamp {\n  names {\n    upper${between}{ x = 1 }\n  }\n}\n`],
    ["theme", "t", (between: string) => `define theme.t {\n  names {\n    upper${between}{ x = 1 }\n  }\n}\n`],
    ["morph", "m", (between: string) => `define morph.m {\n  clips {\n    { between { "a"${between}"b" } }\n  }\n}\n`],
    ["character", "x", (between: string) => `define character.x {\n  aliases {\n    "a"${between}"b"\n  }\n}\n`],
  ])("in %s.%s: %#", (type, name, bodyWith) => {
    const plain = compileScript(SCENE + bodyWith(NEW_LINE)).program;
    const noted = compileScript(SCENE + bodyWith(NOTE)).program;
    expect(messages(noted)).toEqual(messages(plain));
    expect(structOf(noted, type, name)).toEqual(structOf(plain, type, name));
  });

  test.each([
    ["style", "define style.mine {\n  names {\n    \"a\" --[[ note\n    ]] \"b\"\n  }\n}\n", "mine"],
    ["gadget", `${GADGET}define gadget.lamp {\n  declare names {\n    "a" --[[ note\n    ]] "b"\n  }\n}\n`, "lamp"],
    ["character", "define character.x {\n  aliases {\n    \"a\" --[[ note\n    ]] \"b\"\n  }\n}\n", "x"],
  ])("two quoted entries in a %s report nothing", (type, body, name) => {
    const { program } = compileScript(SCENE + body);
    expect(reported(program)).toEqual([]);
    const struct = structOf(program, type, name)!;
    expect(struct["names"] ?? struct["aliases"]).toEqual(["a", "b"]);
  });

  test("a comment on one line still leaves its line's entries unseparated", () => {
    const { program } = compileScript(`${SCENE}define style.mine {\n  names {\n    "a" --[[ note ]] "b"\n  }\n}\n`);
    expect(reported(program)).toContain("6:21-6:24 1 Put `,` or `;` between fields written on the same line.");
  });
});

describe("a line that is only `...` opens its level and reports nothing", () => {
  test.each([
    ["a kind", "define gizmo {\n  ...\n}\n"],
    ["a kind on one line", "define gizmo { ... }\n"],
    ["a kind between fields", "define gizmo {\n  n = 1\n  ...\n  m = 2\n}\n"],
    ["a definition", `${GADGET}define gadget.lamp { ... }\n`],
    ["a style", "define style.s {\n  ...\n}\n"],
    ["an `override`", `${GADGET}define gadget.lamp {\n  power = 1\n}\noverride gadget.lamp { ... }\n`],
  ])("%s", (_name, body) => {
    expect(reported(compileScript(SCENE + body).program)).toEqual([]);
  });

  test("a property its kind does not have is accepted beside it", () => {
    const lamp = (line: string) => reported(compileScript(`${SCENE}${GADGET}define gadget.lamp {\n${line}  shade = 1\n}\n`).program);
    expect(lamp("")).toHaveLength(1);
    expect(lamp("  ...\n")).toEqual([]);
  });
});
