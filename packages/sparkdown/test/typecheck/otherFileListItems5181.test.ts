import { describe, expect, test, vi } from "vitest";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";
import { reportText } from "../reportText";

vi.setConfig({ testTimeout: 120000 });

const ITEM = "{ strength: number, luck: number }";
const LIST = `{ ${ITEM} }`;
const MINE = "store mine = { { strength = 1 } }";
const SCENE = inScene("Hi.");

const taking = (type: string) => lines("define item {", `  stats: ${type} = nil :: any`, "}", "define item.axe {", "  stats = mine", "}") + SCENE;
const grow = (...body: string[]) => lines("function grow(at: number, key)", ...body.map((line) => `  ${line}`), "end");

const places = async (type: string, other: string): Promise<string[]> => {
  const text = taking(type);
  const found = await reports(text, { [OTHER]: other });
  expect(await reports(STRICT + text, { [OTHER]: other })).toEqual(found);
  return found.map((report) => report.split(": ")[0]!);
};

const growing = (...body: string[]) => `${MINE}\n${grow(...body)}`;

describe("a list of tables from a store of another file, where a function of that file adds a field to an item (I-5181)", () => {
  test.each([
    ["by its number", growing("mine[1].FIELD = 1")],
    ["by a variable", growing("mine[at].FIELD = 1")],
    ["by the length of the list", growing("mine[#mine].FIELD = 1")],
    ["in a loop over `ipairs`", growing("for _, each in ipairs(mine) do each.FIELD = 1 end")],
    ["in a loop over `pairs`", growing("for _, each in pairs(mine) do each.FIELD = 1 end")],
    ["in a loop over the list", growing("for _, each in mine do each.FIELD = 1 end")],
    ["in a loop over `next`", growing("for _, each in next, mine do each.FIELD = 1 end")],
    ["in a loop over its numbers", growing("for i = 1, #mine do mine[i].FIELD = 1 end")],
    ["by a local that holds the item", growing("local held = mine[1]", "held.FIELD = 1")],
    ["by a local that holds the list", growing("local held = mine", "held[1].FIELD = 1")],
    ["by a local that an `or` gives the item", growing("local held = mine[at] or mine[1]", "held.FIELD = 1")],
    ["by a local that an `if` gives the item", growing("local held = if at == 1 then mine[1] else mine[2]", "held.FIELD = 1")],
    ["by a table that holds the item", growing("local held = { deep = mine[1] }", "held.deep.FIELD = 1")],
    ["by a table that holds the list", growing("local held = { deep = mine }", "held.deep[1].FIELD = 1")],
    ["by a table that is given the item later", growing("local held = {}", "held.deep = mine[1]", "held.deep.FIELD = 1")],
    ["by a list that the item is inserted in", growing("local all = {}", "for _, each in ipairs(mine) do table.insert(all, each) end", "for _, each in all do each.FIELD = 1 end")],
    ["by another store that holds the list", `${MINE}\nstore copy = { deep = mine }\n${grow("copy.deep[1].FIELD = 1")}`],
    ["by another store that holds the item", `${MINE}\nstore copy = mine[1]\n${grow("copy.FIELD = 1")}`],
    ["by the store that it starts with", `store first = { { strength = 1 } }\nstore mine = first\n${grow("first[1].FIELD = 1")}`],
    ["by the store that the item is", `store one = { strength = 1 }\nstore mine = { one }\n${grow("one.FIELD = 1")}`],
    ["by the list that a store is an item of", `store one = { strength = 1 }\nstore mine = { one }\n${grow("mine[1].FIELD = 1")}`],
    ["by `rawset`", growing('rawset(mine[1], "FIELD", 1)')],
    ["by what `setmetatable` gives back", growing("local held = setmetatable(mine[1], {})", "held.FIELD = 1")],
    ["by what `assert` gives back", growing("local held = assert(mine[1])", "held.FIELD = 1")],
    ["by what `table.unpack` gives back", growing("local held = table.unpack(mine)", "held.FIELD = 1")],
    ["in a function that is given the item", `${MINE}\nfunction fill(amount, each)\n  each.FIELD = amount\nend\n${grow("fill(1, mine[1])")}`],
    ["in a function that another one gives the item", `${MINE}\nfunction grow()\n  for _, each in ipairs(mine) do pass(each) end\nend\nfunction pass(each)\n  fill(each)\nend\nfunction fill(each)\n  each.FIELD = 1\nend\n`],
    ["in a local function that is given the list", growing("local function fill(list)", "  for _, each in ipairs(list) do each.FIELD = 1 end", "end", "fill(mine)")],
    ["in a function that calls itself", `${MINE}\nfunction fill(list, at)\n  list[at].FIELD = 1\n  if at > 1 then fill(list, at - 1) end\nend\n${grow("fill(mine, #mine)")}`],
    ["by the second thing that `table.unpack` gives back", growing("local first, second = table.unpack(mine)", "second.FIELD = 1")],
    ["by what `next` gives back", growing("local _, held = next(mine)", "held.FIELD = 1")],
    ["by the second thing that a function gives back", `${MINE}\nfunction found()\n  return 1, mine[1]\nend\n${grow("local _, held = found()", "held.FIELD = 1")}`],
    ["by what a function gives back", `${MINE}\nfunction first()\n  return mine[1]\nend\n${grow("first().FIELD = 1")}`],
    ["with a value that only the checker knows", growing("mine[1].FIELD = math.random(3)")],
    ["with a value made from the field itself", growing("mine[1].FIELD = (mine[1].FIELD or 0) + 1")],
    ["twice", growing("mine[1].FIELD = 1", "mine[1].FIELD = 2")],
    ["of a constant", `const mine = { { strength = 1 } }\n${grow("mine[1].FIELD = 1")}`],
    ["of a list with numbers as keys", `store mine = { [1] = { strength = 1 } }\n${grow("mine[1].FIELD = 1")}`],
    ["in a function of a store", `${MINE}\nstore tools = { grow = function() mine[1].FIELD = 1 end }\n`],
    ["in a function of a definition", `${MINE}\ndefine tool {\n  power = 1\n  function grow()\n    mine[1].FIELD = 1\n  end\n}\n`],
  ])("%s", async (_case, other) => {
    expect(await places(LIST, other.replaceAll("FIELD", "luck"))).toEqual([]);
    expect(await places(LIST, other.replaceAll("FIELD", "extra"))).toEqual(["mine"]);
  });

  test.each([
    ["a list in a table", `{ list: ${LIST} }`, "store mine = { list = { { strength = 1 } } }", "for _, each in ipairs(mine.list) do each.FIELD = 1 end"],
    ["a list in a list", `{ ${LIST} }`, "store mine = { { { strength = 1 } } }", "for _, row in ipairs(mine) do for _, each in ipairs(row) do each.FIELD = 1 end end"],
    ["a list in a list, by numbers", `{ ${LIST} }`, "store mine = { { { strength = 1 } } }", "mine[1][1].FIELD = 1"],
    ["a list that a function adds to", "{ { strength: number, luck: number, tags: { string } } }", 'store mine = { { strength = 1, tags = { "a" } } }', 'mine[at].tags[at] = "b"\n  mine[at].FIELD = 1'],
    ["a table by a key", `{ part: ${ITEM} }`, "store mine = { part = { strength = 1 } }", "mine[key].FIELD = 1"],
    ["a table by another store", ITEM, "store mine = { strength = 1 }\nstore copy = mine", "copy.FIELD = 1"],
    ["a table by a table that holds it", ITEM, "store mine = { strength = 1 }", "local held = { deep = mine }\n  held.deep.FIELD = 1"],
    ["a table by its name", ITEM, "store mine = { strength = 1 }", "mine.FIELD = 1"],
  ])("%s", async (_case, type, store, body) => {
    expect(await places(type, `${store}\n${grow(body.replaceAll("FIELD", "luck"))}`)).toEqual([]);
    expect(await places(type, `${store}\n${grow(body.replaceAll("FIELD", "extra"))}`)).toEqual(["mine"]);
  });

  test.each([
    ["no function touches it", MINE],
    ["a function reads it", growing("for _, each in ipairs(mine) do print(each.strength) end", "print(mine[1], #mine)")],
    ["a function writes a field it has", growing("mine[1].strength = 5", "mine[at].strength += 1")],
    ["a function inserts an item", growing("table.insert(mine, { strength = 1, luck = 1 })")],
    ["a function puts an item behind the others", growing("mine[#mine + 1] = { strength = 1, luck = 1 }")],
    ["a function adds the field to an item that it inserts", growing("local new = { strength = 1 }", "table.insert(mine, new)", "new.luck = 1")],
    ["a function adds the field to another list", `${MINE}\nstore others = { { strength = 1 } }\n${grow("others[1].luck = 1")}`],
    ["a function adds the field to the other item", `store mine = { { strength = 1 }, { strength = 1, luck = 1 } }\n${grow("mine[2].luck = 1")}`],
    ["a function gives the field a value of another type", growing('mine[1].luck = "x"')],
    ["a function gives the field a store of another type, whatever its own constant holds", `${MINE}\nstore bonus = "x"\n${grow("mine[1].luck = bonus")}`],
    ["a function adds the field to another list that it is given", `${MINE}\nstore others = { { strength = 1 } }\nfunction fill(each)\n  each.luck = 1\nend\n${grow("fill(others[1])", "print(mine[1])")}`],
    ["a function that is given the item changes what it has", `${MINE}\nfunction fill(each)\n  each.strength = 5\nend\n${grow("fill(mine[1])")}`],
    ["a scene adds the field", `${MINE}\nscene later\n  & mine[1].luck = 1\n  Hi.\nend`],
  ])("is still reported where %s", async (_case, other) => {
    expect(await places(LIST, `${other}\n`)).toEqual(["mine"]);
  });

  test("a field that a function adds is known by what it is given", async () => {
    const mood = '{ { strength: number, mood: "calm" | "angry" } }';
    expect(await places(mood, growing('mine[1].mood = "angry"'))).toEqual([]);
    expect(await places(mood, growing('mine[1].mood = "loud"'))).toEqual(["mine"]);
    expect(await places(mood, growing('mine[1].mood = "angry"', 'mine[1].mood = "calm"'))).toEqual([]);
    expect(await places(LIST, `${MINE}\nstore bonus = "x"\n${grow("const bonus = 1", "mine[1].luck = bonus")}`)).toEqual([]);
  });

  test.each([
    ["a loop", "for _, each in ipairs(mine) do each.FIELD = VALUE end"],
    ["a local", "local held = mine[1]\n  held.FIELD = VALUE"],
    ["a table that holds the item", "local held = { deep = mine[1] }\n  held.deep.FIELD = VALUE"],
    ["`rawset`", 'rawset(mine[1], "FIELD", VALUE)'],
  ])("a field that a function adds by %s is known by what it is given", async (_case, body) => {
    const adding = (field: string, value: string) => growing(body.replace("FIELD", field).replace("VALUE", value));
    expect(await places(LIST, adding("luck", '"x"'))).toEqual(["mine"]);
    const { program } = await compileTyped(compilerOf({ [MAIN]: taking(LIST), [OTHER]: adding("extra", "1") }), MAIN);
    expect((program.diagnostics?.[MAIN] ?? []).map(reportText).join("\n")).toContain("{ extra: number, strength: number }");
  });

  test("a store whose field a function only reads gains no field", async () => {
    const other = `${MINE}\nstore others = { part = { amount = 1 } }\n${grow("local held = {}", "held.size = others.part.extra", "others.part.amount = mine[1].luck")}`;
    expect(await places(LIST, other)).toEqual(["mine"]);
  });

  test("a local that holds the list and then an item says nothing against a right list", async () => {
    const other = (store: string, next: string) => `${store}\n${grow("local held = mine", `held = ${next}`, 'held.extra = "x"')}`;
    expect(await places("{ { strength: number } }", other(MINE, "mine[1]"))).toEqual([]);
    expect(await places("{ [string]: { strength: number } }", other("store mine = { a = { strength = 1 } }", "mine.a"))).toEqual([]);
  });

  test("a local that goes from table to table, and one that holds itself", async () => {
    expect(await places(ITEM, `store mine = { strength = 1, next = { strength = 1 } }\n${grow("local held = mine", "while held do", "  held.luck = 1", "  held = held.next", "end")}`)).toEqual([]);
    expect(await places(LIST, growing("local held = { mine[1] }", "held.own = held", "held = held.own", "held[1].luck = 1"))).toEqual([]);
  });

  test("a store of the definition's own file that starts with the list, where the items hold words", async () => {
    const type = '{ list: { { mood: "calm" | "angry", luck: number } } }';
    const text = `store own = { list = mine }\n${lines("define item {", `  stats: ${type} = nil :: any`, "}", "define item.axe {", "  stats = own", "}")}${SCENE}`;
    const other = (field: string) => `const mine = { { mood = "angry" } }\n${grow(`mine[1].${field} = 1`)}`;
    expect(await reports(text, { [OTHER]: other("luck") })).toEqual([]);
    expect((await reports(text, { [OTHER]: other("extra") })).map((report) => report.split(": ")[0])).toEqual(["own"]);
  });
});

test("an edit of the other file updates the warning (I-5181)", async () => {
  const { edit, step } = livingSession({ [MAIN]: taking(LIST), [OTHER]: `${growing("for _, each in ipairs(mine) do", "  each.luck = 1", "end")}${lines("define tool {", "  function raise()", "    mine[1].extra = 1", "  end", "}")}` });
  const found = async () => (await step()).found.map((report) => report.split(": ")[0]);
  expect(await found()).toEqual([]);
  edit(OTHER, "each.luck = 1", "each.luck = 2");
  expect(await step()).toMatchObject({ found: [], checked: 1 });
  edit(OTHER, "each.luck", "each.strength");
  expect(await found()).toEqual(["mine"]);
  edit(OTHER, "mine[1].extra", "mine[1].luck");
  expect(await found()).toEqual([]);
  edit(OTHER, "mine[1].luck = 1", 'mine[1].luck = "x"');
  expect(await found()).toEqual(["mine"]);
  edit(OTHER, "each.strength", "each.luck");
  expect(await found()).toEqual([]);
  edit(OTHER, "ipairs(mine)", "ipairs({})");
  expect(await found()).toEqual(["mine"]);
});
