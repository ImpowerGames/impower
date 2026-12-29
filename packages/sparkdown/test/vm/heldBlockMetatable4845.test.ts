import { expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import { compileScript, errorsOf } from "../program/programHarness";
import { runToStop, script, vmOf } from "./storyVmHarness";

type Vm = ReturnType<typeof vmOf>["vm"];

const STORY = script(
  "define weapon { power = 1, marks { a = 5, b = 6, deep { x = 1, y = 2 } } }",
  "define weapon.axe { }",
  "define bag { store item = weapon.axe }",
  "define bag.one { item = weapon.axe }",
  "override bag.one { item { marks { a = 7 } } }",
  "scene start",
  "  One.",
  "  & setmetatable(bag.one.item, { __index = { extra = 3 } })",
  "  Two.",
  "  {bag.one.item.marks.a} {bag.one.item.marks.b} {bag.one.item.marks.deep.y} {bag.one.item.extra}",
  "end",
);

const publishedBy = (vm: Vm) => buildDefinesContext(vm.defines())["bag"]!["one"];

const savedBy = (vm: Vm): unknown => {
  const saved = vm.toSave("");
  if (!saved.ok) throw new Error("no save");
  return JSON.parse(saved.save).beats.map(({ variablesState, tables }: Record<string, unknown>) => ({ variablesState, tables }));
};

const stateOf = (vm: Vm) => ({ saved: savedBy(vm), published: publishedBy(vm) });

test("a held definition is published as the compiler reads it, and with every field of its blocks once setmetatable takes its name away", () => {
  const { program } = compileScript(STORY);
  expect(errorsOf(program)).toEqual([]);
  const { vm } = vmOf(STORY);
  vm.run();
  expect(publishedBy(vm)).toEqual(program.context!["bag"]!["one"]);
  expect(publishedBy(vm)).toMatchObject({ item: { $type: "weapon", $name: "axe", marks: { a: 7 } } });
  vm.run();
  expect(publishedBy(vm)).toMatchObject({ item: { marks: { a: 7, b: 6, deep: { x: 1, y: 2 } } } });
});

test("the blocks of a held definition are the same in each snapshot before and after setmetatable", () => {
  const { vm } = vmOf(STORY);
  vm.run();
  const [before, start] = [stateOf(vm), vm.capture("keyframe")];
  vm.run();
  const [after, middle] = [stateOf(vm), vm.capture("keyframe")];
  for (const [snapshot, state] of [[start, before], [middle, after], [start, before]] as const) {
    expect(vm.restore(snapshot)).toEqual({ ok: true });
    expect(stateOf(vm)).toEqual(state);
  }
  expect(runToStop(vm).texts).toEqual(["Two.", "7 6 2 3"]);
});
