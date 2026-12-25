import { describe, expect, it } from "vitest";
import { askSparkdown, luauCompletions, sparkdownCompletions, without } from "./luauCompletions";

const LIMIT = 240_000;
const FUNCTION = "function f(a: number, b: number) return a end\n";
const VALUES = ["local x = { y = { z = 1 }, n = 2 }", "local n = 1", 'local s = "text"'];
const NEXT: Record<string, string[]> = {
  "at the end of the block": [],
  "before another statement": ["local after = 2"],
};

const inBlock = (header: string, lines: string[]) => `${FUNCTION}${header}\n${lines.map((line) => `  ${line}`).join("\n")}\nend\n`;
const inFunction = (...lines: string[]) => inBlock("function run()", lines);
const inScene = (...lines: string[]) => inBlock("scene start", lines);

const TYPES = ["any", "boolean", "number", "string"];

describe("the completions of a half-typed form in a function (I-4050)", () => {
  describe.each(Object.entries(NEXT))("%s", (_place, next) => {
    it.each(["x.¦", "x:¦", "x.y.¦", "f(¦", "local b = x.¦"])("%s has Luau's entries", async (form) => {
      const text = inFunction(...VALUES, form, ...next);
      const found = await sparkdownCompletions(text);
      expect(found).toEqual(await luauCompletions(text));
      expect(Object.keys(found.entries)).toEqual(expect.arrayContaining({ "x.¦": ["n", "y"], "x:¦": ["n", "y"], "x.y.¦": ["z"], "f(¦": ["n", "s", "x"], "local b = x.¦": ["n", "y"] }[form]!));
    }, LIMIT);

    it("f(x, ¦ has the entries that Luau gives at the argument once it is typed, with a matching local marked", async () => {
      const found = await sparkdownCompletions(inFunction(...VALUES, "f(x, ¦", ...next));
      expect(found).toEqual(await luauCompletions(inFunction(...VALUES, "f(x, n¦)", ...next)));
      expect([found.entries["n"]!.typeCorrect, found.entries["s"]!.typeCorrect]).toEqual(["correct", "none"]);
    }, LIMIT);

    it("local a: ¦ has the entries that Luau gives right after the colon", async () => {
      const found = await sparkdownCompletions(inFunction(...VALUES, "local a: ¦", ...next));
      expect(without(found, "StoryText")).toEqual(await luauCompletions(inFunction(...VALUES, "local a:¦", ...next)));
      expect(found.context).toBe("type");
      expect(Object.keys(found.entries)).toEqual(expect.arrayContaining(TYPES));
    }, LIMIT);

    it("return ¦ has Luau's entries, without the 'end' of a block that is closed", async () => {
      const text = inFunction(...VALUES, "return ¦", ...next);
      const found = await sparkdownCompletions(text);
      expect(found).toEqual(without(await luauCompletions(text), ...(next.length ? ["end"] : [])));
      expect(found.entries["n"]).toMatchObject({ kind: "binding", type: "number" });
    }, LIMIT);
  });
});

describe("the completions of a half-typed form in a scene (I-4050)", () => {
  describe.each(Object.entries({ ...NEXT, "before a story line": ["Hello."] }))("%s", (_place, next) => {
    it.each([
      ["local b = x.¦", ["n", "y"]],
      ["& x.¦", ["n", "y"]],
      ["& x:¦", ["n", "y"]],
      ["& local a = x.¦", ["n", "y"]],
    ])("%s has the members of the value", async (form, members) => {
      const found = await sparkdownCompletions(inScene(...VALUES, form, ...next));
      expect(found.context).toBe("property");
      expect(Object.keys(found.entries)).toEqual(members);
    }, LIMIT);

    it("local a: ¦ has the types in scope", async () => {
      const found = await sparkdownCompletions(inScene(...VALUES, "local a: ¦", ...next));
      expect(found.context).toBe("type");
      expect(Object.keys(found.entries)).toEqual(expect.arrayContaining(TYPES));
      expect(Object.values(found.entries).every(({ kind }) => kind === "type")).toBe(true);
    }, LIMIT);
  });

  describe.each(Object.entries(NEXT))("%s", (_place, next) => {
    it.each([
      ["f(¦", "f(¦)"],
      ["f(x, ¦", "f(x, n¦)"],
    ])("& %s has a function's entries, with a matching local marked", async (form, typed) => {
      const found = await sparkdownCompletions(inScene(...VALUES, `& ${form}`, ...next));
      expect(found).toEqual(without(await luauCompletions(inFunction(...VALUES, typed, ...next)), "run"));
      expect([found.entries["n"]!.typeCorrect, found.entries["s"]!.typeCorrect]).toEqual(["correct", "none"]);
    }, LIMIT);
  });

  it.each([
    ["& x.¦", "property", ["n", "y"]],
    ["& f(x, ¦", "expression", ["n", "s", "x"]],
    ["local a: ¦", "type", TYPES],
    ["local a = ¦", "expression", ["n", "s", "x"]],
  ])("%s at the end of a scene that is not closed", async (form, context, names) => {
    const found = await sparkdownCompletions(`${FUNCTION}scene start\n${[...VALUES, form].map((line) => `  ${line}`).join("\n")}`);
    expect(found.context).toBe(context);
    expect(Object.keys(found.entries)).toEqual(expect.arrayContaining(names));
  }, LIMIT);
});

describe("the names among the completions (I-4050)", () => {
  it("leaves out the names that the checker reads as any and the names that only the checker uses", async () => {
    const text = (line: string) => `character BOB with\n  name = "Bob"\nend\nstore gold = 5\n${inScene(...VALUES, line)}scene cellar\n  Hello.\nend\n`;
    for (const form of ["& f(¦", "local a: ¦", "local a = ¦"]) {
      const { entries } = await sparkdownCompletions(text(form));
      const names = Object.keys(entries);
      for (const name of ["BOB", "cellar", "start", "character", "__flow"]) expect(names).not.toContain(name);
      expect(names.filter((name) => !/^[\w"]/.test(name))).toEqual([]);
      expect(JSON.stringify(entries)).not.toContain(String.fromCharCode(1));
    }
  }, LIMIT);

  it("keeps the document's own store, whose type the checker knows", async () => {
    const { entries } = await sparkdownCompletions(`store gold = 5\n${inScene(...VALUES, "& f(x, ¦")}`);
    expect(entries["gold"]).toMatchObject({ kind: "binding", type: "number", typeCorrect: "correct" });
  }, LIMIT);

  it("keeps the program's names known to the checks and the queries after a completion", async () => {
    const text = `character BOB with\n  name = "Bob"\nend\n${inScene("& other = BOB", "& f(¦")}`;
    const first = await sparkdownCompletions(text);
    expect(await sparkdownCompletions(text)).toEqual(first);
  }, LIMIT);
});

describe("the places without a completion (I-4050)", () => {
  it.each([
    ["a story line", inScene(...VALUES, "Hello ¦")],
    ["an expression in a story line", inScene(...VALUES, "Hello {x.¦}")],
    ["a blank line between story lines", inScene(...VALUES, "Hello.", "¦", "Hello.")],
    ["a comment", inFunction(...VALUES, "-- x.¦")],
    ["the end of a comment that follows a statement", inFunction(...VALUES, "local a = 1 -- x.¦")],
    ["a block comment", inFunction(...VALUES, "--[[ x.¦ ]]")],
    ["an empty document", "¦"],
  ])("%s has none", async (_place, text) => {
    expect(await askSparkdown(text)).toEqual({ status: "none" });
  }, LIMIT);

  it("a blank line of a function has the statements of its block", async () => {
    const text = inFunction(...VALUES, "", "¦", "", "local after = 1");
    const found = await sparkdownCompletions(text);
    expect(found).toEqual(await luauCompletions(text));
    expect(Object.keys(found.entries)).toEqual(expect.arrayContaining(["n", "s", "x", "local"]));
  }, LIMIT);

  it("the place after a block comment has the statements of its block", async () => {
    const text = inFunction(...VALUES, "--[[ note ]]¦");
    expect(await sparkdownCompletions(text)).toEqual(await luauCompletions(text));
  }, LIMIT);
});
