import { describe, expect, test } from "vitest";
import { continueBeats, makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const lines = (...rows: string[]): string => `${rows.join("\n")}\n`;

const play = (definitions: readonly string[], body: readonly string[], context: RecordingContext): string[] => {
  const source = lines(...definitions, "scene start", ...body.map((line) => `  ${line}`), "end");
  const { story, errorMessages, warningMessages } = makeRuntimeStoryFromSource(source, context);
  const redefined = warningMessages.filter((message) => message.includes("redefined-builtin"));
  expect(redefined).toHaveLength(source.split("define style {").length - 1);
  const errors = [...errorMessages];
  story.onError = (message: string) => errors.push(message);
  const texts = continueBeats(story).map(({ text }) => text.trim());
  expect(errors).toEqual([]);
  return texts;
};

const ITEM = lines(
  "define item {",
  "  sharp = 1",
  "  stats {",
  "    strength = 3",
  "    luck = 5",
  "    deep { one = 1, two = 2 }",
  "    marks = { 7, 8 }",
  "  }",
  "}",
);

const AXE = "{item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.deep.one} {item.axe.stats.deep.two} {#item.axe.stats.marks}";

const axe = (...fields: string[]) => lines("define item.axe {", ...fields.map((field) => `  ${field}`), "}");

describe("a block that a definition writes in part", () => {
  test.for<[string, string[], string]>([
    ["reads the kind's other fields", [ITEM, axe("stats { strength = 4 }")], "4 5 1 2 2"],
    ["reads them when it is written as a table", [ITEM, axe("stats = { strength = 4 }")], "4 5 1 2 2"],
    ["reads them in a block of a block", [ITEM, axe("stats { deep { one = 9 } }")], "3 5 9 2 2"],
    ["reads all of them when it is empty", [ITEM, axe("stats { }")], "3 5 1 2 2"],
    ["replaces a list whole", [ITEM, axe("stats { marks = { 9 } }")], "3 5 1 2 1"],
    ["reads them when the kind is written below", [axe("stats { strength = 4 }"), ITEM], "4 5 1 2 2"],
    ["reads the parent's before the kind's", [ITEM, "define item.big { stats { luck = 50, deep { one = 10 } } }", "define item.axe as big { stats { strength = 4 } }"], "4 50 10 2 2"],
    ["reads the parent's when the parent is written below", ["define item.axe as big { stats { strength = 4 } }", "define item.big { stats { luck = 50, deep { one = 10 } } }", ITEM], "4 50 10 2 2"],
    ["keeps what an override does not list", [ITEM, axe("stats { luck = 6 }"), "override item.axe { stats { strength = 4 } }"], "4 6 1 2 2"],
    ["reads them after an override adds the block", [ITEM, axe("sharp = 2"), "override item.axe { stats { strength = 4 } }"], "4 5 1 2 2"],
    ["reads the kind's again after a replace", [ITEM, axe("stats { luck = 6 }"), "replace item.axe { stats { strength = 4, deep = { one = 9 } } }"], "4 5 9 2 2"],
    ["reads what an override gives the kind", [ITEM, axe("stats { strength = 4 }"), "override item { stats { luck = 60 } }"], "4 60 1 2 2"],
  ])("%s", ([, definitions, shown], context) => {
    expect(play(definitions, [AXE], context)).toEqual([shown]);
  });

  test("lists every field and shows no metatable", (context) => {
    const definitions = ["function _names(t)", "  local names = {}", "  for name in pairs(t) do", "    table.insert(names, name)", "  end", "  table.sort(names)", "  return table.concat(names, ' ')", "end", ITEM, axe("stats { strength = 4 }")];
    expect(play(definitions, ["{_names(item.axe.stats)}, {_names(item.axe.stats.deep)}, {rawget(item.axe.stats, 'luck')}, {getmetatable(item.axe.stats) == nil}"], context)).toEqual(["deep luck marks strength, one two, 5, true"]);
  });

  test("with numbered items is as long as its own and the kind's items together", (context) => {
    const kind = lines("define item {", "  stats = { 7, 8, strength = 3 }", "}");
    const lengths = "{#item.axe.stats} {table.getn(item.axe.stats)} {rawlen(item.axe.stats)} {select('#', table.unpack(item.axe.stats))}";
    const body = [
      lengths,
      "& table.insert(item.stats, 9)",
      lengths,
      "& table.insert(item.axe.stats, 10)",
      "{#item.axe.stats} {item.axe.stats[4]} {#item.stats}",
      "& local gone = table.remove(item.axe.stats)",
      "{gone} {#item.axe.stats} {table.concat(item.axe.stats, '-')}",
      "& table.sort(item.axe.stats, function(a, b) return a > b end)",
      "{table.concat(item.axe.stats, '-')} {table.concat(item.stats, '-')}",
    ];
    expect(play([kind, axe("stats = { strength = 4 }")], body, context)).toEqual(["2 2 2 2", "3 3 3 3", "4 10 3", "10 3 7-8-9", "9-8-7 7-8-9"]);
  });

  test("has every field and item in a table's methods", (context) => {
    const kind = "define item { stats = { 7, 8, strength = 3, luck = 5 } }";
    const body = [
      "{item.axe.stats:len()} {item.axe.stats:keys():len()} {item.axe.stats:values():len()} {item.axe.stats:pairs():len()} {item.axe.stats:at(1)} {item.axe.stats:max()} {item.axe.stats:find(8)} {item.axe.stats:concat('-')}",
      "{item.axe.stats:clone().luck} {item.axe.stats:reverse():concat('-')} {item.axe.stats:reverse().luck} {item.axe.stats:sub(2):concat('-')} {item.axe.stats:insert(9):concat('-')} {item.axe.stats:union({ 1 }):concat('-')} {item.axe.stats:some({ 8 })}",
      "& local sorted = ({ item.axe.stats, item.bow.stats }):sortby('luck')",
      "{sorted[1].strength} {sorted[2].strength}",
    ];
    expect(play([kind, axe("stats { strength = 4 }"), "define item.bow { stats { strength = 9, luck = 1 } }"], body, context)).toEqual(["4 4 4 4 7 8 2 7-8", "5 8-7 5 8 7-8-9 7-8-1 true", "9 4"]);
  });

  test("keeps every field when setmetatable gives it a metatable", (context) => {
    const body = ["& local given = setmetatable(item.axe.stats, { __index = { extra = 6 } })", "{given == item.axe.stats} {item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.extra}", "& item.stats.luck = 50", "{item.axe.stats.luck}"];
    expect(play([ITEM, axe("stats { strength = 4 }")], body, context)).toEqual(["true 4 5 6", "5"]);
  });

  test("keeps every field of the blocks in it when setmetatable gives it a metatable", (context) => {
    const kind = "define item { stats { luck = 5, deep { two = 2, far { three = 3, by = place.town } } } }";
    const place = ["define place { size = 1, far = 8 }", "define place.town { size = 2 }"];
    const shown = "{item.axe.stats.luck} {item.axe.stats.deep.one} {item.axe.stats.deep.two} {item.axe.stats.deep.far.three} {item.axe.stats.deep.far.by.size} {item.axe.stats.deep.far.by.far} {item.axe.stats.deep.far.by['$name']} {item.axe.stats.extra}";
    const body = [shown, "& setmetatable(item.axe.stats, { __index = { extra = 6, deep = { nope = 1 } } })", shown, "& setmetatable(item.axe.stats, nil)", shown, "{item.axe.stats.deep.nope}"];
    expect(play([...place, kind, axe("stats { deep { one = 1, far { by { size = 7 } } } }")], body, context)).toEqual(["5 1 2 3 7 8 town nil", "5 1 2 3 7 8 town 6", "5 1 2 3 7 8 town nil", "nil"]);
  });

  test("asks the function that setmetatable gave the kind's block for a field that neither has", (context) => {
    const body = [
      "& setmetatable(item.stats, { __index = function(t, key) return t.strength .. key end })",
      "{item.axe.stats.extra} {item.axe.stats.luck}",
      "& local given = item.axe.stats",
      "{given.extra} {rawget(given, 'extra')} {string.gsub('extra luck', '%a+', given)}",
    ];
    expect(play([ITEM, axe("stats { strength = 4 }")], body, context)).toEqual(["3extra 5", "3extra nil 3extra 5"]);
  });

  test("stays the definition's block when setmetatable is given nil", (context) => {
    expect(play([ITEM, axe("stats { strength = 4 }")], ["& setmetatable(item.axe.stats, nil)", "& item.stats.luck = 50", AXE], context)).toEqual(["4 50 1 2 2"]);
  });

  test("is another table than the kind's, and a write to it changes it alone", (context) => {
    const body = ["& item.axe.stats.luck = 50", "& item.axe.stats.deep.one = 10", "{item.axe.stats.luck} {item.axe.stats.deep.one} {item.stats.luck} {item.stats.deep.one} {item.bow.stats.luck}"];
    expect(play([ITEM, axe("stats { strength = 4, deep { two = 20 } }"), "define item.bow { }"], body, context)).toEqual(["50 10 5 1 5"]);
  });

  test("reads the kind's field after the scene changes it", (context) => {
    const body = [AXE, "& item.stats.luck = 99", AXE, "& item.stats = { luck = 77, deep = { two = 22 }, marks = { 1 } }", "{item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.deep.one} {item.axe.stats.deep.two} {#item.axe.stats.marks}"];
    expect(play([ITEM, axe("stats { strength = 4 }")], body, context)).toEqual(["4 5 1 2 2", "4 99 1 2 2", "4 77 nil 22 1"]);
  });

  test("of a stored property keeps the fields it started with", (context) => {
    const kind = lines("define item {", "  store stats = { strength = 3, luck = 5, deep = { one = 1, two = 2 } }", "}");
    const body = ["& item.stats.luck = 99", "& item.stats.deep.one = 9", "{item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.deep.one}"];
    expect(play([kind, axe("stats { strength = 4 }")], body, context)).toEqual(["4 5 1"]);
  });

  test("is replaced whole by an assignment", (context) => {
    expect(play([ITEM, axe("stats { strength = 4 }")], ["& item.axe.stats = { strength = 1 }", "{item.axe.stats.strength} {item.axe.stats.luck}"], context)).toEqual(["1 nil"]);
  });

  test("that new is given reads the kind's other fields", (context) => {
    const body = ["& local made = new item { stats = { strength = 4, deep = { one = 9 } } }", "{made.stats.strength} {made.stats.luck} {made.stats.deep.one} {made.stats.deep.two}", "& made.stats.luck = 50", "{made.stats.luck} {item.stats.luck}"];
    expect(play([ITEM], body, context)).toEqual(["4 5 9 2", "50 5"]);
  });
});

describe("a block that reads a local of the function around its definition", () => {
  const KIND = "define item { stats { strength = 3, luck = 5, deep { one = 1, two = 2 } } }";
  const SHOWN = "{item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.deep.one} {item.axe.stats.deep.two}";
  const made = (field: string) => lines("function make(s)", "  local key = 'stats'", `  define item.axe { ${field} }`, "end");

  test.for<[string, string, string]>([
    ["has the kind's other fields", "stats { strength = s }", "4 5 1 2"],
    ["has them in a block of the block", "stats { luck = 6, deep { two = s } }", "3 6 1 4"],
    ["has them when its name is computed", "[key] = { strength = s }", "4 5 1 2"],
  ])("%s", ([, field, shown], context) => {
    expect(play([KIND, made(field)], ["& make(4)", SHOWN], context)).toEqual([shown]);
  });

  test("reads the kind's later fields, and is written anew when the function runs again", (context) => {
    const body = ["& make(4)", "& item.stats.luck = 50", SHOWN, "& item.axe.stats.luck = 1", "& make(7)", SHOWN, "{item.stats.strength}"];
    expect(play([KIND, made("stats { strength = s }")], body, context)).toEqual(["4 50 1 2", "7 50 1 2", "3"]);
  });

  test("replaces the kind's list whole", (context) => {
    const kind = "define item { marks = { 7, 8, 9 } }";
    expect(play([kind, made("marks = { s }")], ["& make(4)", "{#item.axe.marks} {item.axe.marks[1]}"], context)).toEqual(["1 4"]);
  });

  test("is the held definition with its changes", (context) => {
    const definitions = ["define weapon { power = 1, speed = 5 }", "define weapon.axe { power = 4 }", "define item { store held = weapon.axe }", made("held { power = s }")];
    expect(play(definitions, ["& make(9)", "{item.axe.held.power} {item.axe.held.speed} {item.axe.held['$name']} {weapon.axe.power}"], context)).toEqual(["9 5 axe 4"]);
  });
});

describe.each([
  ["an empty block", "log = {}", "nil"],
  ["a filled block", "log = { old = 2 }", "nil"],
])("a table from a variable, where the kind has %s", (_name, log, old) => {
  const KIND = `define quest { ${log} }`;
  const SHARED = "store shared = { gold = 1 }";
  const shown = (quest: string) => [`{${quest}.log.gold} {${quest}.log == shared} {${quest}.log.old}`, "& shared.gold = 5", `{${quest}.log.gold} {${quest}.log == shared}`];

  test.for<[string, string[], string[], string]>([
    ["that a definition writes", ["define quest.main { log = shared }"], [], "quest.main"],
    ["that an override gives a definition with no block of its own", ["define quest.main { }", "override quest.main { log = shared }"], [], "quest.main"],
    ["that a replace gives", ["define quest.main { log = { new = 3 } }", "replace quest.main { log = shared }"], [], "quest.main"],
    ["in the table that new is given", [], ["& local made = new quest { log = shared }"], "made"],
    ["in a table that new is given by its name", ["store given = { log = shared }"], ["& local made = new quest(given)"], "made"],
  ])("%s is that table", ([, definitions, body, quest], context) => {
    expect(play([SHARED, KIND, ...definitions], [...body, ...shown(quest)], context)).toEqual([`1 true ${old}`, "5 true"]);
  });

  test("in a block, or in a block of a held definition, is that table", (context) => {
    const definitions = [SHARED, `define quest { inner { ${log} }, by = place.town }`, `define place { ${log} }`, "define place.town { }", "define quest.main { inner { log = shared }, by { log = shared } }"];
    expect(play(definitions, ["{quest.main.inner.log == shared} {quest.main.by.log == shared} {quest.main.by.log.old}"], context)).toEqual([`true true ${old}`]);
  });
});

describe("a table that is not written in place", () => {
  test("is as the function returned it", (context) => {
    const definitions = ["function _make()", "  return { strength = 7 }", "end", ITEM];
    expect(play(definitions, ["& local made = new item { stats = _make() }", "{made.stats.strength} {made.stats.luck}"], context)).toEqual(["7 nil"]);
  });

  test.for<[string, string[], string]>([
    ["in a list in a block", ["define item.axe { outer { items = { { strength = 4 } } } }"], "item.axe.outer.items[1]"],
    ["in a list that a held definition is given", ["define weapon { power = 1 }", "define weapon.axe { }", "define soldier { store held = weapon.axe }", "define soldier.kim { held { items = { { strength = 4 } } } }"], "soldier.kim.held.items[1]"],
    ["under a name with two leading underscores", ["define item.axe { outer { __own = { strength = 4 } } }"], "item.axe.outer['__own']"],
  ])("%s is that table in another definition and in the table that new is given", ([, definitions, table], context) => {
    const body = [`{item.bow.stats == ${table}} {item.bow.stats.strength} {item.bow.stats.luck}`, `& local made = new item { stats = ${table} }`, `{made.stats == ${table}} {made.stats.luck}`];
    expect(play([ITEM, ...definitions, `store given = ${table}`, "define item.bow { stats = given }"], body, context)).toEqual(["true 4 nil", "true nil"]);
  });

  test("is the block of the other definition", (context) => {
    const definitions = [ITEM, axe("stats { strength = 4 }"), "define item.bow { stats = item.axe.stats }"];
    expect(play(definitions, ["& item.axe.stats.luck = 6", "{item.bow.stats == item.axe.stats} {item.bow.stats.strength} {item.bow.stats.luck}"], context)).toEqual(["true 4 6"]);
  });

  test("is merged in a copy when an override gives it to a definition with a block of its own", (context) => {
    const definitions = ["store mine = { strength = 1, extra = 2 }", ITEM, axe("stats { luck = 8 }"), "override item.axe { stats = mine }"];
    const body = ["{item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.extra} {item.axe.stats.deep.two} {item.axe.stats == mine}", "& item.axe.stats.extra = 9", "{mine.extra} {mine.luck}"];
    expect(play(definitions, body, context)).toEqual(["1 8 2 2 false", "2 nil"]);
  });

  test("is copied with what an override lists, and without the kind's fields", (context) => {
    const definitions = ["store mine = { strength = 1, extra = 2 }", ITEM, axe("stats = mine"), "override item.axe { stats { strength = 4 } }"];
    expect(play(definitions, ["{item.axe.stats.strength} {item.axe.stats.extra} {item.axe.stats.luck} {mine.strength}"], context)).toEqual(["4 2 nil 1"]);
  });
});

const WEAPONS = lines("define weapon {", "  power = 1", "  speed = 5", "  edge { width = 1, length = 8 }", "}", "define weapon.axe { power = 4, edge { width = 2 } }", "define weapon.bow { power = 29, speed = 7 }");

const KIM = "{soldier.kim.held.power} {soldier.kim.held.speed} {soldier.kim.held.edge.width} {soldier.kim.held.edge.length} {soldier.kim.held['$type']}.{soldier.kim.held['$name']} {soldier.kim.held == weapon.axe}";

describe("a block for a property that holds a definition", () => {
  test.for<[string, string[], string]>([
    ["in an override", ["define soldier { held = weapon.axe }", "define soldier.kim { }", "override soldier.kim { held { power = 9 } }"], "9 5 2 8 weapon.axe false"],
    ["in a definition", ["define soldier { held = weapon.axe }", "define soldier.kim { held { power = 9 } }"], "9 5 2 8 weapon.axe false"],
    ["in a definition above its kind", ["define soldier.kim { held { edge { length = 9 } } }", "define soldier { held = weapon.axe }"], "4 5 2 9 weapon.axe false"],
    ["in a definition of a stored property", ["define soldier.kim { held { edge { length = 9 } } }", "define soldier { store held = weapon.axe }"], "4 5 2 9 weapon.axe false"],
    ["over a parent's", ["define soldier { held = weapon.axe }", "define soldier.max { held { power = 9 } }", "define soldier.kim as max { held { edge { length = 9 } } }"], "9 5 2 9 weapon.axe false"],
    ["over a parent's of a stored property", ["define soldier { store held = weapon.axe }", "define soldier.max { held { power = 9 } }", "define soldier.kim as max { held { edge { length = 9 } } }"], "9 5 2 9 weapon.axe false"],
  ])("%s gives the definition's other fields and its name", ([, definitions, shown], context) => {
    expect(play([WEAPONS, ...definitions], [KIM, "{weapon.axe.power} {weapon.axe.edge.length}"], context)).toEqual([shown, "4 8"]);
  });

  test.for<[string, string[], string]>([
    ["the one that the kind holds now", ["define soldier { held = weapon.axe }", "define soldier.kim { held { power = 9 } }"], "9 7 1 8 weapon.bow false"],
    ["the one that it started with when the property is stored", ["define soldier { store held = weapon.axe }", "define soldier.kim { held { power = 9 } }"], "9 5 2 8 weapon.axe false"],
    ["its own when an override changed it", ["define soldier { held = weapon.bow }", "define soldier.kim { held = weapon.axe }", "override soldier.kim { held { power = 9 } }"], "9 5 2 8 weapon.axe false"],
  ])("reads %s", ([, definitions, shown], context) => {
    expect(play([WEAPONS, ...definitions], ["& soldier.held = weapon.bow", KIM], context)).toEqual([shown]);
  });

  test.for<[string, string[], string, string]>([
    [
      "a stored block that inherits a parent's changes, whatever is written first",
      [
        "define weapon { power = 2, marks = { 3, 4 }, stats { a = 1, b = 4 } }",
        "define weapon.axe { speed = 5 }",
        "define weapon.bow as axe { stats { a = 31, deep { y = 32 } } }",
        "define soldier { store gear = { main = weapon.bow, n = 16 } }",
        "define soldier.kim { gear = { main = { power = 22, stats = { b = 23, deep = { x = 24 } } } } }",
        "define soldier.max as kim { gear { main { speed = 17 } } }",
      ],
      "{soldier.max.gear.main.power} {soldier.max.gear.main.speed} {soldier.max.gear.main.stats.a} {soldier.max.gear.main.stats.b} {soldier.max.gear.main.stats.deep.x} {soldier.max.gear.main.stats.deep.y} {soldier.max.gear.n}",
      "22 17 31 23 24 32 16",
    ],
    [
      "a list in a parent's block, whatever is written first",
      [
        "define weapon { power = 2, stats = { a = 4, marks = { 5, 6 } } }",
        "define weapon.cut { }",
        "define soldier { store held = weapon.cut }",
        "define soldier.kim { held = { speed = 20, stats = { marks = { 21 } } } }",
        "define soldier.max as kim { held = { marks = { 23, 24 } } }",
      ],
      "{soldier.max.held.stats.a} {#soldier.max.held.stats.marks} {#soldier.max.held.marks} {soldier.max.held.speed} {soldier.max.held.power}",
      "4 1 2 20 2",
    ],
  ])("reads %s", ([, definitions, read, shown], context) => {
    for (const order of [definitions, [...definitions].reverse()]) expect(play(order, [read], context)).toEqual([shown]);
  });
});

describe("a table from a variable that an override gives to a block of a held definition", () => {
  const MINE = "store mine = { width = 99 }";
  const EDGE = "{soldier.kim.held.edge == mine} {soldier.kim.held.edge.width} {soldier.kim.held.edge.length} {soldier.kim.held['$name']}";
  const OF_KIM = "override soldier.kim { held { edge = mine } }";
  const OF_KIND = "override soldier { held { edge = mine } }";

  test.for<[string, string[], string]>([
    ["is merged in a copy when that definition has the block", ["define soldier { held = weapon.bow }", "define soldier.kim { held = weapon.axe }", OF_KIM], "false 99 8 axe"],
    ["is merged in a copy when the kind's has the block", ["define soldier { held = weapon.axe }", "define soldier.kim { }", OF_KIND], "false 99 8 axe"],
    ["is merged in a copy when another override changed that definition", ["define soldier { held = weapon.bow }", "define soldier.kim { held = weapon.axe }", "override soldier.kim { held { power = 9 } }", OF_KIM], "false 99 8 axe"],
    ["is that table when only the kind of that definition has the block", ["define soldier { held = weapon.axe }", "define soldier.kim { held = weapon.bow }", OF_KIM], "true 99 nil bow"],
    ["is that table when the kind's has no block", ["define soldier { held = weapon.bow }", "define soldier.kim { }", OF_KIND], "true 99 nil bow"],
    ["is that table when another override changed a definition with no block", ["define soldier { held = weapon.bow }", "define soldier.kim { }", "override soldier { held { power = 9 } }", OF_KIND], "true 99 nil bow"],
    ["is copied without the kind's fields when a later override writes the block", ["define soldier { held = weapon.bow }", "define soldier.kim { }", OF_KIND, "override soldier { held { edge { height = 7 } } }"], "false 99 nil bow"],
  ])("%s", ([, definitions, shown], context) => {
    expect(play([MINE, WEAPONS, ...definitions], [EDGE, "{weapon.edge.width} {mine.length}"], context)).toEqual([shown, "1 nil"]);
  });
});

describe("a block for a held definition that another definition is given", () => {
  const READ = "{knight.kim.held == soldier.max.held} {knight.kim.held['$name']} {knight.kim.held.power} {knight.kim.held.speed} {knight.kim.held.edge.width}";
  const of = (store: string) => [WEAPONS, `define soldier { ${store}held = weapon.axe }`, "define soldier.max { held { power = 7 } }", `define knight { ${store}held = weapon.bow }`, "define knight.kim { held = soldier.max.held }"];

  test.for<[string, string[], string]>([
    ["is that very block", of(""), "true axe 7 5 2"],
    ["is that very block when both properties are stored", of("store "), "true axe 7 5 2"],
    ["is that very block when the kinds come last", [2, 4, 3, 1, 0].map((at) => of("store ")[at]!), "true axe 7 5 2"],
    ["is that very block when its kind holds another definition later", [...of("store "), "override soldier { held = weapon.bow }"], "true bow 7 7 1"],
    ["is that very block when its kind's own is changed later", [...of("store "), "override soldier { held { speed = 6, edge { width = 3 } } }"], "true axe 7 6 3"],
    ["is that very block after an override of another property", [...of("store "), "override knight.kim { rank = 2 }"], "true axe 7 5 2"],
    ["is changed in a copy by an override that writes into it", [...of("store "), "override knight.kim { held { speed = 9 } }"], "false axe 7 9 2"],
    ["is that very block after a replace of the definition that writes it", [...of("store "), "replace soldier.max { held { power = 8 } }"], "true axe 8 5 2"],
  ])("%s", ([, definitions, shown], context) => {
    expect(play(definitions, [READ, "{weapon.axe.speed} {weapon.axe.power}"], context)).toEqual([shown, "5 4"]);
  });

  test.for<[string, number[]]>([
    ["the kinds come first", [0, 1, 2, 3, 4]],
    ["the kinds come last", [3, 4, 2, 1, 0]],
    ["its kind comes last", [0, 1, 3, 4, 2]],
    ["the kind of the held definition comes last", [2, 3, 4, 1, 0]],
    ["the held definitions come between", [3, 4, 0, 2, 1]],
  ])("is one table with the block inside it when %s", ([, order], context) => {
    const definitions = [
      "define stone { }\ndefine stone.ruby { cut = 1, hue = 3 }",
      "define weapon { power = 1, store gem = stone.ruby, store edge { width = 1, height = 6 } }\ndefine weapon.axe { power = 4 }",
      "define soldier { store held = weapon.axe }",
      "define soldier.max { held { gem { cut = 7 }, edge { width = 9 } } }",
      "define knight { }\ndefine knight.kim { gem = soldier.max.held.gem, edge = soldier.max.held.edge }",
    ];
    const body = [
      "{knight.kim.gem == soldier.max.held.gem} {knight.kim.gem.cut} {knight.kim.gem.hue} {knight.kim.edge == soldier.max.held.edge} {knight.kim.edge.width} {knight.kim.edge.height}",
      "& knight.kim.gem.hue = 50",
      "& soldier.max.held.edge.height = 60",
      "{soldier.max.held.gem.hue} {stone.ruby.hue} {knight.kim.edge.height} {weapon.edge.height}",
    ];
    expect(play(order.map((at) => definitions[at]!), body, context)).toEqual(["true 7 3 true 9 6", "50 3 60 6"]);
  });

  const STONES = "define stone { }\ndefine stone.ruby { cut = 1, hue = 3 }\ndefine stone.sapphire { cut = 2, hue = 4 }";
  const GEMS = "define weapon { power = 1, store gem = stone.ruby }\ndefine weapon.axe { power = 4 }";
  const HOLDS = "define soldier { store held = weapon.axe }";
  const CAPTAIN = "define soldier.captain { held { gem = stone.sapphire } }";
  const MAX = "define soldier.max as captain { held { gem { cut = 7 } } }";
  const KIM = "define knight { }\ndefine knight.kim { gem = soldier.max.held.gem, held = soldier.max.held }";

  test.for<[string, string[]]>([
    ["the parent gives before", [STONES, GEMS, HOLDS, CAPTAIN, MAX, KIM]],
    ["the parent gives after", [STONES, GEMS, HOLDS, MAX, KIM, CAPTAIN]],
    ["the parent gives, with the kinds last", [HOLDS, CAPTAIN, MAX, KIM, GEMS, STONES]],
    ["an override gives the kind, with the kinds last", [HOLDS, "override soldier { held { gem = stone.sapphire } }", "define soldier.captain { }", MAX, KIM, GEMS, STONES]],
    ["a parent gives that a replace leaves without a store", [HOLDS.replace("store ", ""), MAX, KIM, "define soldier.captain { store held { gem = stone.ruby } }", "replace soldier.captain { held { gem = stone.sapphire } }", GEMS, STONES]],
  ])("is one table with a block for the other definition that %s", ([, definitions], context) => {
    const body = [
      "{knight.kim.gem == soldier.max.held.gem} {knight.kim.held == soldier.max.held} {knight.kim.gem['$name']} {knight.kim.gem.cut} {knight.kim.gem.hue}",
      "& knight.kim.gem.hue = 50",
      "& soldier.max.held.gem.cut = 60",
      "{soldier.max.held.gem.hue} {knight.kim.gem.cut} {stone.sapphire.hue}",
    ];
    expect(play(definitions, body, context)).toEqual(["true true sapphire 7 4", "50 60 4"]);
  });

  test("keeps its name and is not filled in a property whose kind writes a block", (context) => {
    const definitions = [WEAPONS, "define soldier { store held = weapon.axe }", "define soldier.max { held { power = 7 } }", ITEM, axe("stats = soldier.max.held")];
    expect(play(definitions, ["{item.axe.stats == soldier.max.held} {item.axe.stats['$name']} {item.axe.stats.power} {item.axe.stats.luck}"], context)).toEqual(["true axe 7 nil"]);
  });
});

describe("a block for a held definition whose parent is replaced", () => {
  test.for<[string, string, string, string]>([
    ["follows the parent when the replace takes store away", "store held = weapon.axe", "held = weapon.axe", "bow 7 7"],
    ["keeps its definition when the replace adds store", "held = weapon.axe", "store held = weapon.axe", "axe 7 5"],
  ])("%s", ([, before, after, shown], context) => {
    const definitions = [WEAPONS, "define soldier { }", `define soldier.parent { ${before} }`, "define soldier.max as parent { held { power = 7 } }", `replace soldier.parent { ${after} }`];
    expect(play(definitions, ["& soldier.parent.held = weapon.bow", "{soldier.max.held['$name']} {soldier.max.held.power} {soldier.max.held.speed}"], context)).toEqual([shown]);
  });
});

describe("a list of blocks", () => {
  test.for<[string, string[]]>([
    ["a held definition", ["define soldier { held = weapon.axe }", "define soldier.kim { held { power = 7 } }", "define soldier.max { held { power = 3 } }"]],
    ["a stored held definition", ["define soldier { store held = weapon.axe }", "define soldier.kim { held { power = 7 } }", "define soldier.max { held { power = 3 } }"]],
    ["a held definition that overrides write", ["define soldier { held = weapon.bow }", "define soldier.kim { held = weapon.axe }", "define soldier.max { held = weapon.bow }", "override soldier.kim { held { power = 7 } }", "override soldier.max { held { power = 3 } }"]],
  ])("over %s is sorted by a field that they do not write", ([, definitions], context) => {
    const body = ["& weapon.axe.speed = 6", "& local sorted = ({ soldier.kim.held, soldier.max.held }):sortby('speed')", "{sorted[1].speed <= sorted[2].speed} {sorted[1].power + sorted[2].power}"];
    expect(play([WEAPONS, ...definitions], body, context)).toEqual(["true 10"]);
  });

  test("is joined with every field of each block, as plain tables are", (context) => {
    const definitions = [
      "define item { stats { strength = 3, luck = 5, deep { a = 1, b = 2 } } }",
      "define item.big { stats { deep { a = 10 } } }",
      "define item.axe as big { stats { strength = 4 } }",
      "store plain = { strength = 4, luck = 5, deep = { a = 10, b = 2 } }",
      WEAPONS,
      "define soldier { store held = weapon.axe }",
      "define soldier.kim { held { power = 9 } }",
    ];
    const body = ["{({ item.axe.stats }):concat(',') == ({ plain }):concat(',')} {({ item.axe.stats, 7 }):concat(' and ')}", "{({ soldier.kim.held }):concat(',')}", "{({ weapon.bow }):concat(',')}"];
    expect(play(definitions, body, context)).toEqual(["true {strength = 4, luck = 5, deep = {a = 10, b = 2}} and 7", "{power = 9, speed = 5, edge = {width = 2, length = 8}}", "{power = 29, speed = 7}"]);
  });

  test.for<[string, string[], string]>([
    ["a held definition that names its holder", ["define weapon { power = 1 }", "define weapon.axe { owner = soldier.kim }", "define soldier { held = weapon.axe }", "define soldier.kim { held { power = 9 } }"], "{power = 9, owner = {held = {...}}}"],
    ["a stored held definition that names its holder", ["define weapon { power = 1 }", "define weapon.axe { owner = soldier.kim }", "define soldier { store held = weapon.axe }", "define soldier.kim { held { power = 9 } }"], "{power = 9, owner = {held = {...}}}"],
  ])("over %s is joined without an end", ([, definitions, shown], context) => {
    expect(play(definitions, ["{({ soldier.kim.held }):concat(',')}"], context)).toEqual([shown]);
  });

  test("that reach themselves through the kind is joined", (context) => {
    const definitions = ["define item { stats { luck = 5, me = 0 } }", "define item.axe { stats { strength = 4 } }"];
    const body = ["& item.stats.me = item.stats", "{({ item.axe.stats }):concat(',')}", "& item.stats.me = item.axe.stats", "{({ item.axe.stats }):concat(',')}"];
    expect(play(definitions, body, context)).toEqual(["{luck = 5, me = {luck = 5, me = {...}}, strength = 4}", "{luck = 5, me = {...}, strength = 4}"]);
  });
});

describe("a block over a held definition whose own block is a table from a variable", () => {
  test.for<[string, string[]]>([
    ["that an override writes", ["define soldier { held = weapon.bow }", "define soldier.kim { held = weapon.cut }", "override soldier.kim { held { edge { color = 'red' } } }"]],
    ["that an override gives the kind from another variable", ["store mine = { color = 'red' }", "define soldier { held = weapon.cut }", "define soldier.kim { }", "override soldier { held { edge = mine } }"]],
    ["that a definition writes", ["define soldier { held = weapon.cut }", "define soldier.kim { held { edge { color = 'red' } } }"]],
  ])("%s reads the other fields as they are now and never writes to that table", ([, definitions], context) => {
    const read = "{soldier.kim.held.edge.height} {soldier.kim.held.edge.color} {soldier.kim.held.edge.length} {soldier.kim.held.power}";
    const body = [read, "& other.height = 77", "& weapon.cut.power = 66", read, "& soldier.kim.held.edge.height = 1", "{soldier.kim.held.edge.height} {other.height} {other.color} {weapon.cut.edge == other}"];
    expect(play(["store other = { height = 5 }", WEAPONS, "define weapon.cut { edge = other }", ...definitions], body, context)).toEqual(["5 red nil 1", "77 red nil 66", "1 77 nil true"]);
  });
});

describe("a block of a style", () => {
  const STYLE = lines("store mine = { color = 'green' }", "store blue = 'blue'", "store thin = '1px'", "define style { hover { color = blue, opacity = 1, focus { color = thin } } }");
  const HOVER = "{style.card_like.hover == mine} {style.card_like.hover == style.hover} {style.card_like.hover.color} {style.card_like.hover.opacity}";
  const card = (block: string) => `define style.card_like { ${block} }`;
  const change = (block: string) => `override style.card_like { ${block} }`;

  test.for<[string, string[], string]>([
    ["is the table that a definition gives", [card("hover = mine")], "true false green nil"],
    ["is the table that an override gives to a definition with no block", [card("size = blue"), change("hover = mine")], "true false green nil"],
    ["is that table after an override of another property", [card("hover = mine"), change("size = blue")], "true false green nil"],
    ["is a copy without the kind's fields when an override writes into that table", [card("hover = mine"), change("hover { border = thin }")], "false false green nil"],
    ["is a copy without the kind's fields when an override writes constants into that table", [card("hover = mine"), change("hover { focus { size = 2 } }")], "false false green nil"],
    ["is a copy with the kind's fields over a block that the definition writes", [card("hover { border = thin }"), change("hover = mine")], "false false green 1"],
    ["reads the kind's fields when an override writes another part", [card("hover { border = thin }"), change("hover { color = thin }")], "false false 1px 1"],
    ["is the definition's own when an override writes it empty", [card("size = blue"), change("hover { }")], "false false blue 1"],
    ["is the definition's own when an override writes constants", [card("size = blue"), change("hover { color = 'red' }")], "false false blue 1"],
  ])("%s", ([, definitions, shown], context) => {
    expect(play([STYLE, ...definitions], [HOVER, "& style.card_like.hover.color = 'new'", "{style.hover.color}"], context)).toEqual([shown, "blue"]);
  });

  test("from another style stays that style's block after an override of another property", (context) => {
    const definitions = ["define style.other { hover { border = thin } }", card("hover = style.other.hover"), change("size = blue")];
    expect(play([STYLE, ...definitions], ["{style.card_like.hover == style.other.hover} {style.card_like.hover.border} {style.card_like.hover.color}"], context)).toEqual(["true 1px blue"]);
  });

  test.for<[string, string, string]>([
    ["an empty block", "hover { }", "false green nil nil 7"],
    ["the value that it has", "hover { color = green }", "false green nil nil 7"],
    ["a constant", "hover { opacity = 3 }", "false green nil nil 7"],
    ["an equal table from another variable", "hover = equal", "false green nil nil 7"],
    ["another field", "hover { border = thin }", "false green nil 1px 7"],
  ])("is a copy of a variable's table when an override writes %s", ([, block, shown], context) => {
    const definitions = ["store green = 'green'", "store given = setmetatable({ color = green }, { __index = { extra = 7 } })", "store equal = { color = green }", card("hover = given"), change(block)];
    const body = ["{style.card_like.hover == given} {style.card_like.hover.color} {style.card_like.hover.opacity} {style.card_like.hover.border} {style.card_like.hover.extra}", "& style.card_like.hover.color = 'new'", "{given.color} {equal.color} {style.card_like.hover.color}"];
    expect(play([STYLE, ...definitions], body, context)).toEqual([shown, "green green new"]);
  });

  test("in a block that an override writes empty is the definition's own", (context) => {
    const body = ["& style.card_like.hover.focus.color = 'new'", "{style.hover.focus.color} {style.card_like.hover.focus.color} {style.card_like.hover.color}"];
    expect(play([STYLE, card("size = blue"), change("hover { focus { } }")], body, context)).toEqual(["1px new blue"]);
  });

  test("that an override writes with constants alone puts no style into the story", (context) => {
    expect(play([STYLE, card("opacity = 3"), change("hover { color = 'red' }")], ["{style.card_like == nil}"], context)).toEqual(["true"]);
  });
});

describe("a call of a function that a block has from its kind", () => {
  const OLD = "act = function(self, n) return 'old' .. self.power .. n end";
  const NEW = "function(self, n) return 'new' .. self.power .. n end";
  const DEFINITIONS = [
    `define item { stats { luck = 5, ${OLD} } }`,
    "define item.axe { stats { power = 4 } }",
    `define weapon { power = 1, tool { power = 2, ${OLD} } }`,
    "define weapon.bow { power = 3 }",
    "define soldier { held = weapon.bow }",
    "define soldier.kim { held { tool { size = 1 } } }",
  ];

  test.for<[string, string, string, string, string]>([
    ["a field that the arguments write", "item.axe.stats", ".", `item.axe.stats.act = ${NEW}`, "old41 new42"],
    ["a field of a block that the arguments replace", "item.axe.stats", ".", `item.axe.stats = { power = 7, act = ${NEW} }`, "old41 new42"],
    ["a field that the arguments write in the kind", "item.axe.stats", ".", `item.stats.act = ${NEW}`, "old41 new42"],
    ["a method that the arguments write", "item.axe.stats", ":", `item.axe.stats.act = ${NEW}`, "new41 new42"],
    ["a method of a block that the arguments replace", "item.axe.stats", ":", `item.axe.stats = { power = 7, act = ${NEW} }`, "old41 new72"],
    ["a method that the arguments write in the kind", "item.axe.stats", ":", `item.stats.act = ${NEW}`, "new41 new42"],
    ["a field in a held definition's block", "soldier.kim.held.tool", ".", `soldier.kim.held.tool.act = ${NEW}`, "old21 new22"],
    ["a field that the arguments write in a held definition's kind", "soldier.kim.held.tool", ".", `weapon.tool.act = ${NEW}`, "old21 new22"],
    ["a method of a held definition's block that the arguments replace", "soldier.kim.held.tool", ":", `soldier.kim.held.tool = { power = 7, act = ${NEW} }`, "old21 new72"],
  ])("reads %s when Luau reads it", ([, block, mark, write, shown], context) => {
    const change = lines("function change()", `  ${write}`, "  return 1", "end");
    const call = (argument: string) => (mark === ":" ? `{${block}:act(${argument})}` : `{${block}.act(self, ${argument})}`);
    const body = [`& local self = ${block}`, `${call("change()")} ${call("2")}`];
    expect(play([...DEFINITIONS, change], body, context)).toEqual([shown]);
  });
});
