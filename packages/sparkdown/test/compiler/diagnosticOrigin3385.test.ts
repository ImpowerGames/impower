import { afterEach, describe, expect, it, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DIAGNOSTIC_ORIGINS, FAST_TIER_ORIGIN } from "../../src/compiler/types/diagnosticTypes";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import type { File } from "../../src/compiler/types/programTypes";
import { GROUP_VALIDATORS } from "../../src/compiler/validators/registry";
import { Conditional } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/Conditional/Conditional";
import { wordedText } from "../../src/compiler/diagnostics/wordedDiagnostics";
import { reportText } from "../reportText";

const ROOT = "file:///project/";
const MAIN = `${ROOT}main.sd`;

const script = (uri: string, text: string): File => ({
  uri,
  type: "script",
  name: uri.split("/").pop()!.replace(/\.sd$/, ""),
  ext: "sd",
  text,
  version: 1,
  languageId: "sparkdown",
});

const image = (uri: string): File => {
  const base = uri.split("/").pop()!;
  return { uri, type: "image", name: base.replace(/\.[^.]*$/, ""), ext: base.split(".").pop()!, src: `${uri}?v=1` };
};

function compiled(files: File[]): { compiler: SparkdownCompiler; program: SparkProgram } {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files });
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return { compiler, program: compiler.compile({ textDocument: { uri: MAIN } }).program! };
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
}

const messageOf = (d: SparkDiagnostic) => (reportText(d));

const all = (program: SparkProgram) =>
  Object.entries(program.diagnostics ?? {}).flatMap(([uri, list]) => list.map((d) => ({ uri, d, message: messageOf(d) })));

const at = (range: SparkDiagnostic["range"]) => `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`;

function validationMarks(compiler: SparkdownCompiler, uri: string): string[] {
  const document = compiler.documents.get(uri)!;
  const marks: string[] = [];
  for (const cursor = compiler.documents.annotations(uri).validations.iter(); cursor.value; cursor.next()) {
    const { report } = cursor.value.type;
    const message = report ? reportText({ ...report, data: { values: report.values } }) : wordedText(cursor.value.type);
    if (message) marks.push(`${at(document.range(cursor.from, cursor.to))} ${message}`);
  }
  return marks;
}

const originOf = (program: SparkProgram, pattern: RegExp) => all(program).filter(({ message }) => pattern.test(message)).map(({ d }) => d.origin);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("every diagnostic of a compiled program names what produced it (I-3385)", () => {
  it("names a known origin for every diagnostic, the fast tier's for the validation marks, the script's Luau syntax errors and its own lints, and another for the rest", () => {
    const { compiler, program } = compiled([
      script(
        MAIN,
        [
          "function f(t)",
          "  store x = 1 +",
          "end",
          "",
          "function g()",
          "  local unused = 1",
          "end",
          "",
          "scene start",
          "  Hello [[ there.",
          "  [[show missing_picture]]",
          "  -> nowhere",
          "end",
          "",
        ].join("\n"),
      ),
    ]);
    const diagnostics = all(program);
    expect(diagnostics.length).toBeGreaterThan(3);
    expect(diagnostics.filter(({ d }) => !(DIAGNOSTIC_ORIGINS as readonly unknown[]).includes(d.origin))).toEqual([]);
    const marks = validationMarks(compiler, MAIN);
    expect(marks.length).toBeGreaterThan(0);
    const fast = diagnostics.filter(({ d }) => d.origin === FAST_TIER_ORIGIN).map(({ d }) => `${at(d.range)} ${messageOf(d)}`);
    expect(marks.filter((mark) => !fast.includes(mark))).toEqual([]);
    expect(
      diagnostics
        .filter(({ d }) => d.origin === FAST_TIER_ORIGIN && d.code !== "SyntaxError" && !marks.includes(`${at(d.range)} ${messageOf(d)}`))
        .map(({ d }) => d.code),
    ).toEqual(["store-inside-function", "LocalUnused"]);
    expect(originOf(program, /^unclosed-directive\b/)).toEqual([FAST_TIER_ORIGIN]);
    expect(originOf(program, /^Expected identifier when parsing expression, got 'end'$/)).toEqual([FAST_TIER_ORIGIN]);
    expect(originOf(program, /missing_picture/)).toEqual(["references"]);
    expect(new Set(originOf(program, /never used/))).toEqual(new Set([FAST_TIER_ORIGIN, "lints"]));
    expect(originOf(program, /nowhere/).every((origin) => origin !== undefined && origin !== FAST_TIER_ORIGIN)).toBe(true);
    expect(originOf(program, /nowhere/).length).toBeGreaterThan(0);
  });

  it("knows the origin each check of a whole project names (I-4651)", () => {
    expect(GROUP_VALIDATORS.map(({ name }) => name).filter((name) => !(DIAGNOSTIC_ORIGINS as readonly string[]).includes(name))).toEqual([]);
  });

  it("names the asset collision check for a name no script references, and the references for one a script does", () => {
    const a = `${ROOT}backgrounds/forest.png`;
    const b = `${ROOT}scripts/forest.png`;
    const origins = (line: string) =>
      originOf(compiled([script(MAIN, `scene start\n  ${line}\nend\n`), image(a), image(b)]).program, /^asset-collision/);
    expect(origins("Hello.")).toEqual(["asset-collisions"]);
    expect(origins("[[show backdrop forest]]")).toEqual(["references"]);
  });

  it("names the compile's stop for a statement that throws", () => {
    vi.spyOn(Conditional.prototype, "EmitProgram").mockImplementation(() => {
      throw new TypeError("emit failed");
    });
    const { program } = compiled([script(MAIN, "store k = 1\nscene start\n  Before.\n  match (k)\n  | 1 => One.\n  end\nend\n")]);
    expect(originOf(program, /^stopped-compile/)).toEqual(["compile-throw"]);
  });

  it("names the declarations' warnings for a starting value that warns when it runs", () => {
    const { program } = compiled([
      script(MAIN, 'function trigger()\n  display({text = "A", continues = true})\n  return 0\nend\n\nstore a = trigger()\n\nscene start\nend\n'),
    ]);
    expect(originOf(program, /^warning-in-starting-value/)).toEqual(["declaration-warnings"]);
  });

  it("names the declarations' errors for a starting value that fails when it runs", () => {
    const { program } = compiled([script(MAIN, "store a = 1 - nil\nscene start\nend\n")]);
    expect(originOf(program, /^error-in-starting-value/)).toEqual(["declaration-errors"]);
  });
});
