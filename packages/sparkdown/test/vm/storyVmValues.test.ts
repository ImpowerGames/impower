import { describe, expect, test } from "vitest";
import { script, vmOf } from "./storyVmHarness";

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

  test("lists each define with its type, the defines that list it and its levels", () => {
    const { vm } = vmOf(STORY);
    const hero = vm.defines().find((define) => define.name === "hero");
    expect(hero).toMatchObject({ type: "character", within: ["character"] });
    expect(hero!.levels[0]).toMatchObject({ name: "Hero" });
    expect(vm.defines().some((define) => define.name === "character" && define.type === null)).toBe(true);
  });

  test("names a table by an id that holds across runs while held, and reads its entries", () => {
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
});
