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
    for (let i = 0; i < 1100; i += 1) {
      vm.callTracked("made", []);
    }
    await collectGarbage();
    expect(vm.entries(id)).toEqual([{ key: "name", value: { kind: "value", value: "Ada" } }]);
    vm.releaseRef(ref);
    vm.call("made", []);
    await collectGarbage();
    expect(vm.entries(id)).toBeNull();
  });

  test("keeps naming a table the story still reaches after later runs and calls name many others", () => {
    const { vm } = vmOf(
      script("store kept = {name = \"Kept\"}", "scene start", "  Ready.", "end", "", "function made()", '  return {name = "Ada"}', "end"),
    );
    const listed = vm.variables({ kind: "globals" })!.find((variable) => variable.name === "kept")!;
    const id = listed.value.kind === "table" ? listed.value.table : -1;
    vm.run();
    for (let i = 0; i < 1100; i += 1) {
      vm.callTracked("made", []);
    }
    expect(vm.entries(id)).toEqual([{ key: "name", value: { kind: "value", value: "Kept" } }]);
  });

  test("names a table and a function again by their ids once a restore brings them back after many others were named", () => {
    const { vm } = vmOf(
      script(
        'store listed = {name = "Ada"}',
        "store act = nil",
        "scene start",
        "  Ready.",
        "end",
        "",
        "function made()",
        '  return {name = "Other"}',
        "end",
        "",
        "function arm()",
        "  act = function() return 7 end",
        "end",
      ),
    );
    expect(vm.call("arm", []).ok).toBe(true);
    const globals = vm.variables({ kind: "globals" })!;
    const table = globals.find((variable) => variable.name === "listed")!.value;
    const act = globals.find((variable) => variable.name === "act")!.value;
    if (table.kind !== "table" || act.kind !== "function") throw new Error("expected a table and a function");
    const snapshot = vm.capture("keyframe");
    expect(vm.setGlobal("listed", null)).toEqual({ ok: true });
    expect(vm.setGlobal("act", null)).toEqual({ ok: true });
    for (let i = 0; i < 1100; i += 1) {
      vm.callTracked("made", []);
    }
    expect(vm.restore(snapshot)).toEqual({ ok: true });
    expect(vm.entries(table.table)).toEqual([{ key: "name", value: { kind: "value", value: "Ada" } }]);
    expect(vm.holdRef(act)).toBe(true);
  });

  test("puts back a drained change to a table a held table reaches after many others were named", () => {
    const { vm } = vmOf(
      script(
        "scene start",
        "  Ready.",
        "end",
        "",
        "function make()",
        "  return { child = { n = 1 } }",
        "end",
      ),
    );
    vm.trackChanges("on");
    const made = vm.callTracked("make", []);
    if (!made.ok || made.values[0]?.kind !== "table") throw new Error("make returned no table");
    const parent = made.values[0];
    expect(vm.holdRef(parent)).toBe(true);
    const child = vm.entries(parent.table)!.find((entry) => entry.key === "child")!.value;
    if (child.kind !== "table") throw new Error("expected a child table");
    expect(vm.setEntry(child.table, "n", 2)).toEqual({ ok: true });
    const pending = vm.takeChanges();
    expect(pending.tables).toContain(child.table);
    for (let i = 0; i < 1100; i += 1) {
      vm.callTracked("make", []);
    }
    vm.restoreChanges(pending);
    expect(vm.takeChanges().tables).toContain(child.table);
    expect(vm.entries(child.table)).toEqual([{ key: "n", value: { kind: "value", value: 2 } }]);
  });
});
