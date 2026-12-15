import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { defineMemberContent } from "../../src/compiler/utils/defineParts";

vi.mock("../../src/compiler/utils/defineParts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/compiler/utils/defineParts")>();
  return { ...actual, defineMemberContent: vi.fn(actual.defineMemberContent) };
});

const MAIN = "file:///proj/main.sd";

const STYLES = Array.from({ length: 10 }, (_, i) =>
  [`define style.card_${i} {`, `  image = "hero_${i}"`, '  background_color = "red"', "  (@hover) {", "    opacity = 0.5", "  }", "}", ""].join("\n"),
).join("\n");

const SCRIPT = [
  STYLES,
  "define style.plain {",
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

const compiled = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: false,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

describe("a compile reads each config define's body once, the lowering included (#3533)", () => {
  test("the first compile reads every config define once, with or without a picture", () => {
    vi.mocked(defineMemberContent).mockClear();
    const program = quiet(() => compiled(SCRIPT).compile({ textDocument: { uri: MAIN } }).program);
    const counts = readsPerDefine();
    expect(configDefineStarts(SCRIPT).map((start) => counts.get(start) ?? 0)).toEqual(configDefineStarts(SCRIPT).map(() => 1));
    expect(Object.keys(styles(program.context))).toEqual(
      expect.arrayContaining(["card_0", "card_9", "plain"]),
    );
  });

  test("a keystroke inside one style body reads that define once and no other", () => {
    const compiler = compiled(SCRIPT);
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

describe("the lowering reports a config define's reading diagnostics where the define stands (#3533)", () => {
  test("reading errors, including one whose message names a line, keep their lines below other defines", () => {
    const text = [
      ...Array.from({ length: 30 }, (_, i) => `define style.p_${i} { opacity = 1 }`),
      "",
      "define style.broken {",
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
    ].join("\n");
    const program = quiet(() => compiled(text).compile({ textDocument: { uri: MAIN } }).program);
    const header = text.split("\n").indexOf("define style.broken {");
    const reported = (program.diagnostics?.[MAIN] ?? [])
      .filter((diagnostic) => diagnostic.range.start.line > header)
      .map((diagnostic) => [diagnostic.range.start.line - header, typeof diagnostic.message === "string" ? diagnostic.message : diagnostic.message.value]);
    expect(reported).toEqual(
      expect.arrayContaining([
        [1, "Malformed number"],
        [2, "Initial value must be a number, string, boolean, or reference"],
        [4, `Expected '}' (to close '{' at line ${header + 4}), got 'b'`],
        [5, `Expected ')' (to close '(' at line ${header + 5}), got 'c'`],
      ]),
    );
  });
});
