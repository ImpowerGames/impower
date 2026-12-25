import { describe, expect, test, vi } from "vitest";
import type { CompletionItem } from "vscode-languageserver";
import { completionsWithTypes, type TypedCompletionSite } from "../../src/utils/providers/typedCompletions";
import { inFunction, typedDocument } from "./typedCompletionHarness";

const PLACE = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
const SITE: TypedCompletionSite = { range: PLACE, called: false, inTypeFunction: false };
const NAMES: CompletionItem[] = [{ label: "first" }, { label: "second" }];

const listAt = async (marked: string) => (await typedDocument(marked)).at("1");
const listInFunction = async (marked: string) => (await inFunction(marked)).at("1");

describe("completion with the type checker's answer (I-596)", () => {
  test("a local's annotation offers number and nil", async () => {
    const list = await listInFunction("local a: n@1");
    expect(list.untyped).toEqual([]);
    expect(list.labels).toEqual(expect.arrayContaining(["number", "nil"]));
  });

  test("an argument of an annotated function lists the locals that fit before everything else", async () => {
    const list = await listInFunction(`
      local function greet(name: string, times: number) end
      local count = 3
      local person = "Ann"
      greet(@1)
    `);
    expect(list.labels[0]).toBe("person");
    expect(list.item("person")!.detail).toBe("string");
    expect(list.ranks("count")).toEqual({ count: "ordinary" });
  });

  test("a marked statement in a scene ranks its names too", async () => {
    const list = await listAt(
      'function greet(name: string)\nend\n\nstore count = 3\nstore person = "Ann"\n\nscene start\n  & greet(@1)\nend\n',
    );
    expect(list.ranks("person", "count")).toEqual({ person: "matches", count: "ordinary" });
  });

  test("a method after a dot is written with a colon when the name ends in a digit", async () => {
    const list = await listInFunction('local word1 = "hello"\nlocal s = word1.su@1');
    expect(list.accept("sub")).toBe("local s = word1:sub(¦)");
  });

  test.each([
    ["the declared type", 'local cfg: { mode: string } = { mode = "fast" }'],
    ["the value", 'local cfg = { mode = "fast" }'],
  ])("a colon offers no field that cannot be called, known from %s", async (_from, declared) => {
    expect((await listInFunction(`${declared}\nlocal r = cfg.@1`)).labels).toEqual(["mode"]);
    expect((await listInFunction(`${declared}\nlocal r = cfg:@1`)).labels).toEqual([]);
  });

  test("a store's annotation offers types and its value the allowed strings", async () => {
    expect((await listAt("store hp: n@1\n")).labels).toEqual(expect.arrayContaining(["nil", "number"]));
    expect((await listAt('type Mood = "calm" | "happy"\nstore mood: Mood = "h@1"\n')).labels).toEqual(["calm", "happy"]);
  });

  test("a new function for a callback comes before the keyword and after the names that fit", async () => {
    const list = await listInFunction(`
      local function onClick(handler: (x: number, y: number) -> ()) end
      local function click(x: number, y: number) end
      onClick(@1)
    `);
    const generated = "function(x: number, y: number)";
    const shown = ["click", "function", generated];
    expect(list.labels.filter((label) => shown.includes(label))).toEqual(["click", generated, "function"]);
    expect(list.item(generated)!.detail).toBe(generated);
  });

  test("a define's fields stay where the checker lists none", async () => {
    const list = await listAt("define Point2d {\n  x = 3\n  y = 4\n}\n\nfunction main()\n  local q = Point2d.@1\nend\n");
    expect(list.untyped).toEqual(expect.arrayContaining(["x", "y"]));
    expect([...list.labels].sort()).toEqual([...list.untyped].sort());
  });

  test("a library offers only the members sparkdown has", async () => {
    const list = await listInFunction("local a = buffer.@1");
    expect(list.answer).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ name: "readu8" })]) });
    expect([...list.labels].sort()).toEqual([...list.untyped].sort());
  });

  test("a call that is already written gets no second pair of parentheses", async () => {
    const list = await listInFunction("local function add(a: number) end\nlocal b = ad@1(4)");
    expect(list.accept("add")).toBe("local b = add¦(4)");
  });

  test.each([
    ["a story line", "scene start\n  Hello @1\nend\n"],
    ["a define's body", "define Point2d {\n  x = @1\n}\n"],
    ["a layout", "layout main {\n  text @1\n}\n"],
    ["a component", "component card {\n  text @1\n}\n"],
    ["a condition in a component", "component card {\n  if @1 then\n  end\n}\n"],
    ["a screen", "screen title {\n  text @1\n}\n"],
  ])("%s is not asked about", async (_place, marked) => {
    const list = await listAt(marked);
    expect(list.asked).toBe(false);
    expect([...list.labels].sort()).toEqual([...list.untyped].sort());
  });

  test("a place outside the checked code answers at once, without a question", async () => {
    const ask = vi.fn();
    expect(await completionsWithTypes(NAMES, undefined, ask)).toBe(NAMES);
    expect(ask).not.toHaveBeenCalled();
  });

  test.each(["none", "unavailable"] as const)("the names stay as they are when the answer is %s", async (status) => {
    expect(await completionsWithTypes(NAMES, SITE, async () => ({ status }) as never)).toBe(NAMES);
  });

  test("the names are offered and asked for again when the types are not ready", async () => {
    expect(await completionsWithTypes(NAMES, SITE, async () => ({ status: "outdated" }))).toEqual({
      isIncomplete: true,
      items: NAMES,
    });
  });
});
