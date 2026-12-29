import { describe, expect, test, vi } from "vitest";
import { closeMatchOf } from "../../src/compiler/diagnostics/messageFormatting";
import { compileTyped } from "./compiledTypes";
import { compilerOf, extended, lines, MAIN, OTHER } from "./undeclaredPropertyReports";
import { inScene, livingSession, notATime, reports, SCENE, STRICT, wrong } from "./typeReports";

vi.setConfig({ testTimeout: 60000 });

const ITEM = lines(
  "define item {",
  "  sharp = 1",
  '  label = ""',
  '  mood: "calm" | "angry" = "calm"',
  "  nick: string? = nil",
  "  stats {",
  "    strength = 3",
  "  }",
  "  timing: { duration: number } = { duration = 1 }",
  "  tags = { 1, 2 }",
  "  steps = { { goal = 1 } }",
  "}",
  "define item.sword {",
  "  declare grip {",
  "    length = 1",
  "  }",
  "}",
);

const MODES = [
  ["the default mode", ""],
  ["strict", STRICT],
] as const;

const unknown = (key: string, owner: string, suggestion = "", written = key) => extended(key, owner, suggestion, written).replace(" CannotExtendTable", "");

const unused = (given: string, kind = "item") => `${given}: \`${kind}\` has no \`init\`, so this is not used. \`new\` takes only a table of its properties here: \`new ${kind} { … }\`.`;

const unnamed = (given: string, kind = "item") => `${given}: This has no name, so it sets no property of \`${kind}\`. Write the property's name before it: \`new ${kind} { NAME = … }\`.`;

const show = "Sharp {_made.sharp}.";

describe.each(MODES)("what new is given when its kind has no init, in %s (I-4448)", (_, mode) => {
  const inText = (text: string) => reports(mode + ITEM + text + (text.includes("scene start") ? "" : SCENE));

  test.each<[string, string, string[]]>([
    ["a wrong value", 'new item { sharp = "a" }', [wrong('"a"', "number", "string")]],
    ["in parentheses", 'new item({ sharp = "a" })', [wrong('"a"', "number", "string")]],
    ["a word the property does not take", 'new item { mood = "sad" }', [wrong('"sad"', '"angry" | "calm"', '"sad"')]],
    ["a wrong value of an optional property", "new item { nick = 5 }", [wrong("5", "string?", "number")]],
    ["a wrong value in a block", 'new item { stats = { strength = "x" } }', [wrong('"x"', "number", "string")]],
    ["a wrong value for a definition", 'new item.sword { sharp = "a", grip = { length = "b" } }', [wrong('"a"', "number", "string"), wrong('"b"', "number", "string")]],
    ["a misspelled name", "new item { shrap = 2 }", [unknown("shrap", "item", "`sharp`")]],
    ["a misspelled name in brackets", 'new item { ["shrap"] = 2 }', [unknown("shrap", "item", "`sharp`", '"shrap"')]],
    ["a misspelled name in a block", "new item { stats = { strenght = 2 } }", [unknown("strenght", "item", "`strength`")]],
    ["a misspelled name for a definition", "new item.sword { shrap = 2 }", [unknown("shrap", "item `sword`", "`sharp`")]],
    ["a value that is not a table", "new item(5)", [unused("5")]],
    ["a definition", "new item(item.sword)", [unused("item.sword")]],
    ["a kind", "new item.sword(item)", [unused("item", "item.sword")]],
    ["a made item", "new item(new item.sword { sharp = 2 })", [unused("new item.sword { sharp = 2 }")]],
    ["a block of a definition", "new item(item.sword.grip)", []],
    ["two values that are not tables", 'new item(5, "x")', [unused('5, "x"')]],
    ["a second value", "new item({ sharp = 2 }, 5)", [unused("5")]],
    ["text", 'new item.sword "x"', [unused('"x"', "item.sword")]],
    ["properties of the kind", 'new item { sharp = 2, label = "a", mood = "angry", nick = "b", stats = { strength = 4 }, timing = { duration = 2 }, tags = { 3 } }', []],
    ["nothing in the table", "new item {}", []],
    ["nothing", "new item()", []],
    ["a value without a name", "new item { 5 }", [unnamed("5")]],
    ["values without names beside a name", 'new item.sword { sharp = 2, "extra", { 5 } }', [unnamed('"extra"', "item.sword"), unnamed("{ 5 }", "item.sword")]],
    ["nil without a name, and a list given to a property", "new item { nil, tags = { 5 } }", []],
    ["a wrong value in a list item written with its number", 'new item { tags = { [1] = 5, [0 + 2] = "a" } }', [wrong('"a"', "number", "string")]],
    ["a misspelled name in a list item written with its number", "new item { steps = { [1] = { gaol = 2 } } }", [unknown("gaol", "item", "`goal`")]],
    ["a list item written with a number that is not a constant", 'new item { tags = { [sharp_now] = "a" } }', []],
    ["nil", "new item(nil, nil)", []],
    ["nil entries", "new item { sharp = nil, mood = nil }", []],
    ["a value that may be nil", 'new item { mood = if sharp_now then "angry" else nil }', []],
  ])("%s", async (_, made, found) => {
    expect(await inText("store sharp_now = true\n" + inScene(`& local _made = ${made}`, show))).toEqual(found);
  });

  test.each<[string, string]>([
    ["a scene", inScene('& local _made = new item { sharp = "a" }', "Sharp.")],
    ["a function", lines("function _make()", '  return new item { sharp = "a" }', "end")],
    ["a store value", lines('store _held = new item { sharp = "a" }')],
    ["a story line", inScene('Sharp {(new item { sharp = "a" }).sharp}.')],
    ["a story line in a block of a scene", inScene("& local _n = 1", "if _n == 1 then", '  Sharp {(new item { sharp = "a" }).sharp}.', "end")],
    ["a definition's function", lines("define hero {", "  forge = function()", '    return new item { sharp = "a" }', "  end", "}")],
    ["a definition's typed function", lines("define hero {", "  forge: () -> any = function()", '    return new item { sharp = "a" }', "  end", "}")],
    ["another new", inScene('& local _made = new item { sharp = (new item { sharp = "a" }).sharp }', "Sharp.")],
  ])("in %s", async (_, text) => {
    expect(await inText(text)).toEqual([wrong('"a"', "number", "string")]);
  });

  test("a story line reads a local's value as it was where the local was declared", async () => {
    const shown = (...body: string[]) => inText("define other {\n  sharp = 2\n}\nstore held = { sharp = 2 }\n" + inScene(...body));
    expect(await shown("& local item = item", "Sharp {(new item { shrap = 2 }).sharp}.")).toEqual([unknown("shrap", "item", "`sharp`")]);
    expect(await shown("& local other = other", "Sharp {(new item(other)).sharp}.")).toEqual([unused("other")]);
    expect(await shown("& local a = held", "& local held = 5", "Sharp {(new item(a)).sharp}{held}.")).toEqual([]);
    expect(await shown("& local a = held", "Sharp {(new item(a)).sharp}.")).toEqual([]);
    expect(await shown("& local kind = item", "& local item = other", "Sharp {(new kind { shrap = 2 }).sharp}{item.sharp}.")).toEqual([unknown("shrap", "item", "`sharp`")]);
  });

  test("a local that holds a definition or a made item", async () => {
    const made = (...body: string[]) => inText(inScene(...body, show));
    expect(await made("& local kind = item.sword", "& local _made = new item(kind)")).toEqual([unused("kind")]);
    expect(await made("& local other = new item()", "& local _made = new item(other)")).toEqual([unused("other")]);
    expect(await made("& local other = new item()", "& other = { sharp = 2 }", "& local _made = new item(other)")).toEqual([]);
    expect(await inText("function _forge(given)\n  return new item(given)\nend\n")).toEqual([]);
  });

  test("a local that a branch of its scene gives another value is not certain", async () => {
    const text = lines("scene start", '  & local s = "a"', "  & local _made = new item { sharp = s }", "  Made {s}.", "  -> later", "  branch later", "    & s = 2", "    & local _other = new item { sharp = s }", "    Made {s}.", "  end", "end");
    expect(await inText(text)).toEqual([]);
  });

  test("values and kinds held by locals, only where they are certain", async () => {
    const made = (...body: string[]) => inText(inScene(...body, show));
    expect(await made('& local s = "a"', "& local _made = new item { sharp = s }")).toEqual([wrong("s", "number", "string")]);
    expect(await made("& local s = 2", "& local _made = new item { sharp = s }")).toEqual([]);
    expect(await made('& local s = "angry"', "& local _made = new item { mood = s }")).toEqual([]);
    expect(await made('& local s = "a"', "& s = 2", "& local _made = new item { sharp = s }")).toEqual([]);
    expect(await made("& local kind = item", "& local _made = new kind { shrap = 2 }")).toEqual([unknown("shrap", "item", "`sharp`")]);
    expect(await made("& local n = 5", "& local _made = new item(n)")).toEqual([unused("n")]);
    expect(await inText(lines("function _make(n: string)", "  return new item { sharp = n }", "end"))).toEqual([wrong("n", "number", "string")]);
  });

  test("nothing where the kind or the table is not certain", async () => {
    const inFunction = (made: string) => inText(lines("define tool {", "  length = 1", "}", "function _make(t, day)", `  ${made}`, "end"));
    expect(await inFunction("return new item(t)")).toEqual([]);
    expect(await inFunction("return new t { shrap = 2 }")).toEqual([]);
    expect(await inFunction("return new t(5)")).toEqual([]);
    expect(await inFunction("local kind = if day then item else tool\n  return new kind { shrap = t }")).toEqual([]);
    expect(await inFunction("local kind = item\n  if day then kind = tool end\n  return new kind { shrap = t }")).toEqual([]);
    expect(await inFunction("return new item { sharp = t, [day] = 2 }")).toEqual([]);
  });

  test.each([
    ["the kind", "define item {\n  sharp = 1\n  init = function(self, _a, _b) self.sharp = 2 end\n}\n", "item"],
    ["the definition", "define item {\n  sharp = 1\n}\ndefine item.axe {\n  declare init = function(self, _a, _b) self.sharp = 2 end\n}\n", "item.axe"],
    ["a parent", "define item {\n  sharp = 1\n}\ndefine item.axe {\n  declare init = function(self, _a, _b) self.sharp = 2 end\n}\ndefine item.hatchet as axe {\n  sharp = 3\n}\n", "item.hatchet"],
    ["the definition, not declared", "define item {\n  sharp = 1\n}\n", "item.axe", "define item.axe {\n  init = function(self, _a, _b) self.sharp = 2 end\n}\n", ["init: Cannot add property `init` to item `axe`. To add it on purpose, write `declare init`."]],
    ["a method of the kind", "define item {\n  sharp = 1\n  function init(_a, _b)\n    self.sharp = 2\n  end\n}\n", "item"],
  ] as [string, string, string, string?, string[]?][])("nothing with an init on %s", async (_, kinds, kind, more = "", found = []) => {
    expect(await reports(mode + kinds + more + inScene(`& local _made = new ${kind}({ shrap = "a" }, 5)`, `& local _other = new ${kind}(5, 6)`, "Made."))).toEqual(found);
  });

  test("a time says what an animation's define says", async () => {
    expect(await inText(inScene('& local _made = new animation { timing = { duration = "fast" } }', "Made."))).toEqual([notATime('"fast"', "duration")]);
  });
});

describe("where the kind gets an init elsewhere (I-4448)", () => {
  const GIVEN = inScene('& local _made = new item({ shrap = "a" }, 5)', "Made.");
  const KIND = "define item {\n  sharp = 1\n}\n";
  const others = async (text: string) => (await reports(KIND + text + GIVEN)).filter((found) => /^(?:shrap|5):/.test(found));

  test.each([
    ["an override", "override item {\n  init = function(self, _a, _b) self.sharp = 2 end\n}\n"],
    ["a function named on the kind", "function item.init(self, _a, _b)\n  self.sharp = 2\nend\n"],
    ["an assignment", "function _give()\n  item.init = function(self, _a, _b) self.sharp = 2 end\nend\n"],
  ])("%s", async (_, text) => {
    expect(await others(text)).toEqual([]);
  });

  test.each([
    ["a local that holds the kind", "function _give()\n  local kind = item\n  kind.init = function(self, _a, _b) self.sharp = 2 end\nend\n"],
    ["a method of the kind that gives it to self", "override item {\n  function _setup(give)\n    self.init = give\n  end\n}\n"],
    ["a function on the kind that gives it to self", "function item:_setup(give)\n  self.init = give\nend\n"],
    ["a function that a method of the kind sets on self", "override item {\n  function _setup(give)\n    function self:_inner()\n      self.init = give\n    end\n  end\n}\n"],
    ["the self of a function inside a method of another kind", "define flag {\n  on = false\n  function reset(give)\n    local each = function(self) self.init = give end\n    each(item)\n  end\n}\n"],
    ["a local with a type written after its value", "function _give(give)\n  local kind = item :: any\n  kind.init = give\nend\n"],
    ["a parameter that may be the kind", "function _give(kind)\n  kind.init = function(self, _a, _b) self.sharp = 2 end\nend\n"],
    ["_G", "function _give()\n  _G.item.init = function(self, _a, _b) self.sharp = 2 end\nend\n"],
  ])("%s", async (_, text) => {
    expect(await others(text)).toEqual([]);
  });

  test.each([
    ["a local table", "function _go(give)\n  local state = { init = false }\n  state.init = give\nend\n"],
    ["a made item", "function _go(give)\n  local made = new item()\n  made.init = give\nend\n"],
    ["a flag on a parameter", "function _go(state)\n  state.init = true\nend\n"],
    ["a method of another kind", "define flag {\n  init = false\n  function reset()\n    self.init = false\n  end\n  clear = function(self, give) self.init = give end\n}\n"],
    ["a function on another kind", "define flag {\n  init = false\n}\nfunction flag:_reset(give)\n  self.init = give\nend\n"],
    ["a table in a store", "store states = { { init = false } }\nfunction _go(give)\n  states[1].init = give\nend\n"],
  ])("an init written on %s does not matter", async (_, text) => {
    expect(await others(text)).toEqual([unknown("shrap", "item", "`sharp`"), unused("5")]);
  });

  test("another kind's init does not matter", async () => {
    expect(await others("define tool {\n  length = 1\n  init = function(self, _a) self.length = 2 end\n}\n")).toEqual([unknown("shrap", "item", "`sharp`"), unused("5")]);
  });
});

test("a value read from a store says what a define says (I-4448)", async () => {
  const text = 'store word = "a"\ndefine item {\n  sharp = 1\n}\ndefine item.sword {\n  sharp = word\n}\n' + inScene("& local _made = new item { sharp = word }", "Made.");
  expect(await reports(text)).toEqual([wrong("word", "number", "string"), wrong("word", "number", "string")]);
});

test("a suggested name is offered as a fix only where it can replace the name (I-4448)", async () => {
  const text = ITEM + inScene("& local _made = new item.sword { shrap = 1, lenght = 2 }", "Made.");
  const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
  const found = (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => code === "CannotExtendTable");
  expect(found.map(({ message, data }) => [message, closeMatchOf(data)?.match])).toEqual([
    ["Cannot add property `shrap` to item `sword`. Did you mean `sharp`?", "sharp"],
    ["Cannot add property `lenght` to item `sword`. Did you mean `grip.length`?", undefined],
  ]);
});

test("messages follow lines added above a definition's function (I-4448)", async () => {
  const session = livingSession({
    [MAIN]: ITEM + lines("define hero {", "  forge = function()", '    return new item { sharp = "a", shrap = 2 }', "  end", "}") + SCENE,
  });
  const found = [wrong('"a"', "number", "string"), unknown("shrap", "item", "`sharp`")];
  expect((await session.step()).found).toEqual(found);
  session.edit(MAIN, "define hero {", "define tool {\n  length = 1\n}\ndefine hero {");
  expect((await session.step()).found).toEqual(found);
});

test("nocheck says nothing", async () => {
  expect(await reports(lines("---", "typecheck: nocheck", "---") + ITEM + inScene('& local _made = new item({ sharp = "a", shrap = 2 }, 5)', show))).toEqual([]);
});

test("an edit gives the messages of a fresh compile (I-4448)", async () => {
  const session = livingSession({
    [MAIN]: inScene('& local _made = new item({ sharp = "a", shrap = 2 }, 5)', "Sharp {_made.sharp}."),
    [OTHER]: lines("define item {", "  sharp = 1", "}"),
  });
  const found = [wrong('"a"', "number", "string"), unknown("shrap", "item", "`sharp`"), unused("5")].sort();
  const step = async () => (await session.step()).found.sort();
  expect(await step()).toEqual(found);
  session.edit(OTHER, "  sharp = 1\n", "  sharp = 1\n  init = function(self, _a, _b) self.sharp = 2 end\n");
  expect(await step()).toEqual([]);
  session.edit(OTHER, "  init = function(self, _a, _b) self.sharp = 2 end\n", "");
  expect(await step()).toEqual(found);
  session.edit(OTHER, "sharp = 1", 'sharp = "b"');
  expect(await step()).toEqual(found.slice(1));
  session.edit(MAIN, "  Sharp {", "  Now.\n  Sharp {");
  expect(await step()).toEqual(found.slice(1));
});
