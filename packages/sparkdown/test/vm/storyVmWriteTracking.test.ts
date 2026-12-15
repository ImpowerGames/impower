import { describe, expect, test } from "vitest";
import { runToStop, script, vmOf } from "./storyVmHarness";

const STORY = script(
  "store count = 0",
  "store bag = {n = 0}",
  "scene start",
  "  & count = count + 1",
  "  & bag.n = 1",
  "  -> room",
  "end",
  "scene room",
  "  Rolled {math.random(1, 6)}.",
  "end",
);

const EMPTY = { globals: [], tables: [], captures: 0, visits: [], calls: 0, random: false };

describe("the story VM's write tracking over ProgramStory", () => {
  test("summarises what a stretch of running wrote and visited, and begins an empty summary", () => {
    const { vm } = vmOf(STORY);
    expect(vm.takeWriteSummary()).toEqual(EMPTY);
    vm.trackWrites("on");
    runToStop(vm);
    const summary = vm.takeWriteSummary();
    expect(summary.globals).toEqual(["count"]);
    expect(summary.tables).toHaveLength(1);
    expect(vm.entries(summary.tables[0]!)).toEqual([{ key: "n", value: { kind: "value", value: 1 } }]);
    expect(summary.visits.length).toBeGreaterThan(0);
    expect(summary.calls).toBeGreaterThan(0);
    expect(summary.random).toBe(true);
    expect(vm.takeWriteSummary()).toEqual(EMPTY);

    vm.setGlobal("count", 3);
    expect(vm.takeWriteSummary().globals).toEqual(["count"]);
    vm.trackWrites("off");
    vm.setGlobal("count", 4);
    expect(vm.takeWriteSummary()).toEqual(EMPTY);
  });

  test("turns tracking off when the story is reset", () => {
    const { vm } = vmOf(STORY);
    vm.trackWrites("on");
    vm.reset(2);
    vm.setGlobal("count", 1);
    expect(vm.takeWriteSummary()).toEqual(EMPTY);
  });
});
