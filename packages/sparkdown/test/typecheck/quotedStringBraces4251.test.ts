import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { PortedTypeChecks, withTypes } from "./compiledTypes";
import { coded, reportText } from "../reportText";

const LIMIT = 240_000;
const URI = "inmemory:///main.sd";
const CODES = ["undeclared-key-with-match", "undeclared-key", "UnknownSymbol", "unresolved-variable", "TypeMismatch", "UninhabitedTypeFunction"];

const HEAD = `define item {
  price = 1
}
define item.sword {
  price = 5
}
function tag(count: number): string
  return "a"
end
function nothing()
end
`;

const scene = (line: string, mode: string) => `---\ntypecheck: ${mode}\n---\n${HEAD}scene start\n  ${line}\nend\n`;

const compiled = (text: string): { compiler: SparkdownCompiler; program: SparkProgram } => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return { compiler, program: compiler.compile({ textDocument: { uri: URI } }).program };
};

const placed = (text: string, diagnostics: readonly SparkDiagnostic[] = []): string[] =>
  diagnostics
    .filter(({ code }) => CODES.includes(code as string))
    .map((diagnostic) => {
      const { range: { start, end }, code } = diagnostic;
      const written = text.split("\n")[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined);
      return `${start.character} ${written} ${code}: ${reportText(diagnostic)}`;
    });

const found = async (line: string, mode = "nonstrict"): Promise<string[]> => {
  const text = scene(line, mode);
  const { compiler, program } = compiled(text);
  return placed(text, (await withTypes(compiler, program)).program.diagnostics?.[URI]);
};

const prise = (column: number) => `${column} prise undeclared-key-with-match: ${coded("undeclared-key-with-match", { property: "prise", table: "sword", match: "price" })}`;

describe("the braces of a double-quoted string on a code line", { timeout: LIMIT }, () => {
  test.each(["nonstrict", "strict"])("report a property the definition does not have, on that name only, in %s mode", async (mode) => {
    const line = '& print("it is {item.sword.prise}")';
    expect(await found(line, mode)).toEqual([prise(29)]);
    expect(await found(line.replaceAll('"', "`"), mode)).toEqual([prise(29)]);
  });

  test("report it through a local that holds the definition", async () => {
    expect(await found('& local it = item.sword\n  & print("it is {it.prise}")')).toEqual([prise(21)]);
  });

  test("report each of several braces once, and none that is right or escaped", async () => {
    expect(await found('& print("{item.sword.prise} {item.sword.price} \\{item.sword.prise\\} {item.sword.prise}")')).toEqual([prise(23), prise(82)]);
    expect(await found('& print("\\{item.sword.prise\\} item.sword.prise")')).toEqual([]);
  });

  test("report it in a string inside another's braces, after wide characters and in a condition", async () => {
    expect(await found('& print("{tostring("{item.sword.prise}")}")')).toEqual([prise(34)]);
    expect(await found('& print("é 😀 {item.sword.prise}")')).toEqual([prise(28)]);
    expect(await found('if "{item.sword.prise}" == "" then\n    A line.\n  end')).toEqual([prise(18)]);
  });

  test.each(['"', "`"])("report it in a call written with doubled braces, in a string opened by %s", async (quote) => {
    expect(await found(`& print(${quote}it is {{tag(item.sword.prise)}} ok${quote})`)).toEqual([prise(34)]);
  });

  test("report a name nothing declares once", async () => {
    expect(await found('& print("it is {nowhere}")')).toEqual([`18 nowhere unresolved-variable: ${coded("unresolved-variable", { name: "nowhere" })}`]);
    expect(await found('& print("it is {{nowhere}}")')).toEqual(["19 nowhere UnknownSymbol: Unknown global 'nowhere'; consider assigning to it first"]);
    expect(await found("& print(`it is {{nowhere}}`)")).toEqual(["19 nowhere UnknownSymbol: Unknown global 'nowhere'; consider assigning to it first"]);
  });

  test("give no warning on values a string takes", async () => {
    expect(await found('& print("{nil} {true} {nothing()} {{nothing}} {tag(2)} {plural(1)|one=>"is"|other=>"are"} {@`hi`}")', "strict")).toEqual([]);
  });
});

test.each([
  ['& print("{tag("abc")}")', ["16 \"abc\" TypeMismatch: Expected this to be 'number', but got 'string'"]],
  ['& print("{{tag("abc")}}")', ["17 \"abc\" TypeMismatch: Expected this to be 'number', but got 'string'"]],
  ['& local n: number = "{1}"', ["22 \"{1}\" TypeMismatch: Expected this to be 'number', but got 'string'"]],
  ['& local n: string = "{1}"', []],
])("both checkers read %s alike", { timeout: LIMIT }, async (line, expected) => {
  const text = scene(line, "strict");
  const { compiler, program } = compiled(text);
  expect(placed(text, (await withTypes(compiler, program)).program.diagnostics?.[URI])).toEqual(expected);
  expect(placed(text, new PortedTypeChecks().check(compiler, program)[URI])).toEqual(expected);
});
