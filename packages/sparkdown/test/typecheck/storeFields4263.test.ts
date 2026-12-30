import { afterEach, describe, expect, test, vi } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { compileTyped } from "./compiledTypes";
import { livingSession, STRICT } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";
import { coded, reportText } from "../reportText";
import { undeclaredKey, undeclaredProperty } from "../missingNames";

vi.setConfig({ testTimeout: 120000 });
afterEach(disposeAnalyses);

const MODES = { "the default mode": "", strict: STRICT };
const STORE = lines("store cfg = { size = 7 }");
const SCENE = lines("scene start", "  Hello.", "end");

async function warnings(head: string, text: string, others: Record<string, string> = {}): Promise<string[]> {
  const files = Object.fromEntries(Object.entries({ [MAIN]: text, ...others }).map(([uri, body]) => [uri, head + body]));
  const { program } = await compileTyped(compilerOf(files), MAIN);
  const shift = head.split("\n").length - 1;
  return Object.keys(files).flatMap((uri) =>
    (program.diagnostics?.[uri] ?? [])
      .filter(({ origin, code }) => origin === "types" && /^(?:MissingUnionProperty|undeclared-.*)$/.test(String(code)))
      .map((diagnostic) => {
        const { start, end } = diagnostic.range;
        return `${uri === MAIN ? "" : "other "}${start.line - shift}:${start.character}-${end.character} ${reportText(diagnostic)}`;
      })
      .sort(),
  );
}

const missing = (at: string, key: string, table: string, near = "") => `${at} ${undeclaredKey(key, table, near)}`;
const refused = (at: string, key: string, table: string, near = "") => `${at} ${undeclaredProperty(key, `store \`${table}\``, near)}`;
const szie = (at: string) => missing(at, "szie", "cfg", "size");

describe.each(Object.entries(MODES))("a misspelt field of a store's table in %s (I-4263)", (_mode, head) => {
  test.each<[string, string, string[], string?]>([
    ["a function above the store", lines("function f()", "  return cfg.szie", "end") + STORE + SCENE, [szie("1:13-17")]],
    ["a function below the store", STORE + lines("function f()", "  return cfg.szie", "end") + SCENE, [szie("2:13-17")]],
    ["a function above a store with a type", lines("function f()", "  return cfg.szie", "end", "store cfg: { size: number } = { size = 7 }") + SCENE, [szie("1:13-17")]],
    ["a scene", STORE + lines("scene start", "  local n = cfg.szie", "  Hello {n}.", "end"), [szie("2:16-20")]],
    ["a branch", STORE + lines("scene start", "  Hello.", "  branch side", "    local n = cfg.szie", "    Hello {n}.", "  end", "end"), [szie("4:18-22")]],
    [
      "an arm of an alternator",
      STORE + lines("scene start", "  queue", "    |", "      & local n = cfg.szie", "      Got {cfg.szie}.", "    |", "      Hello.", "  end", "end"),
      [szie("4:22-26"), szie("5:15-19")],
    ],
    ["a story line", STORE + lines("scene start", "  Got {cfg.szie} of {cfg.size}.", "end"), [szie("2:11-15")]],
    ["an option", STORE + lines("scene start", "  choose", "    * Buy {cfg.szie}", "      Ok.", "  end", "end"), [szie("3:15-19")]],
    ["a layout's text and handler", STORE + lines("layout hud {", '  text "{cfg.szie}"', '  button "Go" @click={ cfg.size = cfg.szie }', "}") + SCENE, [szie("2:13-17"), szie("3:38-42")]],
    ["a definition's value", STORE + lines("define ware {", "  price = cfg.szie", "}") + SCENE, [szie("2:14-18")]],
    ["a definition's value with a type", STORE + lines("define ware {", "  price: number = cfg.szie", "}") + SCENE, [szie("2:22-26")]],
    ["a definition's function", STORE + lines("define ware {", "  cost = function(self)", "    return cfg.szie", "  end", "}") + SCENE, [szie("3:15-19")]],
    ["another file than the store's", lines("function f()", "  return cfg.szie", "end", "scene start", "  Got {cfg.szie}.", "end"), [szie("1:13-17"), szie("4:11-15")], STORE],
    ["another file than the store's, which has a type", lines("scene start", "  Got {cfg.szie}.", "end"), [szie("1:11-15")], lines("type Cfg = { size: number }", "store cfg: Cfg = { size = 7 }")],
    ["a local that holds the store", STORE + lines("function f()", "  local c = cfg", "  return c.szie", "end") + SCENE, [szie("3:11-15")]],
    [
      "a nested table and a key in brackets",
      lines('store cfg = { box = { width = 7, ["my key"] = 1 } }', "function f()", '  return cfg.box.widht, cfg["bxo"], cfg.box["my kye"]', "end") + SCENE,
      [missing("2:17-22", "widht", "cfg.box", "width"), missing("2:28-33", "bxo", "cfg", "box"), missing("2:44-52", "my kye", "cfg.box", "my key")],
    ],
    [
      "a list's items",
      lines('store items = { { name = "a", qty = 1 }, { name = "b", qty = 2 } }', "function f()", "  for i, item in ipairs(items) do print(item.qyt) end", "  return items[1].naem", "end") + SCENE,
      [missing("2:45-48", "qyt", "items[1]", "qty"), missing("3:18-22", "naem", "items[1]", "name")],
    ],
    ["a field that nothing writes", STORE + lines("function f()", "  if cfg.extra then return 1 end", "  return 2", "end") + SCENE, [missing("2:9-14", "extra", "cfg")]],
    ["a compound assignment, which adds no field", STORE + lines("function f()", "  cfg.szie += 1", "end") + SCENE, [refused("2:6-10", "szie", "cfg", "size")]],
    ["a write to a store with a type", lines("store cfg: { size: number } = { size = 7 }", "function f()", "  cfg.szie = 1", "end") + SCENE, [refused("2:6-10", "szie", "cfg", "size")]],
  ])("in %s", async (_name, text, expected, other) => {
    expect(await warnings(head, text, other === undefined ? {} : { [OTHER]: other })).toEqual(expected);
  });

  test("is missed when it is the name of a field written elsewhere", async () => {
    expect(await warnings(head, STORE + lines("store other = { szie = 1 }", "function f()", "  return cfg.szie", "end") + SCENE)).toEqual([]);
  });

  const READ = lines("scene start", "  Got {cfg.extra}.", "end", "function read()", "  local c = cfg", "  return c.extra", "end");
  test.each<[string, string, string?]>([
    ["another scene", STORE + READ + lines("scene two", "  cfg.extra = 1", "end")],
    ["an arm of an alternator", STORE + READ + lines("scene two", "  queue", "    |", "      & cfg.extra = 1", "    |", "      Hello.", "  end", "end")],
    ["an arm of an alternator in a function", STORE + READ + lines("function add()", "  queue", "    |", "      cfg.extra = 1", "    |", "      print(1)", "  end", "end")],
    ["a computed key in an arm", STORE + READ + lines("scene two", '  & local key = "extra"', "  queue", "    |", "      & cfg[key] = 1", "    |", "      Hello.", "  end", "end")],
    ["another file", STORE + READ, lines("function add()", "  cfg.extra = 1", "end")],
    ["a definition's function", STORE + READ + lines("define ware {", "  cost = function(self)", "    cfg.extra = 1", "  end", "}")],
    ["a layout's handler", STORE + READ + lines("layout hud {", '  button "Go" @click={ cfg.extra = 1 }', "}")],
    ["a local", STORE + READ + lines("function add()", "  local c = cfg", "  c.extra = 1", "end")],
    ["a parameter", STORE + READ + lines("function add(t)", "  t.extra = 1", "end")],
    ["a key in brackets", STORE + READ + lines("function add()", '  cfg["extra"] = 1', "end")],
    ["one of several targets", STORE + READ + lines("function two()", "  return 1, 2", "end", "function add()", "  cfg.size, cfg.extra = two()", "end")],
    ["a function's name", STORE + READ + lines("function cfg.extra()", "  return 1", "end")],
    ["a table put in its place", STORE + READ + lines("function add()", "  cfg = { size = 1, extra = 2 }", "end")],
    ["a computed key", STORE + READ + lines("function add(key)", "  cfg[key] = 1", "end")],
    ["a computed key of a local", STORE + READ + lines("function add(key)", "  local c = cfg", "  c[key] = 1", "end")],
    ["a computed key of a parameter", STORE + READ + lines("function add(t, key)", "  t[key] = 1", "end", "function go()", '  add(cfg, "extra")', "end")],
    ["a computed key of a table that holds it", STORE + lines("store both = {}") + READ + lines("function add(key)", "  both.c = cfg", "  both.c[key] = 1", "end")],
    ["a computed key of an item of a list that holds it", STORE + lines("store list = {}") + READ + lines("function add(key)", "  list[1] = cfg", "  list[1][key] = 1", "end")],
    ["a computed key of an item that a call put in a list", STORE + lines("store list = {}") + READ + lines("function add(key)", "  table.insert(list, cfg)", "  list[1][key] = 1", "end")],
    ["a computed key of a table that was put under a computed key", STORE + lines("store list = {}") + READ + lines("function add(name, key)", "  list[name] = cfg", "  list.first[key] = 1", "end")],
    ["a method that writes a computed key of self", lines("store cfg = { size = 7, add = function(self, key) self[key] = 1 end }") + READ + lines("function go()", '  cfg:add("extra")', "end")],
    ["rawset", STORE + READ + lines("function add(key)", "  rawset(cfg, key, 1)", "end")],
    ["a value that is not written out", STORE + READ + lines("function make(key)", "  local t = { size = 1 }", "  t[key] = 1", "  return t", "end", "function add()", '  cfg = make("extra")', "end")],
    ["no field, when it starts as {}", lines("store cfg = {}") + READ],
    ["no field, when it starts as nil", lines("store cfg = nil") + READ],
    ["one arm of a condition in its first value", lines("store cfg = if true then { size = 1 } else { extra = 2 }") + READ],
    ["its type", lines("store cfg: { size: number, extra: number? } = { size = 7 }") + READ],
    ["a type that takes any name", lines("store cfg: { [string]: number } = { size = 7 }") + READ],
  ])("is not reported for a field that the store gets from %s", async (_name, text, other) => {
    expect(await warnings(head, text, other === undefined ? {} : { [OTHER]: other })).toEqual([]);
  });

  test("is not reported in a nested table that starts empty, nor for items that a call may have made", async () => {
    const bag = lines("store cfg = { bag = {} }", "scene start", "  Got {cfg.bag.coins}.", "end");
    expect(await warnings(head, bag)).toEqual([]);
    const items = lines('store items = { { name = "a" } }', "function add(item)", "  table.insert(items, item)", "  return items[1].qty", "end");
    expect(await warnings(head, items + SCENE)).toEqual([]);
  });

  test("is not reported for a local, a parameter or a method of the same name", async () => {
    const shadows = lines("function f(cfg)", "  return cfg.szie", "end", "function g()", "  local cfg = { szie = 1 }", "  return cfg.szie", "end");
    expect(await warnings(head, STORE + shadows + SCENE)).toEqual([]);
    expect(await warnings(head, lines("store nums = { 3, 1 }", "function f()", "  return nums:max(), #nums", "end") + SCENE)).toEqual([]);
  });
});

test("the name of the nearest field is a quick fix (I-4263)", async () => {
  const text = STORE + lines("function f()", '  return cfg.szie, cfg["szie"]', "end") + SCENE;
  const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
  const data = (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => String(code).startsWith("undeclared-key")).map((diagnostic) => diagnostic.data);
  expect(data).toEqual([expect.objectContaining({ expect: "szie" }), expect.objectContaining({ expect: '"szie"' })]);
  expect(JSON.stringify(data[0])).toContain("size");
});

test("an edit in one file updates the reports of the other without checking it again (I-4263)", async () => {
  const session = livingSession({
    [MAIN]: STORE + lines("function f()", "  return cfg.extra", "end") + SCENE,
    [OTHER]: lines("function add(key)", "  local n = 1", "end"),
  });
  const reported = [`extra: ${coded("undeclared-key", { property: "extra", table: "cfg" })}`];
  expect((await session.step()).found).toEqual(reported);
  session.edit(OTHER, "local n = 1", "cfg.extra = 1");
  expect(await session.step()).toEqual({ found: [], checked: 1 });
  session.edit(OTHER, "cfg.extra = 1", "cfg.extra += 1");
  expect(await session.step()).toEqual({ found: reported, checked: 1 });
  session.edit(OTHER, "cfg.extra += 1", "cfg[key] = 1");
  expect(await session.step()).toEqual({ found: [], checked: 1 });
  session.edit(OTHER, "cfg[key] = 1", "local n = 1");
  expect(await session.step()).toEqual({ found: reported, checked: 1 });
  session.edit(MAIN, "{ size = 7 }", "{ size = 7, extra = 1 }");
  expect((await session.step()).found).toEqual([]);
  session.edit(MAIN, "store cfg = { size = 7, extra = 1 }", "store cfg: { size: number } = { size = 7 }");
  expect((await session.step()).found).toEqual(reported);
  session.edit(OTHER, "local n = 1", "cfg.extra = 1");
  expect((await session.step()).found).toEqual(reported);
});
