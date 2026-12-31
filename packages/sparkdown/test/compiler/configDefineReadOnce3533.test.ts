import { describe, expect, test, vi } from "vitest";
import "../../src/compiler/lower/lower";
import { getCompiledPrelude } from "../../src/compiler/compiledPrelude";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { defineMemberContent } from "../../src/compiler/syntax/defineSyntax";
import { coded, reportText } from "../reportText";

const loweredDefines = vi.hoisted(() => [] as number[]);

vi.mock("../../src/compiler/lower/lowerers/lowerConfigDefine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/compiler/lower/lowerers/lowerConfigDefine")>();
  const lowerConfigDefine: typeof actual.lowerConfigDefine = (nodeRef, ...rest) => {
    loweredDefines.push(nodeRef.node.from);
    return actual.lowerConfigDefine(nodeRef, ...rest);
  };
  return { ...actual, lowerConfigDefine };
});

vi.mock("../../src/compiler/syntax/defineSyntax", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/compiler/syntax/defineSyntax")>();
  return { ...actual, defineMemberContent: vi.fn(actual.defineMemberContent) };
});

const MAIN = "file:///proj/main.sd";

const STYLES = Array.from({ length: 10 }, (_, i) =>
  [`define style.card_${i} {`, `  image = "hero_${i}"`, '  background_color = "red"', "  (@hover) {", "    opacity = 0.5", "  }", "}", ""].join("\n"),
).join("\n");

const SCRIPT = [
  STYLES,
  "define style.box {",
  '  background_color = "blue"',
  "}",
  "",
  "define animation.pulse {",
  "  keyframes {",
  "    (from) { opacity = 0 }",
  "    (to) { opacity = 1 }",
  "  }",
  "}",
  "",
  "define morph.blink {",
  '  blend = "cut"',
  "  keyframes {",
  '    (from) { eyes { state = "open" } }',
  '    (to) { eyes { state = "closed" } }',
  "  }",
  "}",
  "",
  "scene start",
  "  Hello.",
  "end",
  "",
  ...Array.from({ length: 10 }, (_, i) => `layout card_${i} {\n  image\n}\n`),
].join("\n");

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const readsPerDefine = () => {
  const counts = new Map<number, number>();
  for (const [define] of vi.mocked(defineMemberContent).mock.calls) counts.set(define.from, (counts.get(define.from) ?? 0) + 1);
  return counts;
};

const styles = (context: unknown) => (context as Record<string, Record<string, Record<string, unknown>> | undefined>)["style"] ?? {};

const configDefineStarts = (text: string) => [...text.matchAll(/^define (?:style|animation|morph)[.]/gm)].map((match) => match.index!);

const compiled = (text: string, useBuiltinsPrelude = false) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

describe("a compile reads each config define's body once, the lowering included (#3533)", () => {
  test.each([false, true])("the first compile reads every config define once, with or without a picture (builtins %s)", (builtins) => {
    getCompiledPrelude();
    vi.mocked(defineMemberContent).mockClear();
    const program = quiet(() => compiled(SCRIPT, builtins).compile({ textDocument: { uri: MAIN } }).program);
    const counts = readsPerDefine();
    expect(configDefineStarts(SCRIPT).map((start) => counts.get(start) ?? 0)).toEqual(configDefineStarts(SCRIPT).map(() => 1));
    expect(Object.keys(styles(program.context))).toEqual(
      expect.arrayContaining(["card_0", "card_9", "box"]),
    );
  });

  test.each([false, true])("a keystroke inside one style body reads that define once and no other (builtins %s)", (builtins) => {
    const compiler = compiled(SCRIPT, builtins);
    quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
    vi.mocked(defineMemberContent).mockClear();
    const edited = SCRIPT.indexOf("define style.card_4");
    const at = SCRIPT.indexOf('"red"', edited) + 2;
    const line = SCRIPT.slice(0, at).split("\n").length - 1;
    const character = at - SCRIPT.lastIndexOf("\n", at - 1) - 1;
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ range: { start: { line, character }, end: { line, character: character + 1 } }, text: "o" }],
    } as never);
    const program = quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);
    expect([...readsPerDefine()]).toEqual([[edited, 1]]);
    expect(styles(program.context)["card_4"]?.["background_color"]).toBe("rod");
  });
});

const reportedBelow = (compiler: SparkdownCompiler, header: number) =>
  (quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program).diagnostics?.[MAIN] ?? [])
    .filter((diagnostic) => diagnostic.range.start.line > header)
    .map((diagnostic) => [diagnostic.range.start.line - header, reportText(diagnostic)]);

const insertAtTop = (compiler: SparkdownCompiler, version: number, text: string) =>
  compiler.updateDocument({
    textDocument: { uri: MAIN, version },
    contentChanges: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, text }],
  } as never);

describe("the lowering reports a config define's reading diagnostics where the define stands (#3533)", () => {
  test("reading errors, including one whose message names a line, keep their lines below other defines", () => {
    const text = [
      ...Array.from({ length: 30 }, (_, i) => `define style.p_${i} { opacity = 1 }`),
      "",
      "define style.box {",
      "  corner = 8px",
      '  shadow = "x" .. y',
      "  a = { 1, 2",
      "  b = (1 + 2",
      "  c = f(1,",
      "}",
      "",
      "scene start",
      "  Hello.",
      "end",
      "",
      ...Array.from({ length: 30 }, (_, i) => `layout p_${i} {\n  text "Hi"\n}\n`),
    ].join("\n");
    const header = text.split("\n").indexOf("define style.box {");
    expect(reportedBelow(compiled(text), header)).toEqual(
      expect.arrayContaining([
        [1, "Malformed number"],
        [2, coded("unreadable-property-value")],
        [4, `Expected '}' (to close '{' at line ${header + 4}), got 'b'`],
        [5, `Expected ')' (to close '(' at line ${header + 5}), got 'c'`],
      ]),
    );
  });

  test("lines named in messages follow the define when lines are inserted above it, with its compiled block reused and then lowered again where it moved", () => {
    const text = [
      ...Array.from({ length: 30 }, (_, i) => `define style.p_${i} { opacity = 1 }`),
      "",
      "define style.box {",
      "  corner = 8px",
      "  x = cycle | (1",
      "  | 2 end",
      "  a = { 1, 2",
      "  b = 3",
      "}",
      "",
      "scene start",
      "  Hello.",
      "end",
      "",
      ...Array.from({ length: 30 }, (_, i) => `layout p_${i} {\n  text "Hi"\n}\n`),
    ].join("\n");
    const expected = (header: number) =>
      expect.arrayContaining([
        [1, "Malformed number"],
        [3, `Expected ')' (to close '(' at line ${header + 3}), got '|'`],
        [5, `Expected '}' (to close '{' at line ${header + 5}), got 'b'`],
      ]);
    const header = text.split("\n").indexOf("define style.box {");
    const from = text.indexOf("define style.box {");
    const blank = "\n\n\n\n\n";
    const loweredAt = (at: number) => loweredDefines.filter((define) => define === at).length;
    const compiler = compiled(text);
    expect(reportedBelow(compiler, header)).toEqual(expected(header));
    loweredDefines.length = 0;
    insertAtTop(compiler, 2, blank);
    expect(reportedBelow(compiler, header + 5)).toEqual(expected(header + 5));
    expect(loweredAt(from + blank.length)).toBe(0);
    loweredDefines.length = 0;
    const line = header + 5 + 5;
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: 3 },
      contentChanges: [{ range: { start: { line, character: 6 }, end: { line, character: 7 } }, text: "4" }],
    } as never);
    expect(reportedBelow(compiler, header + 5)).toEqual(expected(header + 5));
    expect(loweredAt(from + blank.length)).toBe(1);
  });

  test("a computed key whose expression holds a malformed alternator reports each diagnostic once", () => {
    const text = ["define style.span {", "  [k] = cycle bad | 1 | 2 end", "}", "", "scene start", "  Hello.", "end", ""].join("\n");
    const messages = reportedBelow(compiled(text), 0).map(([, message]) => String(message));
    expect(messages.filter((message) => message.includes("takes no value before its first"))).toHaveLength(1);
    expect(messages.filter((message) => message === coded("computed-config-key"))).toHaveLength(1);
  });
});
