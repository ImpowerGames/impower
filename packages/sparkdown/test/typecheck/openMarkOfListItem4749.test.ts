import { describe, expect, it } from "vitest";
import { reports, SCENE, STRICT } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";

const kind = (block: string) => lines("define tool {", `  b { ${block} }`, "}");
const EMPTY = lines("define tool.base { }");
const USE = lines("define one {", "  a: tool = tool.base", "}");

const inBothModes = async (text: string): Promise<string[]> => {
  const found = await reports(text);
  expect(await reports(STRICT + text)).toEqual(found);
  return found;
};

const cannotAdd = (owner: string) => `other: Cannot add property \`other\` to ${owner}. To add it on purpose, write \`declare other\`.`;

describe("a definition of a kind whose block holds a named property and an item (I-4749)", () => {
  it.each<[string, string]>([
    ["an item with an open mark", "a = 1, { c = 1, ... }"],
    ["an item without one", "a = 1, { c = 1 }"],
    ["an item with a typed open mark", "a = 1, { c = 1, ...: number }"],
    ["an item with an open mark and no named property", "{ c = 1, ... }"],
    ["a second item with an open mark", "a = 1, { c = 1 }, { c = 1, ... }"],
    ["items with different properties", "a = 1, { c = 1 }, { d = 1 }"],
    ["a number and an item with an open mark", "a = 1, 5, { c = 1, ... }"],
    ["an item with an open mark in a block inside it", "a = 1, { c = 1, deep { e = 1, ... } }"],
    ["an item with an open mark in a block inside the block", "x { a = 1, { c = 1, ... } }"],
    ["an item with an open mark inside an item", "a = 1, { c = 1, { e = 1, ... } }"],
    ["an item with a number and an open mark", "a = 1, [2] { c = 1, ... }"],
    ["numbers with a gap", "[1] { c = 1 }, [3] { d = 1, ... }"],
    ["an item with a written type and an open mark", "a = 1, { c: number = 1, ... }"],
    ["tables with different properties", "a = 1, x = { a = 1, { c = 1 }, { d = 1 } }"],
  ])("is of its kind: %s", async (_, block) => {
    expect(await inBothModes(kind(block) + EMPTY + USE + SCENE)).toEqual([]);
    expect(await inBothModes(kind(block) + EMPTY + lines("define tool.kid as base { }", "define one {", "  a: tool = tool.kid", "}") + SCENE)).toEqual([]);
  });

  it.each<[string, string, string[]]>([
    ["gives the item a property the mark allows", lines("define tool.base {", "  b { a = 1, { c = 1, other = 2 } }", "}"), [cannotAdd("tool `base`")]],
    ["gives a second item one", lines("define tool.base {", "  b { a = 1, [2] { other = 2 } }", "}"), [cannotAdd("tool `base`")]],
    ["is overridden with one", EMPTY + lines("override tool.base {", "  b { a = 2, { c = 2, other = 3 } }", "}"), [cannotAdd("tool `base`")]],
    ["has a kind that is overridden with one", lines("override tool {", "  b { a = 2, { c = 2, other = 3 } }", "}") + EMPTY, [cannotAdd("tool")]],
    ["has a kind that is overridden with a declared one", lines("override tool {", "  b { a = 2, { declare other = 3 } }", "}") + EMPTY, []],
  ])("is of its kind where it %s", async (_, base, shut) => {
    expect(await inBothModes(kind("a = 1, { c = 1, ... }") + base + USE + SCENE)).toEqual([]);
    expect(await inBothModes(kind("a = 1, { c = 1 }") + base + USE + SCENE)).toEqual(shut);
  });

  it.each<[string, string, string]>([
    ["the block where only the item has the mark", "a = 1, { c = 1, ... }", "a = 2, other = 3, { c = 2, extra = 3 }"],
    ["the item where only the block has the mark", "a = 1, ..., { c = 1 }", "a = 2, extra = 3, { c = 2, other = 3 }"],
  ])("takes no new property in %s", async (_, block, own) => {
    expect(await inBothModes(kind(block) + lines("define tool.base {", `  b { ${own} }`, "}") + USE + SCENE)).toEqual([cannotAdd("tool `base`")]);
  });

  it("lets a script use a property that only the item's open mark allows", async () => {
    const script = EMPTY + lines("scene start", "  & local t: tool = tool.base", "  & tool.base.b[1].other = 2", "  & local o = tool.b[1].other", "  {t.b[1].other} {o}", "end");
    expect(await inBothModes(kind("a = 1, { c = 1, ... }") + script)).toEqual([]);
    expect(await inBothModes(kind("a = 1, { c = 1 }") + script)).toEqual([
      "other: Cannot add property `other` to tool `base`",
      "other: Key `other` not found in table `tool`",
    ]);
  });

  it.each<[string, string]>([
    ["a named property", "a = 1, [0] { z = 1 }, { c = 1 }"],
    ["another number", "[0] { z = 1 }, [1] { c = 1 }"],
  ])("knows the properties of each item where one has the number 0 beside %s", async (_, block) => {
    const base = lines("define tool.base {", "  b { [0] { z = 2 }, [1] { c = 2 } }", "}");
    const script = lines("scene start", "  {tool.base.b[0].z} {tool.base.b[1].c}", "end");
    expect(await inBothModes(kind(block) + base + USE + script)).toEqual([]);
    expect(await inBothModes(kind(block) + lines("define tool.base {", "  b { [1] { other = 2 } }", "}") + USE + SCENE)).toEqual([cannotAdd("tool `base`")]);
  });

  it("is still not of another kind", async () => {
    const other = lines("define gem {", "  b { a = 1, { d = 1, ... } }", "}", "define gem.ruby { }");
    const found = await inBothModes(kind("a = 1, { c = 1, ... }") + other + lines("define one {", "  a: tool = gem.ruby", "}") + SCENE);
    expect(found).toEqual([expect.stringMatching(/^gem\.ruby: Expected this to be 'tool', but got 'gem'/)]);
  });
});
