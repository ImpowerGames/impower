import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "file:///t/main.sd";

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const open = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const diagnostics = (compiler: SparkdownCompiler) =>
  quiet(() => compiler.compile({ textDocument: { uri: URI } } as never).program.diagnostics?.[URI] ?? []).map(
    ({ range, message, source }) =>
      `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character} ${
        typeof message === "string" ? message : message.value
      } (${source})`,
  );

const position = (text: string, offset: number) => {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines[lines.length - 1]!.length };
};

const replaced = (before: string, from: number, to: number, text: string) => {
  const compiler = open(before);
  diagnostics(compiler);
  compiler.updateDocument({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [{ range: { start: position(before, from), end: position(before, to) }, text }],
  } as never);
  return diagnostics(compiler);
};

const edited = (before: string, after: string) => {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix++;
  return replaced(before, prefix, before.length - suffix, after.slice(prefix, after.length - suffix));
};

const fresh = (text: string) => diagnostics(open(text));

describe("an edited script reports the same problems as a fresh compile of its text", () => {
  test("a keyword line of a function that an edit above it moves into a scene or out of one (I-5198)", () => {
    const alone = "scene start\n  for i in t do\n    x = i\n  end\nend\nfunction f(t)\n  x = 1\nend}\n";
    const held = alone.replace("  end\nend", "  `d\nend");
    const report = "Nothing can follow `end` on its line. Remove `}`.";
    expect(fresh(held).filter((problem) => problem.includes(report))).toHaveLength(1);
    expect(fresh(alone).filter((problem) => problem.includes(report))).toHaveLength(0);
    expect(edited(alone, held)).toEqual(fresh(held));
    expect(edited(held, alone)).toEqual(fresh(alone));
  });

  const closed = (between: string) =>
    `  store h = setmetatable({}, { __index = function(t, k)\n    local d = if a then 1\n${between}   print("a{b}")\n    x = 1\n    local a = )\n    local c = end(q)\n    local b = 3 +\n  local z = )\n    local c = function(q)\n    return (\n  end`;
  const cut = (between: string) =>
    `  store h = setmetatable({}, { __index = function(t, k)\n    local d = if a then 1\n${between}   print("a{b}")\n    x = 1\n    local a = )\n    local c = function(q)\n    local b = 3 +\n    local c = function(q)\n    return (\n  end`;
  const far = "    y = 2\n    w = 3\n    v = 4\n";

  test.each([
    ["an edit further down cuts the island under a Luau node that reported a problem", closed(""), cut("")],
    ["an edit further down cuts the island under a Luau node outside the edited lines' window", closed(far), cut(far)],
    ["an edit further down uncuts the island under a Luau node", cut(""), closed("")],
    ["an edit further down uncuts the island under a Luau node outside the edited lines' window", cut(far), closed(far)],
    ["typing a word further down changes the island under a Luau node outside the edited lines' window", closed(far).replace("local c = end(q)", "local c = (q)"), closed(far)],
  ])("%s", (_, before, after) => {
    expect(edited(before, after)).toEqual(fresh(after));
  });
  const longCut = `scene start\n${"  Hello world.\n".repeat(15)}store h = {\n  local d = if a then 1\n  y = 2\n`;
  const short = "scene start\n  Hi.\n";
  const shortEdited = "scene start\n  Hi!\n";

  test("an edit after the script was replaced by a shorter one, while a cut island stood past its end", () => {
    const compiler = open(longCut);
    diagnostics(compiler);
    compiler.updateFile({
      file: { uri: URI, type: "script", name: "main", ext: "sd", text: short, version: 2, languageId: "sparkdown" },
    } as never);
    expect(diagnostics(compiler)).toEqual(fresh(short));
    compiler.updateDocument({
      textDocument: { uri: URI, version: 3 },
      contentChanges: [{ range: { start: { line: 1, character: 4 }, end: { line: 1, character: 5 } }, text: "!" }],
    } as never);
    expect(diagnostics(compiler)).toEqual(fresh(shortEdited));
  });

  test("an edit after validation was skipped while the script shrank past a cut island", () => {
    const compiler = open(longCut);
    diagnostics(compiler);
    compiler.configure({ skipValidation: true } as never);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: { line: 0, character: 0 }, end: position(longCut, longCut.length) }, text: short }],
    } as never);
    compiler.configure({ skipValidation: false } as never);
    expect(diagnostics(compiler)).toEqual(fresh(short));
    compiler.updateDocument({
      textDocument: { uri: URI, version: 3 },
      contentChanges: [{ range: { start: { line: 1, character: 4 }, end: { line: 1, character: 5 } }, text: "!" }],
    } as never);
    expect(diagnostics(compiler)).toEqual(fresh(shortEdited));
  });

  test.each([
    ["an unclosed table in a define body", "Hello.\nscene start\n  define character.A {\n    t = {1, 2\n    name = 1\n", "\n"],
    [
      "an unclosed table after a print line",
      ' print("a{b}")\nscene start\n  define character.A {\n    t[1] = {1, 2\n    local c = function(q)',
      "  local z = )\n",
    ],
    [
      "an unclosed function in a define body",
      "  local a = )\n  -- note\n  define character.A {\n    local c = function(q)\n    local a = )",
      "    local a = )\n",
    ],
  ])("a line added above %s moves the line its message names", (_, before, inserted) => {
    expect(replaced(before, 0, 0, inserted)).toEqual(fresh(inserted + before));
  });
});
