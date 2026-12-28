import { describe, expect, it } from "vitest";
import { analyzedState, newCompiler, URI } from "../analysis-backend/analysisSession";
import { askSparkdown, type Completions, luauCompletions, readAfterCompletions, readFresh, sparkdownCompletions, without } from "./luauCompletions";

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
const DEFINE = 'define BOB as character { name = "Bob" }\n';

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

  it("& f(x, ¦ before a story line, which is read as the next argument, marks no local", async () => {
    const found = await sparkdownCompletions(inScene(...VALUES, "& f(x, ¦", "Hello."));
    expect(found.context).toBe("expression");
    expect(["n", "s", "x"].map((name) => found.entries[name]!.typeCorrect)).toEqual(["none", "none", "none"]);
  }, LIMIT);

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

describe("the place after a closed block at the end of a document (I-4050)", () => {
  const CLOSED: Record<string, string> = {
    "do": "do local secret = 1 end",
    "do;": "do local secret = 1 end;",
    "do in do": "do local open = 1 do local secret = 2 end end",
    "if": "if outer then local secret = 1 end",
    "if else": "if outer then local other = 1 else local secret = 2 end",
    "if elseif": "if outer then local other = 1 elseif outer then local secret = 2 end",
    "while": "while outer do local secret = 1 end",
    "for": "for secret = 1, 2 do local other = secret end",
    "for in": "for secret in pairs({}) do local other = secret end",
    "repeat": "repeat local secret = 1 until outer",
    "function": "local function named(secret: number) local other = secret end",
    "empty do": "do end",
  };
  const PLACES = ["¦", " ¦", "\n¦", "\n  ¦", "\n-- note\n¦"];
  const bindings = ({ entries }: Completions) => Object.values(entries).filter(({ kind }) => kind === "binding").map(({ name }) => name);

  it.each(Object.entries(CLOSED))("%s in a Luau file has Luau's entries", async (_name, block) => {
    for (const place of PLACES) {
      const text = `local outer = 1\n${block}${place}`;
      expect([place, await sparkdownCompletions(text, "inmemory:///main.luau")]).toEqual([place, await luauCompletions(text)]);
    }
  }, LIMIT);

  it.each(Object.entries(CLOSED))("%s in a function or a scene that is not closed has the names Luau gives before its end", async (_name, block) => {
    for (const place of PLACES) {
      const text = (header: string, mark = "") => `${header}\n  local outer = 1\n  ${mark}${block}${place}`;
      const luau = bindings(await luauCompletions(`${text("function run()")}\nend\n`));
      if (place !== "¦") expect(luau).toContain("outer");
      expect(["function", place, bindings(await sparkdownCompletions(text("function run()")))]).toEqual(["function", place, luau]);
      if (!block.endsWith(";") && !place.endsWith("\n¦") && !place.endsWith("\n  ¦"))
        expect(["scene", place, bindings(await sparkdownCompletions(text("scene start", "& ")))]).toEqual(["scene", place, luau.filter((name) => name !== "run")]);
    }
  }, LIMIT);
});

describe("a block that is still open at the end of the document (I-4050)", () => {
  it.each([
    ["do", ["do"], ["end"]],
    ["if", ["if outer then"], ["end"]],
    ["else", ["if outer then", "else"], ["end"]],
    ["while", ["while outer do"], ["end"]],
    ["for", ["for i = 1, 2 do"], ["end"]],
    ["for in", ["for i in pairs({}) do"], ["end"]],
    ["repeat", ["repeat"], ["until outer"]],
    ["do in do", ["do", "do"], ["end", "end"]],
    ["do in while", ["while outer do", "do"], ["end", "end"]],
    ["repeat in if", ["if outer then", "repeat"], ["until outer", "end"]],
    ["do after a closed do", ["do local secret = 1 end", "do"], ["end"]],
    ["do after a closed while", ["while outer do local secret = 1 end", "do"], ["end"]],
  ])("%s has the entries that Luau gives before its end, but for the words that need the end", async (_name, opening, closing) => {
    const WORDS = ["end", "until", "break", "continue"];
    const text = (header: string, form: string, ...after: string[]) => [header, "local outer = 1", ...opening, "local open = 2", form, ...after].join("\n  ");
    for (const [form, typed] of [["& ¦", "¦"], ["local a = ¦", "local a = ¦"], ["& open = ¦", "open = ¦"]] as const) {
      const luau = await luauCompletions(text("function run()", typed, ...closing, "end"));
      expect(Object.keys(luau.entries)).toEqual(expect.arrayContaining(["open", "outer"]));
      const found = await sparkdownCompletions(text("scene start", form));
      expect([form, without(found, ...WORDS)]).toEqual([form, without(luau, ...WORDS, "run")]);
      const inFunction = await sparkdownCompletions(text("function run()", typed));
      expect([typed, without(inFunction, ...WORDS)]).toEqual([typed, without(luau, ...WORDS)]);
    }
  }, LIMIT);
});

describe("the names among the completions (I-4050)", () => {
  it("leaves out the names that the checker reads as any and the names that only the checker uses", async () => {
    const text = (line: string) => `${DEFINE}store gold = 5\n${inScene(...VALUES, line)}scene cellar\n  Hello.\nend\n`;
    const hidden = ["BOB", "cellar", "start", "character"];
    const { names, definitionNames } = analyzedState(newCompiler({ [URI]: text("local a = 1") }), [URI]);
    expect([...names, ...definitionNames]).toEqual(expect.arrayContaining(hidden));
    for (const form of ["& f(¦", "local a: ¦", "local a = ¦"]) {
      const { entries } = await sparkdownCompletions(text(form));
      const names = Object.keys(entries);
      for (const name of [...hidden, "__flow"]) expect(names).not.toContain(name);
      expect(names.filter((name) => !/^[\w"]/.test(name))).toEqual([]);
      expect(JSON.stringify(entries)).not.toContain(String.fromCharCode(1));
    }
  }, LIMIT);

  it("keeps the document's own store, whose type the checker knows", async () => {
    const { entries } = await sparkdownCompletions(`store gold = 5\n${inScene(...VALUES, "& f(x, ¦")}`);
    expect(entries["gold"]).toMatchObject({ kind: "binding", type: "number", typeCorrect: "correct" });
  }, LIMIT);

  it.each([
    ["a scene that reads it", inScene(...VALUES, "& f(x, ¦")],
    ["a scene that assigns it", inScene(...VALUES, "& gold = 3", "& f(x, ¦")],
    ["a scene that is not closed", "scene start\n  & gold = 3\n  local a = ¦"],
    ["a function that assigns it", inFunction(...VALUES, "gold = 3", "return ¦")],
    ["the value of another store", "store iron = f(¦)\n"],
  ])("are the same for a store with an annotation as for one without, in %s", async (_name, rest) => {
    const text = (annotation: string) => `store gold${annotation} = 5\n${rest.startsWith(FUNCTION) ? "" : FUNCTION}${rest}`;
    const found = await sparkdownCompletions(text(": number"));
    expect(found.entries["gold"]).toMatchObject({ kind: "binding", type: "number" });
    expect(found).toEqual(await sparkdownCompletions(text("")));
  }, LIMIT);

  it("are the same in a scene whose reads of definitions are checked too", async () => {
    const reads = ["local worn = character.BOB.mood", "Hello {character.BOB.mood}."];
    const text = (...lines: string[]) => `${DEFINE}${inScene(...VALUES, ...lines)}`;
    const { warnings } = await readFresh(text(...reads, "& f(¦"));
    expect(warnings).toEqual([expect.objectContaining({ value: expect.stringContaining("mood") }), expect.objectContaining({ value: expect.stringContaining("mood") })]);
    const found = await sparkdownCompletions(text(...reads, "& f(x, ¦"));
    expect(found.entries["worn"]).toMatchObject({ kind: "binding", type: "any" });
    expect(without(found, "worn")).toEqual(await sparkdownCompletions(text("& f(x, ¦")));
    expect(await askSparkdown(text(reads[0]!, "Hello {character.BOB.¦mood}."))).toMatchObject({ status: "ok", context: "property" });
  }, LIMIT);

  it.each([
    ["a scene", inScene, "& "],
    ["a function", inFunction, ""],
  ])("give a local that holds what `new` makes as the checker reads it, in %s", async (_name, block, mark) => {
    const KIND = 'define item {\n  sharpness = 1\n}\n';
    const text = (...lines: string[]) => `${KIND}${block(...VALUES, "local sword = new item()", ...lines)}`;
    const { warnings } = await readFresh(text(`${mark}print(sword.sharpnes)`, "local a = sw¦ord"));
    expect(warnings).toEqual([expect.objectContaining({ value: expect.stringContaining("sharpnes") })]);
    const { entries } = await sparkdownCompletions(text(`${mark}print(sword.sharpnes)`, `${mark}f(x, ¦`));
    expect(entries["sword"]).toMatchObject({ kind: "binding", type: "item" });
    expect(entries["n"]).toMatchObject({ type: "number", typeCorrect: "correct" });
    const members = await sparkdownCompletions(text(`${mark}sword.¦`));
    expect(Object.values(members.entries).map(({ name, type }) => [name, type])).toEqual([["sharpness", "number"]]);
    expect((await sparkdownCompletions(text(`${mark}print(item.¦)`))).entries).toEqual({});
    expect(Object.keys((await sparkdownCompletions(text("local b = new item(x.¦)"))).entries)).toEqual(["n", "y"]);
  }, LIMIT);

  it("are the same after a scene's choices, which the checks of definitions read as assignments, as before them", async () => {
    const KIND = 'define item {\n  sharpness = 1\n}\n';
    const CHOICES = ["choose", "* Go", "  & sword = new item()", "* Stay", "  Hello {sword.sharpnes}.", "end", "Hello {sword.sharpnes}."];
    const text = (...lines: string[]) => `${KIND}${inScene(...VALUES, "local sword = new item()", ...lines)}`;
    for (const form of ["& f(x, ¦", "& x.¦", "local a = ¦", "local a: ¦"])
      expect([form, await sparkdownCompletions(text(...CHOICES, form))]).toEqual([form, await sparkdownCompletions(text(form))]);
  }, LIMIT);

  it("keeps the program's names known to the checks and the queries after a completion", async () => {
    const text = (...lines: string[]) => `---\ntypecheck: strict\n---\n${DEFINE}define plain { name = "P" }\n${inScene(...lines)}`;
    const reads = async (marked: string) => {
      await sparkdownCompletions(text("local other = plain", "& f(¦"));
      const edited = text(`local another = ${marked}`, "local text: string = f(1, 2)");
      const read = await readAfterCompletions(edited);
      const { checkedUnits, ...fresh } = await readFresh(edited);
      expect(read).toEqual({ checkedUnits: 1, ...fresh });
      expect(checkedUnits).toBe(3);
      expect(fresh.warnings).toEqual(["Expected this to be 'string', but got 'number'"]);
      return fresh.type;
    };
    expect(await reads("pla¦in")).toMatchObject({ status: "ok", type: "typeof(plain)" });
    const undeclared = await reads("NO¦B");
    expect(undeclared).toMatchObject({ status: "ok", type: "*error-type*" });
    expect(await reads("BO¦B")).toEqual(undeclared);
  }, LIMIT);
});

describe("a store with an annotation (I-4050)", () => {
  const HERO = "type Hero = { name: string, bag: { size: number } }\n";
  const VALUE = '{ name = "Ann", bag = { size = 1 } }';
  const STORE = `store hero: Hero = ${VALUE}\n`;
  const FORMS = ["hero.¦", "hero.bag.¦"];
  const luau = (form: string) => luauCompletions(`${HERO}${STORE.replace("store", "local")}${inFunction(form)}`);

  it.each([
    ["a scene that reads it", (form: string) => inScene(form), (form: string) => `& ${form}`],
    ["a scene that assigns it", (form: string) => inScene(`& hero = ${VALUE}`, form, "Hello."), (form: string) => `& ${form}`],
    ["a function that reads it", (form: string) => inFunction(form), (form: string) => form],
    ["a function that assigns it", (form: string) => inFunction(`hero = ${VALUE}`, form, "hero.bag.size = 2"), (form: string) => form],
  ])("has its members in %s, and its type at the place in the text", async (_name, block, marked) => {
    const text = (form: string) => `${HERO}${STORE}${block(form)}`;
    for (const form of FORMS) expect([form, await sparkdownCompletions(text(marked(form)))]).toEqual([form, await luau(form)]);
    const asked = text("local size = hero.b¦ag");
    const { type, warnings } = await readFresh(asked);
    const line = asked.split("¦")[0]!.split("\n").length - 1;
    expect(warnings).toEqual([]);
    expect(type).toMatchObject({ status: "ok", range: { start: { line, character: 20 }, end: { line, character: 23 } } });
    expect(JSON.stringify(type)).toContain("size: number");
  }, LIMIT);

  it("has its members in a function above it", async () => {
    for (const form of FORMS) expect([form, await sparkdownCompletions(`${HERO}${inFunction(form)}${STORE}`)]).toEqual([form, await luau(form)]);
  }, LIMIT);
});

describe("the places without a completion (I-4050)", () => {
  it.each([
    ["a story line", inScene(...VALUES, "Hello ¦")],
    ["a blank line between story lines", inScene(...VALUES, "Hello.", "¦", "Hello.")],
    ["a comment", inFunction(...VALUES, "-- x.¦")],
    ["the end of a comment that follows a statement", inFunction(...VALUES, "local a = 1 -- x.¦")],
    ["a block comment", inFunction(...VALUES, "--[[ x.¦ ]]")],
    ["an empty document", "¦"],
  ])("%s has none", async (_place, text) => {
    expect(await askSparkdown(text)).toEqual({ status: "none" });
  }, LIMIT);

  const BLOCKS: Record<string, [string[], string[]]> = {
    "if": [["if s then"], ["end"]],
    "elseif": [["if s then", "Hello.", "elseif n then"], ["end"]],
    "else": [["if s then", "Hello.", "else"], ["end"]],
    "do": [["do"], ["end"]],
    "while": [["while s do"], ["end"]],
    "for": [["for i = 1, 3 do"], ["end"]],
    "repeat": [["repeat"], ["until s"]],
    "choose": [["choose", "* Go"], ["end"]],
    "choose then": [["choose", "* Go", "then"], ["end"]],
    "if in do": [["do", "if s then"], ["end", "end"]],
  };
  const STORY = [
    ["Hello ¦"],
    ["ANN: Hello ¦"],
    ["// x.¦"],
    ["/* x.¦ */"],
    ["-- x.¦"],
    ["Hello.", "¦", "Hello."],
    ["local a = 1", "", "¦"],
  ];

  it.each(Object.entries(BLOCKS))("the story of a scene's %s block has none, and its statements and the code in its braces have theirs", async (_name, [opening, closing]) => {
    const text = (...lines: string[]) => inScene(...VALUES, ...opening, ...lines, ...closing);
    const answers: unknown[] = [];
    for (const story of STORY) answers.push([story, await askSparkdown(text(...story))]);
    expect(answers).toEqual(STORY.map((story) => [story, { status: "none" }]));
    for (const form of ["& x.¦", "local a = x.¦", "Hello {x.¦}", "* Go {x.¦}"]) {
      const { context, entries } = await sparkdownCompletions(text("Hello.", form, "Hello."));
      expect([form, context, Object.keys(entries)]).toEqual([form, "property", ["n", "y"]]);
    }
  }, LIMIT);

  it.each([
    ["the subject of an alternator", 'local a = plural(x.¦)|one=>"a"|other=>"b"'],
    ["an arm of an alternator", 'local a = plural(n)|one=>x.¦|other=>"b"'],
    ["an interpolated string", '& local a = "Hello {x.¦}"'],
    ["the text of a story text literal", "& local a = @`Hello ¦`"],
    ["a divert target", "local a = -> st¦art"],
    ["the definition after a kind that `new` makes", "local a = new item.sw¦ord()"],
  ])("%s, which the checker reads as one value, has none", async (_place, line) => {
    expect(await askSparkdown(inScene(...VALUES, line, "Hello."))).toEqual({ status: "none" });
  }, LIMIT);

  it("the code of a story text literal has its members", async () => {
    const { context, entries } = await sparkdownCompletions(inScene(...VALUES, "& local a = @`Hello {x.¦}`"));
    expect([context, Object.keys(entries)]).toEqual(["property", ["n", "y"]]);
  }, LIMIT);

  it("a blank line of a function has the statements of its block", async () => {
    const text = inFunction(...VALUES, "", "¦", "", "local after = 1");
    const found = await sparkdownCompletions(text);
    expect(found).toEqual(await luauCompletions(text));
    expect(Object.keys(found.entries)).toEqual(expect.arrayContaining(["n", "s", "x", "local"]));
  }, LIMIT);

  it.each([
    ["&¦", [], []],
    ["& ¦", [], []],
    ["& ¦", ["Hello."], []],
    ["& ¦", ["& after = 1"], ["after = 1"]],
  ])("%s followed by %j has the entries of an empty statement", async (mark, next, luauNext) => {
    const luau = await luauCompletions(inFunction(...VALUES, "¦", ...luauNext));
    expect(await sparkdownCompletions(inScene(...VALUES, mark, ...next))).toEqual(without(luau, "run"));
  }, LIMIT);

  it("& ¦ has the entries of an empty statement as a scene's only line, and at the end of a scene that is not closed", async () => {
    const only = await sparkdownCompletions(inScene("Hello.", "& ¦", "Hello."));
    expect(only.context).toBe("statement");
    expect(Object.keys(only.entries)).toEqual(expect.arrayContaining(["f", "local"]));
    const open = await sparkdownCompletions(`${FUNCTION}scene start\n  local n = 1\n  & ¦`);
    expect(open.context).toBe("statement");
    expect(Object.keys(open.entries)).toEqual(expect.arrayContaining(["f", "local", "n"]));
  }, LIMIT);

  it("a directive comment of a Luau file has none, where Luau names its directives", async () => {
    expect(await askSparkdown("--!¦\nlocal n = 1\n", "inmemory:///main.luau")).toEqual({ status: "none" });
    const luau = await luauCompletions("--!¦\nlocal n = 1\n");
    expect(luau.context).toBe("hotComment");
    expect(luau.entries["strict"]).toMatchObject({ kind: "hotComment" });
  }, LIMIT);

  it("the place after a block comment has the statements of its block", async () => {
    const text = inFunction(...VALUES, "--[[ note ]]¦");
    expect(await sparkdownCompletions(text)).toEqual(await luauCompletions(text));
  }, LIMIT);
});
