import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import { runToStop, script, vmOf } from "./storyVmHarness";

type Vm = ReturnType<typeof vmOf>["vm"];

const savedBy = (vm: Vm): string => {
  const saved = vm.toSave("");
  if (!saved.ok) throw new Error("no save");
  return saved.save;
};

describe("a block that setmetatable gave a metatable", () => {
  const STORY = script(
    "define item { store stats { strength = 3, luck = 5 } }",
    "define item.axe { stats { strength = 4 } }",
    "function getStats()",
    "  return item.axe.stats",
    "end",
    "scene start",
    "  One.",
    "  & setmetatable(item.axe.stats, { __index = { extra = 77 } })",
    "  & item.axe.stats.strength = 9",
    "  Two.",
    "  & item.axe.stats.strength = 12",
    "  Three.",
    "end",
  );

  test("is the table that a host held before, with its later changes", () => {
    const { vm } = vmOf(STORY);
    vm.trackChanges("on");
    vm.run();
    const table = () => {
      const called = vm.callTracked("getStats", []);
      const value = called.ok ? called.values[0] : null;
      if (value?.kind !== "table") throw new Error("no table");
      return value;
    };
    const before = table();
    vm.holdRef(before);
    vm.run();
    vm.takeChanges();
    expect(table().table).toBe(before.table);
    vm.run();
    expect(vm.takeChanges().tables).toContain(before.table);
    expect(vm.entries(before.table)).toEqual([
      { key: "strength", value: { kind: "value", value: 12 } },
      { key: "luck", value: { kind: "value", value: 5 } },
    ]);
  });

  test("is saved as the definition's block after a return to a time before it", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const saved = savedBy(vm);
    const start = vm.capture("keyframe");
    vm.run();
    expect(vm.restore(start)).toEqual({ ok: true });
    expect(savedBy(vm)).toBe(saved);
  });
});

test("the blocks in a block that setmetatable gave a metatable are the same before and after it, in each snapshot, save and published definition", () => {
  const { vm } = vmOf(
    script(
      "define item { store stats { luck = 5, deep { one = 1, two = 2 } } }",
      "define item.axe { stats { deep { one = 8 } } }",
      "scene start",
      "  One.",
      "  & setmetatable(item.axe.stats, { __index = { extra = 6 } })",
      "  Two.",
      "  & item.axe.stats.deep.one = 9",
      "  {item.axe.stats.luck} {item.axe.stats.deep.one} {item.axe.stats.deep.two} {item.axe.stats.extra}",
      "end",
    ),
  );
  const published = () => buildDefinesContext(vm.defines())["item"]!["axe"];
  const at = () => ({ saved: JSON.parse(savedBy(vm)).beats.map(({ variablesState, tables }: Record<string, unknown>) => ({ variablesState, tables })), published: published() });
  vm.run();
  const [before, start] = [at(), vm.capture("keyframe")];
  expect(before.published).toMatchObject({ stats: { luck: 5, deep: { one: 8, two: 2 } } });
  vm.run();
  const [after, middle] = [at(), vm.capture("keyframe")];
  expect(after.published).toMatchObject({ stats: { luck: 5, deep: { one: 8, two: 2 } } });
  for (const [snapshot, state] of [[start, before], [middle, after], [start, before]] as const) {
    expect(vm.restore(snapshot)).toEqual({ ok: true });
    expect(at()).toEqual(state);
  }
  expect(vm.restore(middle)).toEqual({ ok: true });
  expect(runToStop(vm).texts).toEqual(["5 9 2 6"]);
});

test("a block of a held definition is published with its own changes after a load into a script that no longer writes it", () => {
  const source = (block: string) =>
    script(
      "define weapon { power = 1, store edge { width = 1, length = 8 } }",
      "define weapon.axe { power = 4, edge { width = 2 } }",
      "define soldier { store held = weapon.axe }",
      `define soldier.kim { held { ${block} } }`,
      "scene start",
      "  One.",
      "end",
    );
  const { vm } = vmOf(source("edge { length = 9 }"));
  vm.run();
  const { vm: edited } = vmOf(source("power = 99"));
  expect(edited.loadSave(savedBy(vm))).toMatchObject({ ok: true });
  for (const story of [vm, edited]) {
    expect(buildDefinesContext(story.defines())["soldier"]!["kim"]).toHaveProperty("held", { $type: "weapon", $name: "axe", edge: { length: 9 } });
  }
});

test("a host's path through a block written in part reaches the kind's other fields", () => {
  const { vm } = vmOf(
    script(
      "define weapon.axe { power = 4 }",
      "define weapon.bow { power = 2 }",
      "define soldier { gear { main = weapon.axe, backup = weapon.bow, bag { size = 3 } } }",
      "define soldier.kim { gear { main { power = 9 } } }",
      "scene start",
      "  One.",
      "  {soldier.kim.gear.bag.size}",
      "end",
    ),
  );
  vm.run();
  expect(vm.defineOf(["soldier", "kim", "gear", "main"])).toEqual({ ok: true, type: "weapon", name: "axe" });
  expect(vm.defineOf(["soldier", "kim", "gear", "backup"])).toEqual({ ok: true, type: "weapon", name: "bow" });
  expect(vm.setHostField(["soldier", "kim", "gear", "bag", "size"], 8)).toMatchObject({ ok: true });
  expect(runToStop(vm).texts).toEqual(["8"]);
});

test("a store that holds a block written in part is listed with every field and takes a host's values", () => {
  const { vm } = vmOf(
    script(
      "define weapon { store power = 1, store speed = 5, edge { width = 1, length = 8 } }",
      "define weapon.axe { power = 4 }",
      "define soldier { held = weapon.axe }",
      "define soldier.kim { held { power = 9, edge { width = 2 } } }",
      "store kept = soldier.kim.held",
      "store edge = soldier.kim.held.edge",
      "scene start",
      "  One.",
      "  {soldier.kim.held.power} {soldier.kim.held.speed} {weapon.axe.speed} {soldier.kim.held.edge.width} {soldier.kim.held.edge.length} {weapon.edge.length}",
      "end",
    ),
  );
  vm.run();
  const listed = () => Object.fromEntries(vm.saveValues().values.flatMap(({ key, value }) => (/^store:(kept|edge)[.]/.test(key) ? [[key, value]] : [])));
  expect(vm.saveValues().values.map(({ key }) => key)).toEqual(expect.arrayContaining(["store:kept", "store:edge"]));
  expect(listed()).toEqual({ "store:kept.power": 9, "store:kept.speed": 5, "store:edge.width": 2, "store:edge.length": 8 });
  const applied = vm.applySaveValues([{ key: "store:kept.speed", value: 6 }, { key: "store:edge.length", value: 7 }]);
  expect(applied).toMatchObject({ skipped: [] });
  expect(listed()).toEqual({ "store:kept.power": 9, "store:kept.speed": 6, "store:edge.width": 2, "store:edge.length": 7 });
  expect(runToStop(vm).texts).toEqual(["9 6 5 2 7 8"]);
});

test("a host that was only told of a block's change lists all of its fields", () => {
  const { vm } = vmOf(
    script(
      "define item { stats { strength = 3, luck = 5 } }",
      "define item.axe { stats { strength = 4 } }",
      "function readStats()",
      "  return item.axe.stats.strength",
      "end",
      "scene start",
      "  One.",
      "  & item.axe.stats.strength = 9",
      "  Two.",
      "end",
    ),
  );
  const listed = (ids: readonly number[]) => ids.map((id) => Object.fromEntries((vm.entries(id) ?? []).map(({ key, value }) => [key, value])));
  const fields = (strength: number) => ({ strength: { kind: "value", value: strength }, luck: { kind: "value", value: 5 } });
  vm.trackChanges("on");
  vm.run();
  vm.takeChanges();
  const called = vm.callTracked("readStats", []);
  expect(listed(called.ok ? called.reads.tables : [])).toContainEqual(fields(4));
  vm.run();
  expect(listed(vm.takeChanges().tables)).toEqual([fields(9)]);
});

test.for([
  ["that setmetatable gave a metatable", ["setmetatable(item.axe.stats, { __index = { extra = 6 } })", "item.axe.stats.luck = nil"], "4 nil 6 8 20 4 6"],
  ["that setmetatable took a metatable from", ["setmetatable(item.axe.stats, { __index = { extra = 6 } })", "setmetatable(item.axe.stats, nil)", "item.axe.stats.luck = nil"], "4 nil nil 8 20 4 nil"],
] as const)("a stored block %s loads into another story with its own fields", ([, writes, shown]) => {
  const source = script(
    "define item { store stats { strength = 3, luck = 5, deep { one = 1, two = 2 } } }",
    "define item.axe { stats { strength = 4, deep { one = 8 } } }",
    "store kept = item.axe.stats",
    "scene start",
    "  One.",
    ...writes.map((write) => `  & ${write}`),
    "  & item.axe.stats.deep.two = 20",
    "  Two.",
    "  {item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.extra} {item.axe.stats.deep.one} {item.axe.stats.deep.two} {kept.strength} {kept.extra}",
    "end",
  );
  const { vm } = vmOf(source);
  vm.run();
  vm.run();
  const saved = savedBy(vm);
  expect(runToStop(vm).texts).toEqual([shown]);
  const { vm: other } = vmOf(source);
  expect(other.loadSave(saved)).toMatchObject({ ok: true });
  expect(runToStop(other).texts).toEqual([shown]);
});
