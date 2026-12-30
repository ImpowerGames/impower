import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { parseSource } from "../compiler/grammarSnapshot";
import { compareEnginesFull, treeScopeStackAt } from "../compiler/scopeEquality";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";
import { topLevelNodes } from "../../src/compiler/syntax/cstTraversal";
import { coded, isCoded, reportText } from "../reportText";

function diagnostics(text: string) {
  const uri = "inmemory:///bounded.sd";
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  return Object.values(compiler.compile({ textDocument: { uri } }).program.diagnostics ?? {}).flat();
}
const messageOf = reportText;
const MISSING = /^unclosed-|is missing its closing `/;
const missing = (label: string) => {
  const [, keyword, form] = label.split("`") as [string, string, string];
  if (keyword === "repeat") return coded("unclosed-repeat-loop-on-line");
  return coded(form === " loop" ? "unclosed-loop-on-line" : "unclosed-block-on-line", { keyword });
};

describe("bounded explicit blocks report missing closers without taking later story lines", () => {
  test.each([
    ["do n = 1", ["`do` block"]],
    ["do if true then", ["`do` block", "`if` block"]],
    ["do if false then else", ["`do` block", "`if` block"]],
    ["do while false do", ["`do` block", "`while` loop"]],
    ["do for i = 1, 2 do", ["`do` block", "`for` loop"]],
    ["do for _, n in ipairs({1}) do", ["`do` block", "`for` loop"]],
    ["do repeat", ["`do` block", "`repeat` loop"]],
    ["do for i = 1, 2 do while false do end", ["`do` block", "`for` loop"]],
  ] as const)("%s", async (body, labels) => {
    const source = `scene start\n  & ${body}\n  return to the village\nend\n`;
    const errors = diagnostics(source).filter((d) => d.severity === 1);
    expect(errors.map(messageOf).sort()).toEqual(labels.map((label) => missing(label)).sort());
    for (const error of errors) {
      const label = labels.find((label) => messageOf(error) === missing(label))!;
      const keyword = label.split("`")[1]!;
      expect(error.range).toEqual({ start: { line: 1, character: 4 + body.indexOf(keyword) }, end: { line: 1, character: 4 + body.length } });
    }
    expect(treeScopeStackAt(parseSource(source), source.indexOf("return to"))).toContain("string.display.text.chunk.sd");
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });

  test.each(["end", "until true", "\nend"])("a later story %s cannot repair the missing island closer", (tail) => {
    const errors = diagnostics(`& do local n = 1\nreturn to the village\n${tail}\n`).filter((d) => MISSING.test(messageOf(d)));
    expect(errors.map(messageOf)).toEqual([missing("`do` block")]);
  });

  test.each(["", "return to the village\n"])("a later until cannot repair a bounded repeat: %s", (between) => {
    expect(diagnostics(`& do repeat\n${between}until true\n`).map(messageOf)).toContain(missing("`repeat` loop"));
  });
});

describe("nested markers remain inside their bounded conditional", () => {
  test.for([
    ["if false then & x = 1 end", 0],
    ["if true then & x = 1 end", 1],
    ["if false then & x = 1 else & x = 2 end", 2],
    ["do & x = 3 end", 3],
    ["if false then & x = 1 elseif true then & x = 4 else & x = 2 end", 4],
    ["repeat & x += 1 until x == 2", 2],
    ["for i = 1, 2 do & x += i end", 3],
    ["while x < 2 do & x += 1 end", 2],
  ] as const)("%s", async ([body, value], context) => {
    const source = `store x = 0\nscene start\n  & do ${body} end\n  return to the village\n  Value {x}.\n  done\nend\n`;
    const tree = parseSource(source);
    expect(tree.toString()).not.toContain("ERROR_INCOMPLETE");
    const nestedMarker = source.indexOf("& x");
    let node = tree.resolveInner(nestedMarker + 2, 1);
    const parents: string[] = [];
    while (node.parent) { parents.push(node.name); node = node.parent; }
    expect(parents).toContain("LuauSparkdownExplicitDoBlock");
    if (body.startsWith("if")) expect(parents).toContain("LuauSparkdownExplicitIfBlock");
    if (body.startsWith("while") || body.startsWith("for")) expect(parents).toContain("LuauSparkdownExplicitLoop");
    if (body.startsWith("repeat")) expect(parents).toContain("LuauSparkdownExplicitRepeatLoop");
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(`return to the village\nValue ${value}.\n`);
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
});

describe("unfinished bounded headers yield scene and branch ownership", () => {
  test.each(["& return (", "& return f(", "& do x = (", "& do if f(", "& do while f(", "& do repeat x = 1 until ("])("an unfinished bracket after %s carries the next line to the next header", async (prefix) => {
    const source = `${prefix}\nreturn to the village\nscene Next\nAfter.\nend\n`;
    const tree = parseSource(source);
    expect(treeScopeStackAt(tree, source.indexOf("return to"))).not.toContain("string.display.text.chunk.sd");
    expect(topLevelNodes(tree).filter(({ name }) => name === "Scene").map((scene) => scene.from)).toEqual([source.indexOf("scene Next")]);
    expect(treeScopeStackAt(tree, source.indexOf("After"))).toContain("string.display.text.chunk.sd");
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
  test.each(["scene", "branch", "scene\n    + 1"])("a function parenthetical preserves the identifier %s", async (expression) => {
    const source = `function f(scene, branch)\n  return (\n    ${expression}\n  )\nend\nscene start\n  Value {f(4, 5)}.\nend\n`;
    expect(diagnostics(source).map(messageOf).filter((m) => MISSING.test(m) || isCoded(m, "branch-outside-scene"))).toEqual([]);
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
  test.for([
    ["scene or true", "true"],
    ["branch or true", "true"],
    ["if\n    scene then 1 else 2", "2"],
    ["if\n    branch then 1 else 2", "2"],
  ] as const)("a function parenthetical preserves the name before a reserved word in %s", async ([expression, value], context) => {
    const source = `function f()\n  return (${expression.startsWith("if") ? "" : "\n    "}${expression}\n  )\nend\nscene start\n  Value {f()}.\nend\n`;
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(`Value ${value}.\n`);
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
  test.for([
    ["sceneValue\n    + branchValue", "9"],
    ["(sceneValue + branchValue)", "9"],
    ['"scene Next"', "scene Next"],
    ["-- scene Next\n    sceneValue", "4"],
    ["[[scene Next\nbranch Next]]", "scene Next\nbranch Next"],
  ] as const)("a function parenthetical preserves protected content %s", async ([expression, value], context) => {
    const source = `function f(sceneValue, branchValue)\n  return (\n    ${expression}\n  )\nend\nscene start\n  Value {f(4, 5)}.\nend\n`;
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(`Value ${value}.\n`);
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
  test("a real function's return preserves its multiline parenthetical", async (context) => {
    const source = `function f()\n  return (\n    5\n  )\nend\nscene start\n  Value {f()}.\nend\n`;
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Value 5.\n");
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
  for (const header of ["if (", "while (", "if ((", "while (("]) test.each(["scene Next", "branch Next"])(`${header} before %s`, async (beat) => {
    const source = `& do ${header}\n${beat}\nAfter.\nend\n`;
    const tree = parseSource(source);
    const cursor = tree.cursor();
    const beats: string[] = [];
    do { if ((cursor.name === "Scene" || cursor.name === "Branch") && cursor.from === source.indexOf(beat)) beats.push(cursor.name); } while (cursor.next());
    expect(beats).toEqual([beat.startsWith("scene") ? "Scene" : "Branch"]);
    expect(treeScopeStackAt(tree, source.indexOf("After"))).toContain("string.display.text.chunk.sd");
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
  test.each(["if (", "while ("])("unfinished %s carries the next ordinary line into its bracket (#1907)", async (header) => {
    const source = `& do ${header}\nreturn to the village\n`;
    expect(treeScopeStackAt(parseSource(source), source.indexOf("return to"))).not.toContain("string.display.text.chunk.sd");
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
});

describe("specific do routing precedes the bounded loop condition", () => {
  test.each(["while do", "for do"])("%s keeps do as the loop body", async (header) => {
    const source = `& do ${header} end end\nAfter.\n`;
    const tree = parseSource(source);
    const cursor = tree.cursor();
    const doBlocks: number[] = [];
    do { if (cursor.name === "LuauSparkdownExplicitDoBlock") doBlocks.push(cursor.from); } while (cursor.next());
    expect(doBlocks).toHaveLength(2);
    expect(treeScopeStackAt(tree, source.indexOf("After"))).toContain("string.display.text.chunk.sd");
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
});
