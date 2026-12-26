import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { withTypes } from "./compiledTypes";

const LIMIT = 240_000;
const MAIN = "inmemory:///main.sd";
const CODES = ["unresolved-variable", "UnknownSymbol", "missing-handler"];

const lines = (...text: string[]) => text.join("\n") + "\n";
const scene = (...body: string[]) => lines("scene start", ...body.map((line) => `  ${line}`), "end");

const compilerOf = (text: string, others: Readonly<Record<string, string>> = {}): SparkdownCompiler => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: Object.entries({ main: text, ...others }).map(([name, own]) => ({
      uri: `inmemory:///${name}.sd`,
      type: "script",
      name,
      ext: "sd",
      text: own,
      version: 1,
      languageId: "sparkdown",
    })),
  } as never);
  return compiler;
};

const programOf = (compiler: SparkdownCompiler): SparkProgram => compiler.compile({ textDocument: { uri: MAIN } }).program;

const textOf = (compiler: SparkdownCompiler): string => {
  const document = compiler.documents.get(MAIN)!;
  return document.read(0, document.length);
};

const reported = (text: string, { diagnostics }: SparkProgram): string[] =>
  (diagnostics?.[MAIN] ?? [])
    .filter(({ code }) => CODES.includes(code as string))
    .sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character)
    .map(({ range: { start, end }, code, message, severity }: SparkDiagnostic) => {
      expect(end.line).toBe(start.line);
      expect(severity).toBe(DiagnosticSeverity.Warning);
      const written = text.split("\n")[start.line]!.slice(start.character, end.character);
      return `${start.line}:${start.character} ${written} ${code}: ${typeof message === "string" ? message : message.value}`;
    });

const found = async (text: string, others?: Record<string, string>): Promise<string[]> => {
  const compiler = compilerOf(text, others);
  return reported(text, (await withTypes(compiler, programOf(compiler))).program);
};

const missing = (at: string, name = "nowhere") => `${at} ${name} unresolved-variable: Cannot find variable named \`${name}\``;
const unknown = (at: string) => `${at} nowhere UnknownSymbol: Unknown global 'nowhere'; consider assigning to it first`;

describe("a call of a name nothing declares, in story text", { timeout: LIMIT }, () => {
  test.each<[string, string[]]>([
    ["It is {nowhere}.", [missing("1:9")]],
    ["It is {nowhere()}.", [missing("1:9")]],
    ["It is {{nowhere}}.", [missing("1:10")]],
    ["It is {{nowhere(1)}}.", [missing("1:10")]],
    ["It is {nowhere(gone())}.", [missing("1:9"), missing("1:17", "gone")]],
    ["It is {tostring(1 + nowhere())}.", [missing("1:22")]],
    ["It is {nowhere().x} {nowhere():upper()}.", [missing("1:9"), missing("1:23")]],
    ['It is {"{nowhere()}"}.', [missing("1:11")]],
    ["It is {if nowhere() then nowhere() else gone()}.", [missing("1:12"), missing("1:27"), missing("1:42", "gone")]],
    ["It is {queue|{nowhere()}|1}.", [missing("1:16")]],
    ['It is {plural(nowhere())|one=>"a"|other=>{gone()}}.', [missing("1:16"), missing("1:44", "gone")]],
    ["@HERO: It is {{nowhere}}.", [missing("1:17")]],
    ["It is (write title {nowhere()}).", [missing("1:22")]],
    ["It is #{{nowhere}}", [missing("1:11")]],
    ["é😀 {nowhere()}", [missing("1:7")]],
  ])("%s is reported at the name alone, as a read is", async (line, expected) => {
    const text = scene(line);
    expect(await found(text)).toEqual(expected);
    expect(reported(text, programOf(compilerOf(text)))).toEqual(expected);
  });

  test("is reported in a choice's condition, its text and its hidden text", async () => {
    const text = scene("choose", "  * if nowhere() then Buy {nowhere()}", "    A.", "  * [Hidden {{nowhere}}] shown", "    B.", "end");
    expect(await found(text)).toEqual([missing("2:9"), missing("2:29"), missing("4:16")]);
  });

  test("is reported in a divert's arguments and in an alternator's arms", async () => {
    const text = scene("queue", "| It is {nowhere()}.", "| It is.", "end", "-> other(nowhere())") + lines("scene other(x)", "  {x}", "end");
    expect(await found(text)).toEqual([missing("2:11"), missing("5:11")]);
  });

  test("is reported in the braces, conditions and handlers of a layout and a component", async () => {
    const text = lines(
      "layout shop {",
      '  text "{nowhere()} {{nowhere}} {nowhere}"',
      "  if nowhere() then",
      '    text "a"',
      "  end",
      '  button "x" @click={ nowhere() }',
      "}",
      "component card(g) {",
      '  text "{g()} {{g}} {nowhere()}"',
      "}",
      "scene start",
      "  A.",
      "end",
    );
    expect(await found(text)).toEqual([missing("1:9"), missing("1:22"), missing("1:33"), missing("2:5"), missing("5:22"), missing("8:21")]);
  });
});

test("a handler's own name keeps its own report, and only that one", { timeout: LIMIT }, async () => {
  const text = lines("layout shop {", '  button "x" @click=nowhere(gone())', "}", "scene start", "  A.", "end");
  expect(await found(text)).toEqual([
    "1:20 nowhere missing-handler: Cannot find function `nowhere` for this handler — define `function nowhere() … end`, or use an inline handler `{ … }`",
    missing("1:28", "gone"),
  ]);
});

describe("a call of a name nothing declares, on a code line", { timeout: LIMIT }, () => {
  test("keeps the type checker's report, and only that one, beside story text on the next lines", async () => {
    const text = scene("& nowhere()", "& print(`{nowhere()}`)", '& print("{{nowhere}}")', "if nowhere() then", "  It is {nowhere()}.", "end");
    expect(await found(text)).toEqual([unknown("1:4"), unknown("2:12"), unknown("3:13"), unknown("4:5"), missing("5:11")]);
    expect(reported(text, programOf(compilerOf(text)))).toEqual([missing("5:11")]);
  });

  test("is reported once in an alternator, whose arms the type checker does not read", async () => {
    expect(await found(scene("& local x = queue|{nowhere()}|2", "It is {x}."))).toEqual([missing("1:21")]);
    const value = scene("& local x = (", "  queue", "  | local y = nowhere()", "    y", "  | if nowhere() then nowhere() end", "    repeat nowhere() until nowhere() 2", "  end", ")", "{x}");
    expect(await found(value)).toEqual([missing("3:16"), missing("5:9"), missing("5:24"), missing("6:13"), missing("6:29")]);
    const head = scene("& local x = plural(nowhere())|one=>nowhere()|other=>2", "{x}");
    expect(await found(head)).toEqual([missing("1:21"), missing("1:37")]);
    const inFunction = lines("function f()", "  queue", "  | nowhere()", "  | local y = nowhere()", "  end", "end") + scene("& f()");
    expect(await found(inFunction)).toEqual([missing("2:4"), missing("3:14")]);
  });

  test("is reported once on a code line in a story alternator's arm, where a name that may be found is not", async () => {
    const text = scene("queue", "| & nowhere()", "| if nowhere() then", "    & local y = nowhere()", "  end", "| & local g = print", "  & g()", "  {g()}", "| & h = print", "  & h()", "end", "& nowhere()");
    expect(await found(text)).toEqual([missing("2:6"), missing("3:7"), missing("4:18"), unknown("12:4")]);
  });
});

describe("a call that may find its function", { timeout: LIMIT }, () => {
  const CALLS = "It is {f()} {{f}} {{f()}}.";
  test.each<[string, string, Record<string, string>?]>([
    ["a local", scene("& local f = function() return 1 end", CALLS)],
    ["a parameter", scene("-> other(print)") + lines("scene other(f)", `  ${CALLS}`, "end")],
    ["a parameter of the scene around a branch", scene("-> other(print)") + lines("scene other(f)", "  branch b", `    ${CALLS}`, "  end", "end")],
    ["a loop's variable", scene("for i, f in ipairs({}) do", `  ${CALLS}`, "end")],
    ["a store", lines("store f = nil") + scene(CALLS)],
    ["a store of a table with __call", lines("store f = setmetatable({}, { __call = function() return 1 end })") + scene(CALLS)],
    ["a function declared later in the file", scene(CALLS) + lines("function f()", "  return 1", "end")],
    ["a function in another file", scene(CALLS), { other: lines("function f()", "  return 1", "end") }],
    ["an external", lines("external f()") + scene(CALLS)],
    ["a name assigned later", scene(CALLS, "& f = print")],
    ["a name assigned only inside another function", scene(CALLS, "& g()") + lines("function g()", "  f = function() return 1 end", "end")],
    ["a name assigned through the globals table", scene("& _G.f = print", CALLS)],
    ["a name that may be assigned through the globals table", scene('& local key = "f"', "& _G[key] = print", CALLS)],
  ])("%s is not reported", async (_, text, others) => {
    expect(await found(text, others)).toEqual([]);
  });

  test("a standard-library name and a definition's method are not reported", async () => {
    const text =
      lines("define item {", "  price = 1", "}", "define item.sword {", "  function use()", "    return 1", "  end", "}") +
      scene("It is {tostring(1)} {math.abs(1)} {{print}} {pcall(print)} {select(1, 2)} {typeof(1)} {item.sword.use()} {item.sword:use()}.");
    expect(await found(text)).toEqual([]);
  });
});

describe("an edit", { timeout: LIMIT }, () => {
  const edit = (compiler: SparkdownCompiler, find: string, replacement: string): void => {
    const document = compiler.documents.get(MAIN)!;
    const at = textOf(compiler).indexOf(find);
    expect(at).toBeGreaterThanOrEqual(0);
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: document.version + 1 },
      contentChanges: [{ range: document.range(at, at + find.length), text: replacement }],
    });
  };

  test("moves the report with its line, drops it once the name is declared and brings it back", () => {
    const compiler = compilerOf(scene("One.", "It is {nowhere()} {{nowhere}}.") + lines("function other()", "  return 1", "end"));
    const now = () => {
      const text = textOf(compiler);
      const warm = reported(text, programOf(compiler));
      expect(warm).toEqual(reported(text, programOf(compilerOf(text))));
      return warm;
    };
    expect(now()).toEqual([missing("2:9"), missing("2:22")]);
    edit(compiler, "One.", "One.\n  Two.\n  Three.");
    expect(now()).toEqual([missing("4:9"), missing("4:22")]);
    edit(compiler, "function other", "function nowhere");
    expect(now()).toEqual([]);
    edit(compiler, "function nowhere", "function other");
    expect(now()).toEqual([missing("4:9"), missing("4:22")]);
    edit(compiler, "return 1", 'return rawset(_G, "nowhere", print)');
    expect(now()).toEqual([]);
    edit(compiler, 'return rawset(_G, "nowhere", print)', "nowhere = print");
    expect(now()).toEqual([]);
    edit(compiler, "nowhere = print", "return 1");
    expect(now()).toEqual([missing("4:9"), missing("4:22")]);
  });
});

test("an edit above them moves the reports of an arm, a choice, a divert and a layout as a fresh compile places them", { timeout: LIMIT }, () => {
  const compiler = compilerOf(
    scene("One.", "queue", "| & nowhere()", "| A {nowhere()}", "end", "choose", "  * if nowhere() then Buy {{nowhere}}", "    A.", "end", "-> other(nowhere())") +
      lines("scene other(x)", "  {x}", "end", "layout shop {", '  text "{nowhere()}"', '  button "x" @click={ nowhere() }', "}"),
  );
  const before = reported(textOf(compiler), programOf(compiler));
  expect(before).toEqual([missing("3:6"), missing("4:7"), missing("7:9"), missing("7:30"), missing("10:11"), missing("16:9"), missing("17:22")]);
  const document = compiler.documents.get(MAIN)!;
  const at = textOf(compiler).indexOf("One.");
  compiler.updateDocument({
    textDocument: { uri: MAIN, version: document.version + 1 },
    contentChanges: [{ range: document.range(at, at), text: "Zero.\n  " }],
  });
  const text = textOf(compiler);
  const after = reported(text, programOf(compiler));
  expect(after).toEqual(reported(text, programOf(compilerOf(text))));
  expect(after).toHaveLength(before.length);
});

describe("when the story plays", () => {
  test("a name assigned before the line is called, and one nothing assigns stops the story", (context) => {
    const assigned = makeRuntimeStoryFromSource(
      lines("function set()", "  f = function() return 7 end", "end") + scene("& set()", "It is {f()} {{f}}."),
      context,
    );
    expect(assigned.story.ContinueMaximally()).toContain("It is 7 7.");
    const { story } = makeRuntimeStoryFromSource(scene("It is {nowhere()}."), context);
    expect(() => story.ContinueMaximally()).toThrow(/variable that could not be found \(nowhere\)/);
  });
});
