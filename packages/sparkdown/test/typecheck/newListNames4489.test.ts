import { describe, expect, test, vi } from "vitest";
import { extended, lines, MAIN, OTHER } from "./undeclaredPropertyReports";
import { inScene, livingSession, reports, STRICT, wrong } from "./typeReports";

vi.setConfig({ testTimeout: 60000 });

const TYPED = lines(
  "type Step = { goal: number, note: string? }",
  "define item {",
  "  steps: { Step } = { { goal = 1 } }",
  "  timing: { duration: number, delay: number? } = { duration = 1 }",
  "  bag: { [string]: number } = { a = 1 }",
  "  loose: any = { a = 1 }",
  "  pair: { x: number } | { y: number } = { x = 1 }",
  "  block {",
  "    inner: { size: number? } = { size = 1 }",
  "  }",
  "}",
);

const unknown = (key: string, owner: string, suggestion = "", written = key) => extended(key, owner, suggestion, written).replace(" CannotExtendTable", "");

const made = (kind: string, given: string) => inScene(`& local _made = new ${kind} { ${given} }`, "Made.");

describe.each([
  ["the default mode", ""],
  ["strict", STRICT],
])("a misspelled name inside a typed property given to new, in %s (I-4489)", (_, mode) => {
  test.each<[string, string, string[]]>([
    ["shadow", "layers = { { opacty = 0.5 } }", [unknown("opacty", "shadow", "`opacity`")]],
    ["shadow", "layers = { [1] = { opacty = 0.5 } }", [unknown("opacty", "shadow", "`opacity`")]],
    ["shadow", 'layers = { { ["opacty"] = 0.5 } }', [unknown("opacty", "shadow", "`opacity`", '"opacty"')]],
    ["shadow", 'layers = { { opacity = "x" } }', [wrong('"x"', "number?", "string")]],
    ["shadow", 'layers = { { opacity = "x", colr = "red" }, { blurr = 1 } }', [unknown("colr", "shadow", "`color`"), unknown("blurr", "shadow", "`blur`"), wrong('"x"', "number?", "string")]],
    ["shadow", 'layers = { { opacity = 0.5, color = "red" } }', []],
    ["gradient", 'stops = { { colr = "red" } }', [unknown("colr", "gradient", "`color`")]],
    ["synth", "volum = 1, envelope = { atack = 1 }", [unknown("volum", "synth", "`volume`"), unknown("atack", "synth", "`attack`")]],
    ["animation", "keyframes = { { opacty = 1 } }", [unknown("opacty", "animation", "`opacity`")]],
    ["animation", 'keyframes = { from = { opacity = 1 }, ["50%"] = { opacty = 1 } }', [unknown("opacty", "animation", "`opacity`")]],
    ["animation", "keyframes = { opacity = 1 }", []],
  ])("a built-in %s with %s", async (kind, given, found) => {
    const all = await reports(mode + made(kind, given)).catch((error: unknown) => [String(error)]);
    expect(all.sort()).toEqual([...found].sort());
  });

  test.each<[string, string[]]>([
    ["steps = { { goal = 2, nte = 'a' } }", [unknown("nte", "item", "`note`")]],
    ["timing = { duration = 1, dely = 2 }", [unknown("dely", "item", "`delay`")]],
    ["block = { inner = { sise = 1 } }", [unknown("sise", "item", "`size`")]],
    ["pair = { z = 1 }", [unknown("z", "item")]],
    ["steps = { { goal = 2, note = 'a' } }, timing = { duration = 1, delay = 2 }, block = { inner = { size = 1 } }", []],
    ["bag = { b = 1 }, loose = { b = 1 }, pair = { y = 1 }", []],
  ])("a kind of the script with %s", async (given, found) => {
    expect(await reports(mode + TYPED + made("item", given))).toEqual(found);
  });
});

const INIT = "function(self, t) self.sharp = t.shrap end";
const KIND = "define item {\n  sharp = 1\n}\ndefine tool {\n  length = 1\n}\n";
const SHRAP = unknown("shrap", "item", "`sharp`");
const gives = (...body: string[]) => lines("function _give(any_kind)", ...body.map((line) => `  ${line}`), "end");

describe("an init given through a variable that holds the kind (I-4489)", () => {
  const made = (text: string, ...before: string[]) => reports(KIND + text + inScene(...before, "& local _made = new item { shrap = 2 }", "Made.")).then((found) => found.filter((line) => line.startsWith("shrap:")));

  test("in the scene", async () => {
    expect(await made("store held = nil\n", "& held = item", `& held.init = ${INIT}`)).toEqual([]);
  });

  test.each<[string, string]>([
    ["in a function", "store held = nil\n" + gives("held = item", `held.init = ${INIT}`)],
    ["a function named on the store", "store held = nil\n" + gives("held = item") + "function held.init(self, t)\n  self.sharp = t.shrap\nend\n"],
    ["set in another function", "store held = nil\n" + gives(`held.init = ${INIT}`) + "function _hold()\n  held = item\nend\n"],
    ["through another store", "store held = nil\nstore other = nil\n" + gives("other = item", "held = other", `held.init = ${INIT}`)],
    ["through a local", "store held = nil\n" + gives("held = item", "local kind = held", `kind.init = ${INIT}`)],
    ["one of two kinds", "store held = nil\n" + gives("held = tool", "held = item", `held.init = ${INIT}`)],
    ["one that is not certain", "store held = nil\n" + gives("held = any_kind", `held.init = ${INIT}`)],
    ["through _G", "store held = nil\n" + gives("_G.held = item", `held.init = ${INIT}`)],
    ["in a table of a store", "store held = { kind = nil }\n" + gives("held.kind = item", `held.kind.init = ${INIT}`)],
    ["in a list of a store", "store held = {}\n" + gives("held = { item }", `held[1].init = ${INIT}`)],
    ["in a table of a local", gives("local held = { kind = item }", `held.kind.init = ${INIT}`)],
    ["set on a table of a local", gives("local held = {}", "held.kind = item", `held.kind.init = ${INIT}`)],
    ["two stores that hold each other", "store held = nil\nstore other = nil\n" + gives("held = other", "other = held", "other = item", `held.init = ${INIT}`)],
  ])("%s", async (_, text) => {
    expect(await made(text)).toEqual([]);
  });

  test.each<[string, string]>([
    ["a store that holds only a table", "store held = {}\n" + gives(`held.init = ${INIT}`)],
    ["a store that holds only another kind", "store held = nil\n" + gives("held = tool", `held.init = ${INIT}`)],
    ["a store that holds a made item", "store held = nil\n" + gives("held = new item()", `held.init = ${INIT}`)],
    ["a store that holds the kind in a table", "store held = {}\n" + gives("held = { kind = item }", `held.init = ${INIT}`)],
    ["a definition, where a property of the kind is given an uncertain value", gives("item.sharp = any_kind", `tool.init = ${INIT}`)],
  ])("%s does not matter", async (_, text) => {
    expect(await made(text)).toEqual([SHRAP]);
  });

  test("a store that another file gives the kind", async () => {
    const session = livingSession({
      [MAIN]: KIND + "store held = nil\n" + gives(`held.init = ${INIT}`) + inScene("& local _made = new item { shrap = 2 }", "Made."),
      [OTHER]: "function _hold()\n  held = item\nend\n",
    });
    expect((await session.step()).found).toEqual([]);
    session.edit(OTHER, "held = item", "held = tool");
    expect((await session.step()).found).toEqual([SHRAP]);
  });
});
