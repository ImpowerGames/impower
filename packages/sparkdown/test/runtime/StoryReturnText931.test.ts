import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";
import { parseSource } from "../compiler/grammarSnapshot";
import { compareEnginesFull, treeScopeStackAt } from "../compiler/scopeEquality";
import { isCoded } from "../reportText";

const lines = ["return", "return 5", "return 1, 2", "return to the village", "return!", "return 5; -- still prose"];
const contexts = ["file", "scene", "branch", "conditional", "loop", "choice"] as const;
const runtimeContexts = contexts.filter((context) => context !== "file");
function sourceFor(context: typeof contexts[number], line: string) {
  const at = (pad: string) => `${pad}Before.\n${pad}${line}\n${pad}After.\n`;
  if (context === "file") return `${at("  ")}done\n`;
  if (context === "scene") return `scene start\n${at("  ")}  done\nend\n`;
  if (context === "branch") return `scene start\n  -> b\nbranch b\n${at("  ")}  done\nend\nend\n`;
  if (context === "conditional") return `scene start\n  if true then\n${at("    ")}  end\n  done\nend\n`;
  if (context === "loop") return `scene start\n  for i = 1, 1 do\n${at("    ")}  end\n  done\nend\n`;
  return `scene start\n  choose\n    * [Take]\n${at("      ")}      done\n  end\nend\n`;
}

describe("unmarked return in story scope is ordinary displayed text", () => {
  for (const context of runtimeContexts) test.for(lines)(`${context} displays %s and the next line`, (line, testContext) => {
    const ctx = makeRuntimeStoryFromSource(sourceFor(context, line), testContext);
    expect(ctx.errorMessages).toEqual([]);
    let output = ctx.story.ContinueMaximally();
    if (context === "choice") {
      expect(ctx.story.currentChoices.map((c) => c.text)).toEqual(["Take"]);
      ctx.story.ChooseChoiceIndex(0);
      output += ctx.story.ContinueMaximally();
    }
    expect(output).toBe(`Before.\n${line}\nAfter.\n`);
  });

  for (const context of contexts) test.each(lines)(`${context} parses and highlights %s as prose in both engines`, async (line) => {
    const source = sourceFor(context, line);
    const tree = parseSource(source);
    const returnNodes: string[] = [];
    const cursor = tree.cursor();
    do { if (cursor.name.endsWith("ReturnStatement")) returnNodes.push(source.slice(cursor.from, cursor.to)); } while (cursor.next());
    expect(returnNodes).toEqual([]);
    const scopes = treeScopeStackAt(tree, source.indexOf(line));
    expect(scopes).toContain("string.display.text.chunk.sd");
    expect(scopes.some((s) => s.includes("luau"))).toBe(false);
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });

  test.for(runtimeContexts)("%s still diagnoses explicitly marked return", (context, testContext) => {
    const ctx = makeRuntimeStoryFromSource(sourceFor(context, "& return 5"), testContext);
    expect(ctx.errorMessages.filter((m) => isCoded(m, "return-in-scene", "return-in-branch"))).toHaveLength(1);
  });

  test.each(["", "\n", "// between lines\n"])("an unfinished story & do leaves the next line as prose: %s", (between) => {
    const source = `scene a\n  & do\n${between}  return to the village\nend\n`;
    const tree = parseSource(source);
    expect(treeScopeStackAt(tree, source.indexOf("return to"))).toContain("string.display.text.chunk.sd");
  });
  test.for(["do\n    return 5\n  end", "do\n    -- comment\n\n    return 5\n  end"])("a real function keeps its multiline do block: %s", (body, context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start\n  Value {f()}.\nend\nfunction f()\n  ${body}\nend\n`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Value 5.\n");
  });
  test.each(["& do -- comment", "& do --[[ comment ]]", "& do do"])("a story island ends after %s", (island) => {
    const source = `${island}\nreturn to the village\n`;
    expect(treeScopeStackAt(parseSource(source), source.indexOf("return to"))).toContain("string.display.text.chunk.sd");
  });
  test.for(["", "& "])("a %sfunction expression keeps its multiline code body", (mark, context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start\n  ${mark}local f = function()\n    do\n      return 5\n    end\n  end\n  Value {f()}.\n  done\nend\n`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Value 5.\n");
  });
  test.for(["", "  ", "\t"])("%s indentation leaves a return sentence as prose", (indent, context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start\n${indent}return to the village\n  done\nend\n`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("return to the village\n");
  });
  test.for([
    ["local y = 5 x = y", 5],
    ["local f = function() return 5 end x = f()", 5],
    ["if true then x = 5 end", 5],
    ["if false then x = 1 elseif true then x = 5 else x = 2 end", 5],
    ["if false then x = 1 else x = 5 end", 5],
    ["if true then if true then x = 5 end end", 5],
    ["for i = 1, 2 do x += 1 end", 2],
    ["for _, value in ipairs({2, 3}) do x += value end", 5],
    ["while x < 2 do x += 1 end", 2],
    ["repeat x += 1 until x == 2", 2],
    ["do x = 5 end", 5],
    ["--[[comment]] x = 5", 5],
  ])("a bounded do preserves code effects: %s", async ([body, value], context) => {
    const source = `store x = 0\nscene start\n  & do ${body} end\n  return to the village\n  Value {x}.\n  done\nend\n`;
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(`return to the village\nValue ${value}.\n`);
    expect((await compareEnginesFull(source)).divergences).toEqual([]);
  });
  test.for(["if true then return 5 end", "if false then return 1 elseif true then return 5 else return 2 end"])("a return inside explicit do/if is still code: %s", (body, context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start\n  & do ${body} end\n  return to the village\nend\n`, context);
    expect(ctx.errorMessages.filter((m) => isCoded(m, "return-in-scene", "return-in-branch")).length).toBeGreaterThan(0);
  });
  test.each(["if true then", "if true then if true then", "if false then else", "while true do", "for i = 1, 2 do", "for _, value in ipairs({2, 3}) do", "repeat"])("unfinished nested explicit %s leaves the next line as prose", (body) => {
    const source = `& do ${body}\nreturn to the village\n`;
    expect(treeScopeStackAt(parseSource(source), source.indexOf("return to"))).toContain("string.display.text.chunk.sd");
  });
});
