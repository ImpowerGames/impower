import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { File } from "../../src/compiler/types/File";

const URI = "file://proj/main.sd";

const script = (text: string): File => ({
  uri: URI,
  type: "script",
  name: "main",
  ext: "sd",
  text,
  version: 1,
  languageId: "sparkdown",
});

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [script(text)] });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

const SOURCE = [
  "store visits = 0",
  "const limit = 3",
  "define character.hero {",
  '  name = "Hero"',
  "}",
  "function bump(n)",
  "  return n + 1",
  "end",
  "define color.accent { value = \"#13171f\" }",
  "define --[[palette]] color.muted { value = \"#333c4e\" }",
  "define config.ui {",
  '  screen_match_mode = "expand"',
  "}",
  "define --[[ sizes ]] --[[ more ]] config.ui_too {",
  '  screen_match_mode = "shrink"',
  "}",
  "define style.card {",
  "  background_color = \"black\"",
  "}",
  "define theme.dusk {",
  "  color = \"#112233\"",
  "}",
  "define framing.sofa {",
  "  x = \"60%\"",
  "  zoom = 1.2",
  "}",
  "define stream.thread {",
  "  advance = \"auto\"",
  "}",
  "define morph.blink {",
  "  blend = \"morph\"",
  "  method = \"bend\"",
  "}",
  "define animation.pulse {",
  "  keyframes {",
  '    { scale = "1" }',
  '    { scale = "1.1" }',
  "  }",
  "}",
  "screen menu {",
  "}",
  "layout main {",
  "  box",
  "}",
  "component divider_line {",
  "  box.line",
  "}",
  "scene start",
  "  Hello.",
  "end",
  "",
].join("\n");

const lineOf = (text: string) => SOURCE.split("\n").indexOf(text);

describe("the spans the compiler records for top-level UI declarations", () => {
  const program = compile(SOURCE);
  const spans = program.uiSpans?.[URI] ?? [];
  const holds = (line: number) => spans.some(([first, last]) => first <= line && line <= last);

  it.each([
    ["a define as color", "define color.accent { value = \"#13171f\" }", 0],
    ["a define as color with a comment before its name", "define --[[palette]] color.muted { value = \"#333c4e\" }", 0],
    ["a define as config", "define config.ui {", 2],
    ["a define as config with comments before its name", "define --[[ sizes ]] --[[ more ]] config.ui_too {", 2],
    ["a style", "define style.card {", 2],
    ["a theme", "define theme.dusk {", 2],
    ["a framing", "define framing.sofa {", 3],
    ["a stream", "define stream.thread {", 2],
    ["a morph", "define morph.blink {", 3],
    ["an animation", "define animation.pulse {", 5],
    ["a screen", "screen menu {", 1],
    ["a layout", "layout main {", 2],
    ["a component", "component divider_line {", 2],
  ] as const)("records %s from its header through its last line", (_name, header, length) => {
    const first = lineOf(header);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(spans).toContainEqual([first, first + length]);
  });

  it.each([
    ["a store", "store visits = 0"],
    ["a const", "const limit = 3"],
    ["a define of another type", "define character.hero {"],
    ["a function's header", "function bump(n)"],
    ["a function's body", "  return n + 1"],
    ["a scene's line", "  Hello."],
  ] as const)("does not cover %s", (_name, text) => {
    const line = lineOf(text);
    expect(line).toBeGreaterThanOrEqual(0);
    expect(holds(line)).toBe(false);
  });
});
