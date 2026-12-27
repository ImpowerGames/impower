import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";

const URI = "inmemory:///main.sd";

const SCENE =
  "Scene is missing its closing `end` keyword. Every `scene` block must be terminated by an explicit `end` at the same indentation as the `scene` keyword.";
const BRANCH =
  "Branch is missing its closing `end` keyword. Every `branch` block must be terminated by an explicit `end` at the same indentation as the `branch` keyword.";
const OUTSIDE =
  "Branches are only allowed inside a `scene` block. Move this branch inside an enclosing `scene ... end`, or change it to a scene.";
const STRAY = "Expected <eof>, got 'end'";
const IF =
  "This `if` block is missing its closing `end` keyword. Without it, the lines below it are read as part of this `if` block, up to the next `scene`, `branch` or the end of the file.";
const REPEAT =
  "This `repeat` loop is missing its closing `until`. Without it, the lines below it are read as part of this loop, up to the next `scene`, `branch` or the end of the file.";

const open = (text: string) => {
  const compiler = testCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler;
};

const errorsOf = (compiler: ReturnType<typeof testCompiler>): string[] =>
  (Object.values(compiler.compile({ textDocument: { uri: URI } }).program.diagnostics ?? {}).flat() as any[])
    .filter((d) => d.severity === 1 && d.code !== "no-start-scene")
    .map(({ code, message, range: { start, end } }) =>
      `${start.line}:${start.character}-${end.line}:${end.character} ${code} ${typeof message === "string" ? message : message.value}`);

const errors = (text: string) => errorsOf(open(text));

describe("a scene or branch without its `end`, and an `end` without a scene or branch, are read from the tree (I-4329)", () => {
  test.each([
    ["a scene closed by the next `scene` header", "scene a\n  A.\nscene b\n  B.\nend\n", [`0:0-0:7 unclosed-scene ${SCENE}`]],
    [
      "a branch closed by the next `branch` header",
      "scene a\n  branch x\n    X.\n  branch y\n    Y.\n  end\n  A.\nend\n",
      [`1:2-1:10 unclosed-branch ${BRANCH}`],
    ],
    ["a scene whose last branch has no `end`", "scene a\n  A.\n  branch x\n    X.\nend\n", [`0:0-0:7 unclosed-scene ${SCENE}`]],
    ["a stray `end` after a closed scene", "scene a\n  A.\nend\nend\n", [`3:0-3:3 unexpected-end ${STRAY}`]],
    ["two stray `end`s in a row", "scene a\n  A.\nend\nend\nend\n", [`3:0-3:3 unexpected-end ${STRAY}`]],
    ["an `end` after a one-line `if ... end`", "scene a\n  & if true then end\n  A.\nend\n", []],
    ["a stray `end` after a one-line `if ... end`", "scene a\n  & if true then end\n  A.\nend\nend\n", [`4:0-4:3 unexpected-end ${STRAY}`]],
    ["an unclosed last scene at the end of the file", "scene a\n  A.\nend\nscene b\n  B.\n", [`3:0-3:7 unclosed-scene ${SCENE}`]],
    ["an unclosed branch in an unclosed scene at the end of the file", "scene a\n  branch x\n    X.\n", [
      `0:0-0:7 unclosed-scene ${SCENE}`,
      `1:2-1:10 unclosed-branch ${BRANCH}`,
    ]],
    ["a branch outside any scene", "branch x\n  X.\nend\n", [`0:0-0:8 branch-outside-scene ${OUTSIDE}`]],
    ["an unclosed branch outside any scene", "branch x\n  X.\n", [
      `0:0-0:8 branch-outside-scene ${OUTSIDE}`,
      `0:0-0:8 unclosed-branch ${BRANCH}`,
    ]],
  ])("%s", (_title, text, expected) => {
    expect(errors(text)).toEqual(expected);
  });

  test("a block left open is reported before the scene and branch headers around it", () => {
    expect(errors("scene a\n  if true then\n    A.\n  branch x\n    X.\n  end\nend\n")).toEqual([`1:2-1:14 unclosed-block ${IF}`]);
    expect(errors("scene a\n  if true then\n    A.\nend\n")).toEqual([`0:0-0:7 unclosed-scene ${SCENE}`]);
    expect(errors("scene a\n  repeat\n    A.\n  branch x\n    X.\n")).toEqual([
      `1:2-1:8 unclosed-block ${REPEAT}`,
      `0:0-0:7 unclosed-scene ${SCENE}`,
      `3:2-3:10 unclosed-branch ${BRANCH}`,
    ]);
  });

  test("the reports follow an edit that takes an `end` away and one that puts it back", () => {
    const whole = "scene a\n  branch x\n    X.\n  end\n  branch y\n    Y.\n  end\n  A.\nend\nscene b\n  B.\nend\n";
    const lines = whole.split("\n");
    for (const line of [3, 6, 8, 11]) {
      const compiler = open(whole);
      expect(errorsOf(compiler)).toEqual([]);
      const written = lines[line]!;
      const cut = lines.with(line, "").join("\n");
      compiler.updateDocument({
        textDocument: { uri: URI, version: 2 },
        contentChanges: [{ range: { start: { line, character: 0 }, end: { line, character: written.length } }, text: "" }],
      });
      const missing = errorsOf(compiler);
      expect(missing, `line ${line}`).toHaveLength(1);
      expect(missing, `line ${line}`).toEqual(errors(cut));
      compiler.updateDocument({
        textDocument: { uri: URI, version: 3 },
        contentChanges: [{ range: { start: { line, character: 0 }, end: { line, character: 0 } }, text: written }],
      });
      expect(errorsOf(compiler), `line ${line}`).toEqual([]);
    }
  });
});
