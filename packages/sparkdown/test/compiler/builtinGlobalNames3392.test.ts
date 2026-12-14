import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const MESSAGE = (name: string) => `\`${name}\` is a builtin global, so it cannot also be the name of a scene or function`;

function collisionsOf(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return Object.values(program.diagnostics ?? {})
    .flat()
    .map((d: any) => ({ message: String(d.message?.value ?? d.message), start: d.range.start, end: d.range.end }))
    .filter((d) => /builtin global/.test(d.message));
}

describe("a function named after a builtin global is reported at its name, and only when it is global (I-3392)", () => {
  test.each([
    ["inside a scene", "scene start\n  local function mixer()\n    return 1\n  end\n  Result: {mixer()}\nend\n"],
    ["at the top level", "local function game()\n  return 1\nend\n\nscene start\n  Hi.\nend\n"],
  ])("a local function %s draws no report", (_, text) => {
    expect(collisionsOf(text)).toEqual([]);
  });

  test.each([
    ["on the line before", "@native\nfunction game()\n  return 1\nend\n\nscene start\n  Hi.\nend\n", "game"],
    ["followed by a comment naming the function", "@native -- config\nfunction config()\n  return 1\nend\n\nscene start\n  Hi.\nend\n", "config"],
  ])("an attributed function's report covers its name when the attribute is %s", (_, text, name) => {
    expect(collisionsOf(text)).toEqual([
      { message: MESSAGE(name), start: { line: 1, character: 9 }, end: { line: 1, character: 9 + name.length } },
    ]);
  });

  test("a global function inside a scene is still reported at its name", () => {
    expect(collisionsOf("scene start\n  function game()\n    return 1\n  end\n  Hi.\nend\n")).toEqual([
      { message: MESSAGE("game"), start: { line: 1, character: 11 }, end: { line: 1, character: 15 } },
    ]);
  });
});
