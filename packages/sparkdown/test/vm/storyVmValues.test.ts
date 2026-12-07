import v8 from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";
import { script, vmOf } from "./storyVmHarness";

const collectGarbage = async (): Promise<void> => {
  v8.setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  await new Promise((resolve) => setTimeout(resolve, 0));
  gc();
  await new Promise((resolve) => setTimeout(resolve, 0));
  gc();
};

const STORY = script(
  "store list = {1, 2, 3}",
  'store map = {name = "Ada", nested = {x = 1}, act = function() return 1 end}',
  "store hud = {loading = {active = false}}",
  "store looped = {}",
  "const LIMIT = 5",
  "define hero as character with",
  '  name = "Hero"',
  "end",
  "scene start",
  "  & looped.self = looped",
  "  Hello.",
  "end",
);

describe("the story VM's value operations over ProgramStory", () => {
  test("copies globals out as plain lists and maps, leaving out what has no plain form", () => {
    const { vm } = vmOf(STORY);
    expect(vm.global("list")).toEqual({ ok: true, value: [1, 2, 3] });
    expect(vm.global("map")).toEqual({ ok: true, value: { name: "Ada", nested: { x: 1 } } });
    expect(vm.global("missing")).toEqual({ ok: false, failure: { kind: "unknownGlobal" } });
    vm.run();
    expect(vm.global("looped")).toEqual({ ok: true, value: {} });
  });

  test("writes a global the story could have written, and refuses a constant", () => {
    const { vm } = vmOf(STORY);
    expect(vm.setGlobal("list", { a: [true, null, "x"] })).toEqual({ ok: true });
    expect(vm.global("list")).toEqual({ ok: true, value: { a: { "1": true, "3": "x" } } });
    expect(vm.setGlobal("LIMIT", 6)).toEqual({ ok: false, failure: { kind: "constant" } });
    expect(vm.setGlobal("nothing", 1)).toEqual({ ok: false, failure: { kind: "unknownGlobal" } });
  });

  test("writes the host's own field outside snapshots, and says how far a path led to tables", () => {
    const { vm } = vmOf(STORY);
    const before = vm.capture("keyframe");
    expect(vm.setHostField(["hud", "loading", "active"], true)).toEqual({ ok: true });
    expect(vm.global("hud")).toEqual({ ok: true, value: { loading: { active: true } } });
    expect(vm.standing().untouched).toBe(true);
    vm.restore(before);
    expect(vm.global("hud")).toEqual({ ok: true, value: { loading: { active: true } } });
    expect(vm.setHostField(["hud", "loading", "active"], null)).toEqual({ ok: true });
    expect(vm.global("hud")).toEqual({ ok: true, value: { loading: {} } });
    expect(vm.setHostField(["list", "1", "x"], 1)).toEqual({
      ok: false,
      failure: { kind: "notTable", depth: 1 },
    });
    expect(vm.setHostField(["nothing", "x"], 1)).toEqual({ ok: false, failure: { kind: "unknownGlobal" } });
  });

  test("returns a named function by id and a scene reference as text", () => {
    const { vm } = vmOf(
      script(
        "scene start",
        "  Ready.",
        "end",
        "",
        "scene side",
        "  Side.",
        "end",
        "",
        "function helper()",
        "  return 17",
        "end",
        "",
        "function make()",
        "  return helper",
        "end",
        "",
        "function route()",
        "  return -> side",
        "end",
        "",
        "function invoke(f)",
        "  return f()",
        "end",
      ),
    );
    const made = vm.callTracked("make", []);
    if (!made.ok) throw new Error("make failed");
    expect(made.values).toEqual([{ kind: "function", function: expect.any(Number) }]);
    expect(vm.callTracked("invoke", made.values)).toMatchObject({ ok: true, values: [{ kind: "value", value: 17 }] });
    expect(vm.call("make", [])).toMatchObject({ ok: true, values: [null] });
    expect(vm.callTracked("route", [])).toMatchObject({ ok: true, values: [{ kind: "value", value: "-> side" }] });
    expect(vm.call("route", [])).toMatchObject({ ok: true, values: ["-> side"] });
  });

  test("lists each define with its type, the defines that list it and its levels", () => {
    const { vm } = vmOf(STORY);
    const hero = vm.defines().find((define) => define.name === "hero");
    expect(hero).toMatchObject({ type: "character", within: ["character"] });
    expect(hero!.levels[0]).toMatchObject({ name: "Hero" });
    expect(vm.defines().some((define) => define.name === "character" && define.type === null)).toBe(true);
  });

  test("names the define a table belongs to, however the table was made", () => {
    const { vm } = vmOf(
      script(
        "define left as character with",
        "  store warmth = 4",
        "  store trust = 3",
        "end",
        "define right as character with",
        "  store trust = 5",
        "  store warmth = 6",
        "end",
        "function make() return new right() end",
        "store flag = false",
        "store direct = new right()",
        "store nested = new right(new left())",
        "store made = make()",
        "store either = flag and new left() or new right()",
        "store box = {pal = new left()}",
        "store wrapped = setmetatable({}, {__index = new right()})",
        "store crate = {pal = wrapped}",
        "store gold = 1",
        "scene start",
        "  Hello.",
        "end",
      ),
    );
    const right = { ok: true, type: "character", name: "right" };
    expect(vm.defineOf(["direct"])).toEqual(right);
    expect(vm.defineOf(["nested"])).toEqual(right);
    expect(vm.defineOf(["made"])).toEqual(right);
    expect(vm.defineOf(["either"])).toEqual(right);
    expect(vm.defineOf(["right"])).toEqual(right);
    expect(vm.defineOf(["box", "pal"])).toEqual({ ok: true, type: "character", name: "left" });
    expect(vm.defineOf(["wrapped"])).toEqual(right);
    expect(vm.defineOf(["crate", "pal"])).toEqual(right);
    expect(vm.defineOf(["character"])).toEqual({ ok: true, type: null, name: "character" });
    expect(vm.defineOf(["missing"])).toEqual({ ok: false, failure: { kind: "unknownGlobal" } });
    expect(vm.defineOf(["gold", "x"])).toEqual({ ok: false, failure: { kind: "notTable", depth: 0 } });
    expect(vm.defineOf(["box", "lid", "x"])).toEqual({ ok: false, failure: { kind: "notTable", depth: 1 } });
    expect(vm.defineOf(["gold"])).toEqual({ ok: false, failure: { kind: "notDefined" } });
    expect(vm.defineOf(["box"])).toEqual({ ok: false, failure: { kind: "notDefined" } });
  });

  test("names a define only as far through __index as a script's field read goes", () => {
    const wrapped = (times: number) =>
      vmOf(
        script(
          "define right as character with",
          "  store trust = 5",
          "end",
          "function wrap(value)",
          `  for i = 1, ${times} do`,
          "    value = setmetatable({}, {__index = value})",
          "  end",
          "  return value",
          "end",
          "store pal = wrap(new right())",
          "scene start",
          "  Hello.",
          "end",
        ),
      ).vm;
    expect(wrapped(31).defineOf(["pal"])).toEqual({ ok: true, type: "character", name: "right" });
    expect(wrapped(33).defineOf(["pal"])).toEqual({ ok: false, failure: { kind: "notDefined" } });
  });

  test("copies an inherited level once for every define that inherits it", () => {
    const { vm } = vmOf(STORY);
    const defines = vm.defines();
    const character = defines.find((define) => define.name === "character" && define.type === null)!;
    const hero = defines.find((define) => define.name === "hero")!;
    expect(hero.levels[1]).toBe(character.levels[0]);
  });

  test("names a table by an id that holds across runs until a reset, and reads its entries", () => {
    const { vm } = vmOf(STORY);
    const listed = vm.variables({ kind: "globals" })!.find((variable) => variable.name === "map")!;
    expect(listed.value.kind).toBe("table");
    const id = listed.value.kind === "table" ? listed.value.table : -1;
    const entries = vm.entries(id)!;
    expect(entries.find((entry) => entry.key === "name")?.value).toEqual({ kind: "value", value: "Ada" });
    expect(entries.find((entry) => entry.key === "act")?.value.kind).toBe("function");
    expect(vm.holdRef(listed.value)).toBe(true);
    vm.run();
    expect(vm.entries(id)).not.toBeNull();
    vm.releaseRef(listed.value);
    expect(vm.holdRef({ kind: "value", value: 1 })).toBe(true);
    vm.reset(1);
    expect(vm.entries(id)).toBeNull();
    expect(vm.holdRef(listed.value)).toBe(false);
  });

  test("keeps a held table that nothing in the story reaches, until it is released", async () => {
    const { vm } = vmOf(script("scene start", "  Ready.", "end", "", "function made()", '  return {name = "Ada"}', "end"));
    const made = vm.callTracked("made", []);
    if (!made.ok) throw new Error("made failed");
    const ref = made.values[0]!;
    const id = ref.kind === "table" ? ref.table : -1;
    expect(vm.holdRef(ref)).toBe(true);
    vm.call("made", []);
    await collectGarbage();
    expect(vm.entries(id)).toEqual([{ key: "name", value: { kind: "value", value: "Ada" } }]);
    vm.releaseRef(ref);
    vm.call("made", []);
    await collectGarbage();
    expect(vm.entries(id)).toBeNull();
  });
});
