import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import type { Value } from "../../src/vm";
import { coded, isCoded, reportText } from "../reportText";
import { compileScript, errorsOf, MAIN_URI, programSession } from "./programHarness";

const SCENE = "scene start\n  hello\nend\n";
const RED = "rgb(220,38,38)";
const raisedText = (raised: string) => coded("error-in-starting-value", { raised });

const reportsOf = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => ({ severity: d.severity, range: d.range, message: reportText(d) }));

const startOf = (compiler: SparkdownCompiler): Value | undefined => {
  const read = compiler.chunkStore!.declarationVm!.global("c");
  return read.ok ? read.value : undefined;
};

const compiled = (source: string, seedBuiltinsIntoStory: boolean) => {
  const { program, compiler } = compileScript(source + SCENE, { seedBuiltinsIntoStory });
  return { program, compiler, reports: reportsOf(program) };
};

const both = (source: string) => [compiled(source, false), compiled(source, true)] as const;

describe("a starting value that reads a built-in definition's field", () => {
  test.each<[name: string, source: string, value: Value]>([
    ["a store of the field alone", "store c = color.red.value\n", RED],
    [
      "a store of the field alone, of a definition overridden below",
      'store c = color.red.value\noverride color.red {\n  value = "rgb(1,2,3)"\n}\n',
      "rgb(1,2,3)",
    ],
    ["a store of a store of the definition", "store held = color.red\nstore c = held.value\n", RED],
    ["a store of a field of the kind itself", "store c = synth.volume\n", 0.5],
    ["a store of a field that an override adds to the kind", "override color {\n  declare store shade = 1\n}\nstore c = color.shade\n", 1],
    ["a store of a field that an override adds to a definition", "override color.red {\n  declare shade = 1\n}\nstore c = color.red.shade\n", 1],
    ["a table in a store", "store c = { a = color.red.value }\n", { a: RED }],
    ["a text in a store", 'store c = "{color.red.value}"\n', RED],
    ["a function the value calls", "function f()\n  return color.red.value\nend\nstore c = f()\n", RED],
    ["the globals table", "function f()\n  return _G.color.red.value\nend\nstore c = f()\n", RED],
    [
      "every definition of a kind",
      "function f()\n  local n = 0\n  for _ in pairs(color) do\n    n += 1\n  end\n  return n > 200\nend\nstore c = f()\n",
      true,
    ],
    [
      "an override of the definition",
      'override color.red {\n  value = "rgb(1,2,3)"\n}\nstore c = { a = color.red.value, b = color.blue.value }\n',
      { a: "rgb(1,2,3)", b: "rgb(37,99,235)" },
    ],
    [
      "a kind whose own defaults are written twice",
      "override color {\n  declare store shade = 1\n}\noverride color {\n  store shade = 2\n}\nstore c = { a = color.red.shade }\n",
      { a: 2 },
    ],
    [
      "a definition added to the kind",
      'define color.mine {\n  value = "rgb(1,2,3)"\n}\nstore c = { a = color.mine.value, b = color.red.value }\n',
      { a: "rgb(1,2,3)", b: RED },
    ],
  ])("is read in %s, and reports what the player's compile reports", (_name, source, value) => {
    const [editor, player] = both(source);
    expect(errorsOf(editor.program)).toEqual([]);
    expect(editor.reports).toEqual(player.reports);
    expect(startOf(editor.compiler)).toEqual(value);
    expect(startOf(player.compiler)).toEqual(value);
  });

  test.each<[name: string, source: string, error: string]>([
    ["a built-in kind alone", "store c = color\n", coded("starting-value-builtin", { name: "color", store: "c" })],
    [
      "a definition the script writes below it",
      "store c = framing.sofa\ndefine framing.sofa {\n  zoom = c\n}\n",
      coded("starting-value-built-later", { name: "framing.sofa", store: "c" }),
    ],
    [
      "a kind, written again to read the store",
      "store c = color.shade\noverride color {\n  declare store shade = c\n}\n",
      coded("starting-value-built-later", { name: "color", store: "c" }),
    ],
  ])("refuses a store of %s, as the player's compile does", (_name, source, error) => {
    const [editor, player] = both(source);
    const errors = ({ program }: typeof editor) =>
      Object.values(program.diagnostics ?? {}).flat().filter(({ severity }) => severity === 1).map(reportText);
    expect(errors(editor)).toEqual([error]);
    expect(errors(player)).toEqual([error]);
  });

  test("a redefinition of a built-in that reads the store does not stop the store from starting with the built-in", () => {
    const [editor, player] = both("store c = framing.left\ndefine framing.left {\n  zoom = c\n}\n");
    const redefined = coded("redefined-builtin", { definition: "framing `left`", form: "override framing.left { … }" });
    for (const { program, compiler } of [editor, player]) {
      expect(Object.values(program.diagnostics ?? {}).flat().filter(({ severity }) => severity === 1).map(reportText)).toEqual([redefined]);
      expect(startOf(compiler)).toMatchObject({ x: "0%", y: "50%" });
    }
  });

  test.each([
    ["in a table nested in a definition", "{ a = color.red.value }", { a: RED }],
    ["as a property's whole value", "color.red.value", RED],
  ])("is read %s", (_name, written, c) => {
    const [editor, player] = both(`define tool {\n  declare c = ${written}\n}\n`);
    expect(editor.reports).toEqual([]);
    expect(player.reports).toEqual([]);
    const values = ({ compiler, program }: typeof editor) =>
      buildDefinesContext(compiler.chunkStore!.runtimeValues(program.chunks!).defines)["tool"]!["$default"];
    expect(values(editor)).toMatchObject({ c });
    expect(values(player)).toMatchObject({ c });
  });

  test.each<[name: string, path: string[], source: string]>([
    ["tool.lamp", ["size"], "define tool { size = 1 }\ndefine tool.lamp { size = VALUE }\n"],
    ["style.box", ["width"], "define style.box { width = VALUE }\n"],
    ["style.box", ["@hovered", "width"], "define style.box {\n  (@hovered) { width = VALUE }\n}\n"],
    ["animation.zip", ["timing", "duration"], "define animation.zip {\n  timing { duration = VALUE }\n}\n"],
    ["theme.dark", ["gap"], "define theme.dark { gap = VALUE }\n"],
    ["framing.sofa", ["zoom"], "define framing.sofa { zoom = VALUE }\n"],
    ["morph.blink", ["timing", "duration"], 'define morph.blink {\n  method = "match"\n  timing { duration = VALUE }\n}\n'],
    ["character.bell", ["volume"], "define character.bell {\n  declare volume = VALUE\n}\n"],
  ])("is read as a field of `%s` at %j, with the player's reports", (name, path, source) => {
    const [kind, own] = name.split(".") as [string, string];
    const [editor, player] = both(source.replace("VALUE", "synth.character.volume"));
    const running = ({ compiler, program }: typeof editor) => {
      const { defines } = compiler.chunkStore!.runtimeValues(program.chunks!);
      return path.reduce<any>((held, key) => held?.[key], buildDefinesContext(defines)[kind]![own]);
    };
    expect(running(editor)).toBe(0.5);
    expect(running(player)).toBe(0.5);
    expect(editor.reports).toEqual(player.reports);
    expect(editor.reports.filter(({ message }) => isCoded(message, "error-in-starting-value"))).toEqual([]);
  });

  test.each([
    ["a const, which is built only from constants", "const c = color.red.value\n"],
    ["a text effect, which takes only literal values", "define texteffect.jolt {\n  timing { duration = synth.character.volume }\n}\n"],
  ])("keeps the refusal of %s", (_name, source) => {
    const [editor, player] = both(source);
    expect(errorsOf(editor.program)).toHaveLength(1);
    expect(editor.reports).toEqual(player.reports);
  });

  test.each<[name: string, source: string, raised: string]>([
    [
      "that fails after the read",
      "define tool {\n  declare c = { a = color.red.value, b = nil + 1 }\n}\n",
      "attempt to perform arithmetic (add) on nil and number",
    ],
    [
      "that reads a field the definition does not have",
      "define tool {\n  declare c = { a = color.red.nothing.x }\n}\n",
      "attempt to index nil with 'x'",
    ],
    [
      "that reads a definition the kind does not have",
      "define tool {\n  declare c = { a = color.redd.value }\n}\n",
      "attempt to index nil with 'value'",
    ],
  ])("keeps the error of a value %s", (_name, source, raised) => {
    const [editor, player] = both(source);
    expect(errorsOf(editor.program)).toEqual([[1, raisedText(raised)]]);
    expect(editor.reports).toEqual(player.reports);
  });
});

describe("the program of the editor's compile", () => {
  test("holds nothing of the built-in definitions that its starting values read", () => {
    const { program } = compileScript(`store c = { a = color.red.value }\n${SCENE}`);
    const { initialization, table } = program.chunks!;
    expect(initialization).toHaveLength(1);
    expect(table.strings).not.toContain(RED);
    expect(table.symbols.filter((name) => name.includes("$"))).toEqual([]);
  });
});

describe("the built-in definitions' values across edits", () => {
  const cold = (text: string) => {
    const { program, compiler } = compileScript(text);
    return { reports: reportsOf(program), value: startOf(compiler) };
  };

  test("a warm compile reads what a cold one reads", () => {
    const session = programSession(`store c = { a = 1 }\n${SCENE}`);
    const step = (before: string, after: string, value: Value) => {
      session.edit(before, after);
      const warm = { reports: reportsOf(session.program), value: startOf(session.compiler) };
      expect(warm).toEqual(cold(session.text));
      expect(warm.value).toEqual(value);
    };
    const override = 'override color.red {\n  value = "rgb(1,2,3)"\n}\n';
    step("a = 1", "a = color.red.value", { a: RED });
    step("store c", `${override}store c`, { a: "rgb(1,2,3)" });
    step("rgb(1,2,3)", "rgb(4,5,6)", { a: "rgb(4,5,6)" });
    step(override.replace("1,2,3", "4,5,6"), "", { a: RED });
    step("a = color.red.value", "a = 1", { a: 1 });
    step("a = 1", "a = color.red.value", { a: RED });
  });

  test("a value that a starting value writes over does not outlast the write", () => {
    const write = '  color.red.value = "changed"\n';
    const session = programSession(`function f()\n${write}  return color.red.value\nend\nstore c = f()\n${SCENE}`);
    expect(startOf(session.compiler)).toBe("changed");
    expect(cold(`store c = { a = color.red.value }\n${SCENE}`).value).toEqual({ a: RED });
    session.edit(write, "");
    expect(startOf(session.compiler)).toBe(RED);
  });

  test("a preview compile reads them and leaves the committed values", () => {
    const session = programSession(`store c = { a = 1 }\n${SCENE}`);
    const preview = session.compiler.previewCompile({
      textDocument: { uri: MAIN_URI, version: 1 },
      root: { uri: MAIN_URI },
      contentChanges: [
        { range: { start: { line: 0, character: 16 }, end: { line: 0, character: 17 } }, text: "color.red.value" },
      ],
    } as never);
    expect(errorsOf(preview.program!)).toEqual([]);
    expect(startOf(session.compiler)).toEqual({ a: 1 });
  });

  test("a preview compile without them leaves the values that the committed program reads", () => {
    const session = programSession(`define tool {\n  declare c = color.red.value\n}\n${SCENE}`);
    const store = session.compiler.chunkStore!;
    const committed = store.current!;
    const tool = () => buildDefinesContext(store.runtimeValues(committed).defines)["tool"]!["$default"];
    session.compiler.configure({ useBuiltinsPrelude: false });
    session.compiler.previewCompile({
      textDocument: { uri: MAIN_URI, version: 1 },
      root: { uri: MAIN_URI },
      contentChanges: [{ range: { start: { line: 1, character: 10 }, end: { line: 1, character: 11 } }, text: "d" }],
    } as never);
    expect(store.current === committed).toBe(true);
    expect(tool()).toMatchObject({ c: RED });
    store.reseed();
    expect(tool()).toMatchObject({ c: RED });
  });

  test("a value that ran for too long without them runs again over them", { timeout: 600_000 }, () => {
    const session = programSession(`function f()\n  while color == nil do end\n  return 1\nend\nstore c = f()\n${SCENE}`);
    const store = session.compiler.chunkStore!;
    const build = store.build.bind(store);
    let reads = true;
    store.build = (source, ...rest) =>
      build("flows" in source && !reads ? { ...source, builtins: undefined } : source, ...rest);
    const valueAfter = (before: string, after: string) => {
      const runs = store.initializerRuns;
      session.edit(before, after);
      expect(store.initializerRuns).toBe(runs + 1);
      return startOf(session.compiler);
    };
    expect(startOf(session.compiler)).toBe(1);
    reads = false;
    expect(valueAfter("hello", "hello there")).toBeNull();
    reads = true;
    expect(valueAfter("hello there", "hello")).toBe(1);
  });

  test("a compile without the built-in definitions reads none of them", () => {
    const session = programSession(`store c = { a = color.red.value }\n${SCENE}`);
    const compile = (useBuiltinsPrelude: boolean) => {
      session.compiler.configure({ useBuiltinsPrelude });
      return errorsOf(session.compiler.compile({ textDocument: { uri: MAIN_URI } }).program).map(([, message]) => message);
    };
    expect(compile(false)).toContain(raisedText("attempt to index nil with 'red'"));
    expect(compile(true)).toEqual([]);
  });
});
