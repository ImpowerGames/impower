import { runToStop, vmOf } from "@impower/sparkdown/test/vm/storyVmHarness";
import { describe, expect, test, vi } from "vitest";
import { CompletionItemKind, CompletionItemTag, type CompletionItem } from "vscode-languageserver";
import { completionsWithTypes, type TypedCompletionSite } from "../../src/utils/providers/typedCompletions";
import { inFunction, LUAU_FILE, SCRIPT, typedDocument } from "./typedCompletionHarness";

const PLACE = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
const SITE: TypedCompletionSite = { range: PLACE, called: false, inTypeFunction: false };
const NAMES: CompletionItem[] = [{ label: "first" }, { label: "second" }];

const listAt = async (marked: string) => (await typedDocument(marked)).at("1");
const listInFunction = async (marked: string) => (await inFunction(marked)).at("1");

const OTHER = "file:///proj/other.sd";
const DEFINITIONS = `type Mode = "slow" | "fast"

define item {
  sharpness = 3
  power: number = 4
  mode: Mode = "slow"
  owner: character = character.BOB
  stats {
    weight = 2
  }
  function describe(): string
    return self.title
  end
}

define item.sword {
  sharpness = 8
}

define character.BOB {
  name = "Bob"
}
`;

const inFunctionBody = (code: string) => `function main()\n${code}\nend\n`;
const inMarkedStatements = (code: string) => `scene start\n${code.replace(/^/gm, "  & ")}\nend\n`;
const inStores = (code: string) => `${code.replace(/^local /gm, "store ")}\n`;

const DEFINITION_PLACES: [string, (code: string) => ReturnType<typeof typedDocument>][] = [
  ["a function", (code) => typedDocument(`${DEFINITIONS}\n${inFunctionBody(code)}`)],
  ["a function of another file", (code) => typedDocument(inFunctionBody(code), SCRIPT, { [OTHER]: DEFINITIONS })],
  ["a marked statement", (code) => typedDocument(`${DEFINITIONS}\n${inMarkedStatements(code)}`)],
  ["a marked statement of another file", (code) => typedDocument(inMarkedStatements(code), SCRIPT, { [OTHER]: DEFINITIONS })],
  ["a store", (code) => typedDocument(`${DEFINITIONS}\n${inStores(code)}`)],
  ["a store of another file", (code) => typedDocument(inStores(code), SCRIPT, { [OTHER]: DEFINITIONS })],
  ["a `.sdm` file", (code) => typedDocument(`${code}\n`, LUAU_FILE, { [SCRIPT]: `run "main"\n\n${DEFINITIONS}` })],
];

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

  test("every method that takes the string is written with a colon after a string, and none after the library", async () => {
    const value = await listInFunction('local word = "hello"\nlocal s = word.@1');
    for (const name of ["byte", "find", "format", "lower", "match", "reverse", "sub", "upper"]) {
      expect(value.accept(name)).toBe(`local s = word:${name}(¦)`);
    }
    expect(value.accept("char")).toBe("local s = word.char(¦)");
    const library = await listInFunction("local s = string.@1");
    for (const name of ["sub", "upper"]) expect(library.accept(name)).toBe(`local s = string.${name}(¦)`);
  });

  test("a table's own function after a dot keeps the dot beside a method", async () => {
    const list = await listInFunction("local t = {}\nfunction t:one() end\nfunction t.log(message) end\nfunction t.name(text: string) end\nt.@1");
    expect(["one", "log", "name"].map((name) => list.accept(name))).toEqual(["t:one(¦)", "t.log(¦)", "t.name(¦)"]);
  });

  test.each([
    ["the declared type", 'local cfg: { mode: string } = { mode = "fast" }', []],
    ["the value", 'local cfg = { mode = "fast" }', []],
    ["the result of a call", 'local function speed(): string return "fast" end\nlocal cfg = { mode = speed() }', ["mode"]],
  ])("a colon offers no field that cannot be called, known from %s", async (_from, declared, untyped) => {
    expect((await listInFunction(`${declared}\nlocal r = cfg.@1`)).labels).toEqual(["mode"]);
    const list = await listInFunction(`${declared}\nlocal r = cfg:@1`);
    expect(list.untyped).toEqual(untyped);
    expect(list.labels).toEqual([]);
  });

  test("a colon keeps the function beside a field that cannot be called", async () => {
    const list = await listInFunction(`
      local function speed(): string return "fast" end
      local cfg = { mode = speed(), run = function(self) end }
      local r = cfg:@1
    `);
    expect(list.labels).toEqual(["run"]);
  });

  test("a table's key slot offers no other name when no key can be written as one", async () => {
    const list = await listInFunction('local t: { ["two-words"]: number } = { n@1 = 1 }');
    expect(list.untyped).toContain("main");
    expect(list.labels).toEqual([]);
  });

  test.each(["-- Chosen.", "-- Chosen:", "--[[ Chosen. ]]", "--[[ Chosen: ]]"])("a comment before the cursor is no operator: %s", async (comment) => {
    const call = await listInFunction(`
      local function onClick(handler: (x: number) -> ()) end
      onClick(
        ${comment}
        @1
      )
    `);
    expect(call.labels).toContain("function(x: number)");
    const text = await listInFunction(`
      local function pet(kind: "cat" | "dog") end
      pet(
        ${comment}
        @1
      )
    `);
    expect(text.labels).toEqual(expect.arrayContaining(['"cat"', '"dog"']));
    const keys = await listInFunction(`
      local c: { host: string, port: number } = {
        ${comment}
        h@1 = 1
      }
    `);
    expect([...keys.labels].sort()).toEqual(["host", "port"]);
  });

  test("a reserved word that is an allowed key is offered in quotes only", async () => {
    const declared = 'local t: { ["end" | "ok"]: number } = {} :: any';
    expect((await listInFunction(`${declared}\nlocal x = t.@1`)).labels).toEqual(["ok"]);
    expect((await listInFunction(`${declared}\nlocal x = t["@1"]`)).labels).toEqual(["end", "ok"]);
  });

  const MOOD = `type Mood = "happy" | 'a{b}' | 'q"q' | "don't" | 'back\\\\slash' | "two\\nlines"\nlocal function setMood(m: Mood, n: number?) end\n`;

  test.each([
    ['setMood("h@1)', 'setMood("happy¦)'],
    ['setMood("h@1, 2)', 'setMood("happy¦, 2)'],
    ['setMood("h@1', 'setMood("happy¦'],
    ['setMood("h@1ap, 2)', 'setMood("happy¦, 2)'],
    ["setMood('h@1, 2)", "setMood('happy¦, 2)"],
    ["setMood(`h@1, 2)", "setMood(`happy¦, 2)"],
    ["setMood([[h@1, 2)", "setMood([[happy¦, 2)"],
    ["setMood([[@1]])", "setMood([[happy¦]])"],
    ["setMood([=[h@1ap]=], 2)", "setMood([=[happy¦]=], 2)"],
    ['setMood("h@1ap", 2)', 'setMood("happy¦", 2)'],
  ])("a chosen string keeps what stands around it: %s", async (typed, chosen) => {
    expect((await listInFunction(MOOD + typed)).accept("happy")).toBe(chosen);
  });

  test.each([
    ['setMood("@1")', ["a\\{b}", "back\\\\slash", "don't", "happy", 'q\\"q', "two\\nlines"]],
    ["setMood('@1')", ["a{b}", "back\\\\slash", "don\\'t", "happy", 'q"q', "two\\nlines"]],
    ["setMood(`@1`)", ["a\\{b}", "back\\\\slash", "don't", "happy", 'q"q', "two\\nlines"]],
    ["setMood([[@1]])", ["a{b}", "back\\slash", "don't", "happy", 'q"q']],
  ])("an allowed string is written as its quotes need: %s", async (typed, written) => {
    expect((await listInFunction(MOOD + typed)).labels.sort()).toEqual([...written].sort());
  });

  test("a long string is not offered where it would end early", async () => {
    const source = `type Code = "a[b[1]]" | "ends]" | "plain"\nlocal function run(code: Code) end\n`;
    expect((await listInFunction(`${source}run([[@1]])`)).labels).toEqual(["plain"]);
    expect((await listInFunction(`${source}run([=[@1]=])`)).labels.sort()).toEqual(["a[b[1]]", "ends]", "plain"]);
  });

  test("nothing is offered inside a long string's opening, beside code in a string or in a string of two lines", async () => {
    for (const typed of ["setMood([@1[h]])", 'setMood("{1}h@1")', "setMood(@`h@1`)", "setMood([[h@1\nmore]])"]) {
      expect((await listInFunction(MOOD + typed)).labels).toEqual([]);
    }
  });

  test("a key in quotes is offered once, with its type, and is never called", async () => {
    const source = `local t: { ["a'b"]: number, ['a"b']: number, ["a\\\\b"]: number, run: () -> () } = {} :: any\n`;
    const single = await listInFunction(`${source}local v = t['@1']`);
    expect(single.labels.sort()).toEqual(['a"b', "a\\'b", "a\\\\b", "run"].sort());
    for (const name of ["a\\'b", "a\\\\b"]) expect(single.item(name)!.detail).toBe("number");
    expect((await listInFunction(`${source}local v = t["@1"]`)).labels.sort()).toEqual(['a\\"b', "a'b", "a\\\\b", "run"].sort());
    expect((await listInFunction(`${source}local v = t[ [[@1]] ]`)).accept("run")).toBe("local v = t[ [[run¦]] ]");
  });

  test.each([
    ['local v = u["h@1', 'local v = u["hp¦'],
    ['local v = u["h@1]', 'local v = u["hp¦]'],
    ['local v = u["h@1p]', 'local v = u["hp¦]'],
    ['local v = u["h@1p"]', 'local v = u["hp¦"]'],
  ])("a key in quotes is written the same with types and without: %s", async (typed, chosen) => {
    const list = await listInFunction(`local u = { hp = 1 }\n${typed}`);
    expect(list.untyped).toEqual(["hp"]);
    expect(list.accept("hp")).toBe(chosen);
    expect(list.getUntyped("hp")).toEqual(list.item("hp")!.textEdit);
  });

  test.each(["{ h@1 = 1 }", "{ h@1 }"])("a table's key is shown as the key when something else has its name: %s", async (table) => {
    const list = await listAt(
      `store mode = "fast"\n\nfunction main()\n  local function hp() end\n  local t: { hp: number, mode: string, type: string, other: number } = ${table}\nend\n`,
    );
    for (const [name, type] of [["hp", "number"], ["mode", "string"], ["type", "string"], ["other", "number"]] as const) {
      const shown = list.items.filter(({ label }) => label === name);
      expect(shown).toHaveLength(1);
      expect(shown[0]).toMatchObject({ kind: CompletionItemKind.Field, detail: type });
      expect(shown[0]).not.toHaveProperty("labelDetails");
    }
  });

  test("an allowed key that is no plain name is offered in quotes only", async () => {
    const source = 'type Room = "hall" | "back yard" | "end"\nlocal seen: { [Room]: boolean } = ';
    expect((await listInFunction(`${source}{ h@1 = true }`)).labels).toEqual(["hall"]);
    expect((await listInFunction(`${source}{ ["@1"] = true }`)).labels.sort()).toEqual(["back yard", "end", "hall"]);
  });

  test("a key that is no Luau name, or a word Luau reserves, is offered in quotes only", async () => {
    const source = 'type Room = "hall" | "café" | "true" | "function"\nlocal seen: { [Room]: boolean } = ';
    const typed = 'local t: { ["café"]: number, ["true"]: number, ["function"]: number, plain: number } = ';
    expect((await listInFunction(`${source}{ h@1 = true }`)).labels).toEqual(["hall"]);
    expect((await listInFunction(`${typed}{ p@1 = 1 }`)).labels).toEqual(["plain"]);
    expect((await listInFunction(`${typed}{} :: any\nlocal v = t.@1`)).labels).toEqual(["plain"]);
    const quoted = await listInFunction(`${typed}{} :: any\nlocal v = t["@1"]`);
    expect(quoted.labels.sort()).toEqual(["café", "function", "plain", "true"]);
  });

  test("a reserved word stays the word it is where a value can stand beside keys", async () => {
    const list = await listInFunction('local t: { ["true"]: number, plain: number } = { p@1 }');
    expect(list.item("plain")).toMatchObject({ kind: CompletionItemKind.Field, detail: "number" });
    expect(list.item("true")).toMatchObject({ labelDetails: { description: "value" } });
    expect(list.item("true")).not.toHaveProperty("detail");
  });

  test.each(["buffer", "vector", "integer"])("no way to reach the %s library offers what sparkdown does not have", async (library) => {
    const plain = await listInFunction(`local v = ${library}.@1`);
    expect(plain.answer.status === "ok" && plain.answer.entries.length).toBeGreaterThan(plain.untyped.length);
    expect(plain.labels.sort()).toEqual(plain.untyped.sort());
    for (const typed of [`local v = ${library}["@1"]`, `local v = ${library}[ [[@1]] ]`, `local l = ${library}\nlocal v = l.@1`]) {
      expect((await listInFunction(typed)).labels).toEqual([]);
    }
  });

  test("a library sparkdown has is offered in quotes, with nothing it lacks", async () => {
    for (const library of ["math", "string", "table", "bit32", "coroutine", "utf8", "os", "debug"]) {
      const { untyped } = await listInFunction(`local v = ${library}.@1`);
      const { labels } = await listInFunction(`local v = ${library}["@1"]`);
      expect(labels.length).toBeGreaterThan(0);
      expect(untyped).toEqual(expect.arrayContaining(labels));
    }
  });

  test("a table that holds a few fields of a type without values keeps them", async () => {
    const list = await listInFunction("local t: { pos: vector, size: vector } = {} :: any\nlocal v = t.@1");
    expect(list.labels.sort()).toEqual(["pos", "size"]);
  });

  test("a type is shown in a function as it is in a define, and integer in neither", async () => {
    const source = (slot: string) => `type Mood = string\n\n${slot}\n`;
    const inFunctionSlot = await listAt(source("define hero {\n  hp = 1\n}\n\nfunction main()\n  local a: @1\nend"));
    const inDefine = await listAt(source("define hero {\n  hp: @1\n}"));
    expect(inDefine.asked).toBe(false);
    expect(inDefine.labels).toEqual(expect.arrayContaining(["Mood", "number", "nil"]));
    for (const { label, kind, labelDetails } of inDefine.items) {
      expect(inFunctionSlot.item(label)).toMatchObject({ kind, labelDetails });
    }
    expect(inFunctionSlot.item("number")?.detail).toBeUndefined();
    expect(inFunctionSlot.item("Mood")?.detail).toBe("string");
    expect(inFunctionSlot.answer).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ name: "integer" })]) });
    expect([...inFunctionSlot.labels, ...inDefine.labels]).not.toContain("integer");
  });

  test("a define inside a function is not asked for types", async () => {
    const source = (body: string) => `function main()\n  define style.card {\n    ${body}\n  }\nend\n`;
    expect((await listAt(source("co@1"))).asked).toBe(false);
    expect((await listAt(source("color = r@1"))).asked).toBe(false);
  });

  test("a type function is offered its own names and what it can read, and no name from outside", async () => {
    const list = await listAt(`define Hero {
  hp = 10
}

store coins = 1

scene intro
  Hello.
end

function helper()
end

type function shape(arg)
  local mine = arg
  return @1
end
`);
    expect(list.untyped).toEqual(expect.arrayContaining(["Hero", "coins", "intro", "helper", "plural"]));
    expect(list.labels).toEqual(expect.arrayContaining(["arg", "mine", "types", "math", "print", "nil", "function"]));
    for (const outside of ["Hero", "coins", "intro", "helper", "plural"]) expect(list.labels).not.toContain(outside);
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

  describe.each(DEFINITION_PLACES)("the members of a definition, in %s", (_place, open) => {
    const details = async (code: string) => {
      const list = await (await open(code)).at("1");
      expect(new Set(list.labels).size).toBe(list.labels.length);
      expect(list.labels).toEqual(expect.arrayContaining(list.untyped));
      return Object.fromEntries(list.items.map(({ label, detail }) => [label, detail]));
    };
    const ITEM = { sharpness: "number", power: "number", mode: '"fast" | "slow"', owner: "character", stats: "item.stats", describe: "(any) -> string" };

    test.each([
      ["a path to one", "local a = item.sword.@1"],
      ["a local that holds one", "local mine = item.sword\nlocal a = mine.@1"],
      ["a local that holds a new one of its kind", "local mine = new item()\nlocal a = mine.@1"],
      ["a local that holds a new one of it", "local mine = new item.sword()\nlocal a = mine.@1"],
      ["a new one", "local a = new item().@1"],
      ["a new one of it without arguments", "local a = new item.sword.@1"],
    ])("have their types after %s", async (_receiver, code) => {
      expect(await details(code)).toEqual(ITEM);
    });

    test("have their types inside a block and in a definition that a property names", async () => {
      expect(await details("local a = item.sword.stats.@1")).toEqual({ weight: "number" });
      expect(await details("local a = item.sword.owner.@1")).toEqual({ name: "StoryText | string", avatar: "filteredimage | image | layeredimage | string", aliases: "{string}" });
    });

    test("a kind offers its definitions with their type beside its own properties", async () => {
      expect(await details("local a = item.@1")).toEqual({ ...Object.fromEntries(Object.keys(ITEM).map((name) => [name, undefined])), describe: ITEM.describe, sword: "item" });
    });

    test("a key in quotes or in brackets offers a kind's definitions, its functions with types, and no name of the checker's own", async () => {
      const quoted = await details('local a = item["@1"]');
      expect(Object.keys(quoted).sort()).toEqual([...Object.keys(ITEM), "sword"].sort());
      expect(quoted["sword"]).toBe("item");
      const list = await (await open("local a = item[@1]")).at("1");
      expect(list.items.filter(({ label }) => label.startsWith('"')).map(({ label, detail }) => [label, detail])).toEqual(['"describe"', '"sword"'].map((key) => [key, '"describe" | "sword" | string']));
    });

    test.each(["local a = new item.@1", "local a = new item.s@1", "local a = new item.sw@1()"])(
      "are not offered in the name after `new`: %s",
      async (code) => {
        expect(await details(code)).toEqual({});
      },
    );
  });

  describe.each(DEFINITION_PLACES.filter(([place]) => place === "a function" || place === "a `.sdm` file"))("after `new` and a name, in %s", (_place, open) => {
    test.each([
      "new item.@1",
      "new item.s@1",
      "new item.sword@1",
      "new item.sw@1()",
      "new item.sw@1.sharpness",
    ])("the list does not ask where a definition's name follows: %j", async (form) => {
      const list = await (await open(`local a = ${form}`)).at("1");
      expect(list.asked).toBe(false);
      expect([...list.labels].sort()).toEqual([...list.untyped].sort());
    });

    test.each(["new item:@1", "new item:@1()", "new item:de@1()", "new item :de@1()", "new item.sword:@1", "new item.sword:de@1()"])(
      "the list offers the methods and no property: %j",
      async (form) => {
        const list = await (await open(`local a = ${form}`)).at("1");
        expect(list.labels).toEqual(["describe"]);
      },
    );

    test.each([
      "new item().@1",
      "new item().sh@1",
      'new item()["@1"]',
      "new item.sword().sh@1",
      "new item .@1",
      "new item .sh@1",
      "new item. @1",
      "new item. sh@1",
      "new item\n    .@1",
      "new item\n    .sh@1",
      "new item.sword.@1",
      "new item.sword.sh@1",
      "new item.sword .@1",
      "new item.sword\n    .sh@1",
      'new item["@1"]',
      'new item["sh@1"]',
      "new item [ 'sh@1']",
      'new item\n    ["@1"]',
      'new item.sword["@1"]',
    ])("the list offers the new one's properties with their types: %j", async (form) => {
      const list = await (await open(`local a = ${form}`)).at("1");
      expect(["sharpness", "power", "mode"].map((name) => list.item(name)?.detail)).toEqual(["number", "number", '"fast" | "slow"']);
      expect(list.labels).not.toContain("sword");
    });
  });

  describe("a story reads what follows `new` and a name as the list does", () => {
    const played = (text: string) => runToStop(vmOf(text).vm);
    const story = (form: string) =>
      [
        "define item {\n  sharpness = 3\n  function describe()\n    return self.sharpness + 100\n  end\n}\n\ndefine item.sword {\n  sharpness = 8\n}\n",
        `function made()\n  local a = ${form}\n  return a\nend\n`,
        'function told()\n  local a = made()\n  if type(a) == "table" then\n    return "a new one"\n  end\n  return a\nend\n',
        "scene start\n  It is {told()}.\nend\n",
      ].join("\n");

    test.each([
      ["item", 3],
      ["item.sword", 8],
    ])("a property or a method of the new one after `new %s`", (name, sharpness) => {
      const forms = {
        "()": "a new one",
        "": "a new one",
        " .sharpness": sharpness,
        ". sharpness": sharpness,
        "\n    .sharpness": sharpness,
        '["sharpness"]': sharpness,
        ' ["sharpness"]': sharpness,
        "().sharpness": sharpness,
        ":describe()": sharpness + 100,
        ...(name === "item.sword" ? { ".sharpness": sharpness } : {}),
      };
      const told = Object.fromEntries(Object.keys(forms).map((after) => [after, played(story(`new ${name}${after}`)).texts]));
      expect(told).toEqual(Object.fromEntries(Object.entries(forms).map(([after, shown]) => [after, [`It is ${shown}.`]])));
    });

    test("only a definition's name between `new item.` and the next blank", () => {
      expect(played(story("new item.sharpness")).last.stop).toMatchObject({ kind: "ended", ending: "error" });
    });
  });

  test("a name whose type has an error is offered without one, and a longer type shows `any` for it", async () => {
    const list = await listInFunction(
      "local mine = nothing\nlocal many = { mine }\nlocal record = { a = mine, b = 1, c = mine }\nlocal function get() return nothing end\nprint(@1)",
    );
    const detailOf = (name: string) => list.item(name)!.detail;
    expect(detailOf("mine")).toBeUndefined();
    expect(["many", "record", "get"].map(detailOf)).toEqual(["{any}", "{ a: any, b: number, c: any }", "() -> any"]);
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
    ["a layout", "replace layout main {\n  text @1\n}\n"],
    ["a component", "replace component card {\n  text @1\n}\n"],
    ["a condition in a component", "replace component card {\n  if @1 then\n  end\n}\n"],
  ])("%s is not asked about", async (_place, marked) => {
    const list = await listAt(marked);
    expect(list.asked).toBe(false);
    expect([...list.labels].sort()).toEqual([...list.untyped].sort());
  });

  test.each([
    ["a function", "function main()\n  local a = @1\nend\n"],
    ["a store", "store a = @1\n"],
    ["a type", "type A = @1\n"],
    ["a marked statement", "scene start\n  & print(@1)\nend\n"],
    ["a story block's condition", "scene start\n  if @1 then\n    Hello.\n  end\nend\n"],
    ["a story block's second condition", "scene start\n  if false then\n    Hello.\n  elseif @1 then\n    Bye.\n  end\nend\n"],
  ])("%s is asked about", async (_place, marked) => {
    const list = await listAt(marked);
    expect(list.asked).toBe(true);
    expect(list.answer.status).toBe("ok");
  });

  test("a deprecated name is marked and comes after the other names", async () => {
    const list = await listInFunction("@deprecated\nlocal function older() end\nlocal function newer() end\nlocal a = @1");
    expect(list.ranks("older", "newer")).toEqual({ older: "deprecated", newer: "ordinary" });
    expect(list.item("older")!.tags).toEqual([CompletionItemTag.Deprecated]);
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
