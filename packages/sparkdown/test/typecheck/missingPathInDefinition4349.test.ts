import { describe, expect, test } from "vitest";
import { closeMatchesOf } from "../../src/compiler/diagnostics/messageFormatting";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { compileTyped } from "./compiledTypes";
import { compilerOf, edit, lines, MAIN, textOf } from "./undeclaredPropertyReports";
import { isUnresolved, refusedPath, unresolvedPath } from "../missingNames";
import { reportText } from "../reportText";

const LIMIT = 240_000;
const ERROR = 1;
const WARNING = 2;

const LAMP = lines("define ware.lamp {", "  price = 2", "}");
const WARES = lines("define ware {", "  price = 1", "  box {", "    width = 1", "  }", "}") + LAMP;
const TOOL = lines("define tool {", "  cost = 1", '  label = "a"', "  other: any = 1", "  list = { 1, 2 }", "  size {", "    depth = 1", "  }", "}");
const AXE = lines("define tool.axe {", "  cost = 1", "}");
const SCENE = lines("scene start", "  Hi.", "end");

type Report = [severity: number | undefined, written: string, message: string];

const reportsIn = (text: string, program: SparkProgram): Report[] =>
  (program.diagnostics?.[MAIN] ?? []).map(({ code, data, severity, range, message }: SparkDiagnostic) => [
    severity,
    text.split("\n")[range.start.line]!.slice(range.start.character, range.end.character),
    reportText({ code, message, data }),
  ]);

const diagnosticsOf = async (text: string) => (await compileTyped(compilerOf({ [MAIN]: text }), MAIN)).program;

const reports = async (body: string) => {
  const text = WARES + TOOL + body + SCENE;
  return reportsIn(text, await diagnosticsOf(text));
};

const inAxe = (line: string) => reports(lines("define tool.axe {", `  ${line}`, "}"));

const missing = (severity: number, path: string, match?: string): Report => [
  severity,
  path,
  (severity === 1 ? refusedPath : unresolvedPath)(path, match),
];

describe("a path that names nothing in a definition (I-4349)", { timeout: LIMIT }, () => {
  test.each([
    ["ware.lamp.prcie", "ware.lamp.price"],
    ["ware.lamp.box.widht", "ware.lamp.box.width"],
    ["ware.lamp.bxo.width", "ware.lamp.box.width"],
    ["ware.lamp.zzzzzz", undefined],
    ["ware.box.widht", "ware.box.width"],
    ["ware.lmap.price", "ware.lamp.price"],
    ["animation.spin.timing.durration", "animation.spin.timing.duration"],
  ])("`%s` has one error as a property's whole value", async (path, match) => {
    for (const property of ["cost", "label", "other"]) {
      expect(await inAxe(`${property} = ${path}`), property).toEqual([missing(ERROR, path, match)]);
    }
  });

  test("has one error under a cast, in an `override`, in a `replace` and in a function's `define`", async () => {
    const expected = [missing(ERROR, "ware.lamp.prcie", "ware.lamp.price")];
    const value = "  cost = ware.lamp.prcie";
    expect(await inAxe("cost = ware.lamp.prcie :: number")).toEqual(expected);
    expect(await reports(AXE + lines("override tool.axe {", value, "}"))).toEqual(expected);
    expect(await reports(AXE + lines("replace tool.axe {", value, "}"))).toEqual(expected);
    expect(await reports(lines("function _make()", "  define tool.axe {", `  ${value}`, "  }", "end"))).toEqual(expected);
  });

  test("keeps its one warning in a list, in a block and where the kind lacks the name", async () => {
    const expected = [missing(WARNING, "ware.lamp.prcie", "ware.lamp.price")];
    expect(await inAxe("list = { ware.lamp.prcie, 2 }")).toEqual(expected);
    expect(await reports(lines("define tool.axe {", "  size {", "    depth = ware.lamp.prcie", "  }", "}"))).toEqual(expected);
    expect(await inAxe("cost = ware.prcie")).toEqual([missing(WARNING, "ware.prcie", "ware.price")]);
    expect(await inAxe("cost = nope.size")).toEqual([missing(WARNING, "nope.size")]);
  });

  test.each([
    ["a kind that takes any property", ["define gem {", "  ...", "  price = 1", "}", "define gem.ruby {", "  price = 2", "}"], "gem.ruby.prcie", "gem.ruby.price"],
    ["a block that takes any property", ["define gem {", "  box {", "    ...", "    width = 1", "  }", "}", "define gem.ruby { }"], "gem.ruby.box.widht", "gem.ruby.box.width"],
    ["a style", ["define style.panel {", "  width = 1", "}"], "style.panel.widht", "style.panel.width"],
    ["a style's name", ["define style.panel {", "  width = 1", "}"], "style.pnael.width", "style.panel.width"],
    ["a picture's file", [], "image.portrait.srcc", "image.portrait.src"],
  ])("names the close path of %s in the error, and a list gets no new message", async (_place, before, path, match) => {
    const written = (value: string) => reports(lines(...before, "define tool.axe {", `  other = ${value}`, "}"));
    expect(await written(path)).toEqual([missing(ERROR, path, match)]);
    expect((await written(`{ ${path}, 2 }`)).filter(([, , message]) => isUnresolved(message))).toEqual([]);
  });

  test("a name that exists is not reported as missing", async () => {
    expect(await inAxe("cost = ware.lamp.price")).toEqual([]);
    expect(await inAxe("cost = ware.lamp")).toEqual([[WARNING, "ware.lamp", "Expected this to be 'number', but got 'ware'"]]);
    const played = lines("define tool.axe {", "  other = ware.lamp.extra", "}", "function _set()", "  ware.lamp.extra = 3", "end");
    expect((await reports(played)).filter(([, , message]) => isUnresolved(message))).toEqual([]);
  });

  test.each([
    ["one error where a definition's own list replaces the kind's table", "box = { 1 }", [missing(ERROR, "ware.dark.box.width")]],
    ["no error where a definition's own table leaves the field to the kind's", "box = { wide = 1 }", []],
  ])("has %s", async (_name, box, expected) => {
    const dark = lines("define ware.dark {", `  ${box}`, "}");
    const found = await reports(dark + lines("define tool.axe {", "  other = ware.dark.box.width", "}"));
    expect(found.filter(([, , message]) => isUnresolved(message))).toEqual(expected);
  });

  test("the message carries its close names", async () => {
    const program = await diagnosticsOf(WARES + TOOL + lines("define tool.axe {", "  cost = ware.lamp.prcie", "}") + SCENE);
    expect(program.diagnostics![MAIN]!.map(({ data }) => closeMatchesOf(data))).toEqual([["ware.lamp.price"]]);
  });

  test("each edit gives the messages of a new compile and a new check", async () => {
    const compiler = compilerOf({ [MAIN]: WARES + TOOL + lines("define tool.axe {", "  cost = ware.lamp.prcie", "}") + SCENE });
    const step = async (find?: string, replacement = "") => {
      if (find) edit(compiler, MAIN, find, replacement);
      const text = textOf(compiler, MAIN);
      const seen = reportsIn(text, (await compileTyped(compiler, MAIN)).program);
      expect(seen).toEqual(reportsIn(text, await diagnosticsOf(text)));
      return seen;
    };
    const error = [missing(ERROR, "ware.lamp.prcie", "ware.lamp.price")];
    expect(await step()).toEqual(error);
    expect(await step("ware.lamp.prcie", "ware.lamp.price")).toEqual([]);
    expect(await step("cost = ware.lamp.price", "cost = ware.lamp.prcie")).toEqual(error);
    expect(await step(LAMP, LAMP.replace("}", "  declare prcie = 3\n}"))).toEqual([]);
    expect(await step("  declare prcie = 3\n")).toEqual(error);
  });
});
