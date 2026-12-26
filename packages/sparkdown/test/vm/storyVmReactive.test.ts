import { describe, expect, test } from "vitest";
import { runToStop, script, vmOf } from "./storyVmHarness";

const STORY = script(
  "store hp = 10",
  "store inventory = {sword = 1}",
  "scene start",
  "  & hp = 5",
  "  & inventory.sword = 2",
  "  Done.",
  "end",
  "",
  "function view()",
  "  return hp",
  "end",
  "",
  "function bag()",
  "  return inventory",
  "end",
  "",
  "function swords(t)",
  "  return t.sword",
  "end",
  "",
  "function made()",
  "  return {1, 2}",
  "end",
  "",
  "function raises()",
  "  local seen = hp",
  "  error('no')",
  "end",
  "",
  "function edge(t)",
  "  return t.sword.edge",
  "end",
);

describe("the story VM's reactive operations over ProgramStory", () => {
  test("a trapped call that raises leaves the story where it stands, and says so with what it read", () => {
    const { vm } = vmOf(STORY);
    vm.trackChanges("on");
    const before = vm.standing();
    const trapped = vm.callTracked("raises", [], { trapped: true });
    expect(trapped).toMatchObject({ ok: false, failure: { kind: "raised", diagnostics: [] } });
    if (trapped.ok || trapped.failure.kind !== "raised") throw new Error("raises did not raise");
    expect(trapped.failure.reads.globals).toEqual(["hp"]);
    expect(vm.callTracked("edge", [{ kind: "value", value: 3 }], { trapped: true })).toMatchObject({ ok: false });
    expect({ ...vm.standing(), untouched: true }).toEqual(before);
    runToStop(vm);
    expect(vm.takeChanges().globals).toContain("hp");
  });

  test("a trapped call that raises nothing answers as an untrapped one does", () => {
    const { vm } = vmOf(STORY);
    vm.trackChanges("on");
    expect(vm.callTracked("view", [], { trapped: true })).toEqual(vm.callTracked("view", []));
    const bag = vm.callTracked("bag", [], { trapped: true });
    if (!bag.ok) throw new Error("bag failed");
    expect(vm.callTracked("swords", [bag.values[0] as never], { trapped: true })).toEqual(
      vm.callTracked("swords", [bag.values[0] as never]),
    );
  });

  test("returns what a tracked call read, and a later write to it appears in the changed set", () => {
    const { vm } = vmOf(STORY);
    vm.trackChanges("on");

    const view = vm.callTracked("view", []);
    expect(view).toMatchObject({ ok: true, values: [{ kind: "value", value: 10 }] });
    if (!view.ok) throw new Error("view failed");
    expect(view.reads.globals).toEqual(["hp"]);

    const bag = vm.callTracked("bag", []);
    if (!bag.ok) throw new Error("bag failed");
    const table = bag.values[0]!;
    if (table.kind !== "table") throw new Error("bag is not a table");
    expect(bag.reads.globals).toEqual(["inventory"]);

    const swords = vm.callTracked("swords", [table]);
    expect(swords).toMatchObject({ ok: true, values: [{ kind: "value", value: 1 }] });
    if (!swords.ok) throw new Error("swords failed");
    expect(swords.reads.tables).toEqual([table.table]);

    expect(vm.takeChanges()).toEqual({ globals: [], tables: [] });
    runToStop(vm);
    const changes = vm.takeChanges();
    expect(changes.globals).toContain("hp");
    expect(changes.tables).toContain(table.table);
    expect(vm.takeChanges()).toEqual({ globals: [], tables: [] });

    vm.restoreChanges(changes);
    expect(vm.takeChanges()).toEqual(changes);
  });

  test("passes a table it built to the next call by id, and refuses a stale id", () => {
    const { vm } = vmOf(STORY);
    vm.trackChanges("on");
    const made = vm.callTracked("made", []);
    if (!made.ok) throw new Error("made failed");
    const list = made.values[0]!;
    expect(list.kind).toBe("table");
    expect(vm.entries(list.kind === "table" ? list.table : -1)?.map((entry) => entry.key)).toEqual([1, 2]);
    expect(vm.holdRef(list)).toBe(true);
    vm.reset(1);
    expect(vm.callTracked("swords", [list])).toEqual({
      ok: false,
      failure: { kind: "staleArgument", index: 0 },
    });
    expect(vm.callTracked("missing", [])).toEqual({ ok: false, failure: { kind: "unknownFunction" } });
  });

  test("reads nothing while change tracking is off", () => {
    const { vm } = vmOf(STORY);
    const view = vm.callTracked("view", []);
    expect(view).toMatchObject({ ok: true, reads: { globals: [], tables: [] } });
    vm.setGlobal("hp", 1);
    expect(vm.takeChanges()).toEqual({ globals: [], tables: [] });
  });
});
