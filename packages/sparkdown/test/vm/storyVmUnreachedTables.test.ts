import v8 from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";
import { MAX_BRIDGED_KEYFRAMES } from "../../src/program/ProgramImages";
import type { StoryVm } from "../../src/program/storyVm/StoryVm";
import type { ValueRef } from "../../src/vm";
import { script, vmOf } from "./storyVmHarness";

const STORY = script('store listed = { name = "Ada" }', "scene start", "  First.", "  Second.", "  Third.", "end");

type Table = Extract<ValueRef, { kind: "table" }>;

const nextJobAndCollect = async () => {
  v8.setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  await new Promise((resolve) => setTimeout(resolve, 0));
  gc();
  await new Promise((resolve) => setTimeout(resolve, 0));
  gc();
};

const heldAndUnreached = (vm: StoryVm): Table => {
  vm.run();
  const listed = vm.variables({ kind: "globals" })?.find(({ name }) => name === "listed")?.value as Table;
  expect(vm.holdRef(listed)).toBe(true);
  expect(vm.setEntry(listed.table, "name", "Grace")).toEqual({ ok: true });
  expect(vm.setGlobal("listed", null)).toEqual({ ok: true });
  return listed;
};

const nameIn = (vm: StoryVm, table: Table) => vm.entries(table.table);

const GRACE = [{ key: "name", value: { kind: "value", value: "Grace" } }];

describe("a host-held table the restored image does not reach", () => {
  test("keeps the contents it had at capture through a whole restore once the images between were collected", async () => {
    const { vm } = vmOf(STORY);
    const listed = heldAndUnreached(vm);
    const fork = vm.capture("keyframe");
    for (let i = 0; i < 2; i += 1) {
      vm.releaseSnapshot(vm.capture("delta"));
      vm.releaseSnapshot(vm.capture("keyframe"));
    }
    await nextJobAndCollect();
    const before = vm.story.images.stats.wholeRestores;
    expect(vm.restore(fork)).toEqual({ ok: true });
    expect(vm.story.images.stats.wholeRestores - before).toBe(1);
    expect(nameIn(vm, listed)).toEqual(GRACE);
  });

  test("gets back the contents it had at capture through a whole restore after the host wrote it", () => {
    const { vm } = vmOf(STORY);
    const listed = heldAndUnreached(vm);
    const fork = vm.capture("keyframe");
    expect(vm.setEntry(listed.table, "name", "Hopper")).toEqual({ ok: true });
    for (let i = 0; i <= MAX_BRIDGED_KEYFRAMES; i += 1) {
      vm.capture("keyframe");
    }
    const before = vm.story.images.stats.wholeRestores;
    expect(vm.restore(fork)).toEqual({ ok: true });
    expect(vm.story.images.stats.wholeRestores - before).toBe(1);
    expect(nameIn(vm, listed)).toEqual(GRACE);
  });

  test("gets back the contents it had at capture through a bridged restore after the host wrote it", () => {
    const { vm } = vmOf(STORY);
    const listed = heldAndUnreached(vm);
    const fork = vm.capture("keyframe");
    expect(vm.setEntry(listed.table, "name", "Hopper")).toEqual({ ok: true });
    vm.capture("delta");
    vm.capture("keyframe");
    const before = vm.story.images.stats.wholeRestores;
    expect(vm.restore(fork)).toEqual({ ok: true });
    expect(vm.story.images.stats.wholeRestores - before).toBe(0);
    expect(nameIn(vm, listed)).toEqual(GRACE);
  });

  test("gets back the contents it had when a delta was captured, through either restore path", () => {
    const run = (whole: boolean) => {
      const { vm } = vmOf(STORY);
      const listed = heldAndUnreached(vm);
      vm.capture("keyframe");
      const delta = vm.capture("delta");
      expect(vm.setEntry(listed.table, "name", "Hopper")).toEqual({ ok: true });
      for (let i = 0; i <= (whole ? MAX_BRIDGED_KEYFRAMES : 0); i += 1) {
        vm.capture("keyframe");
      }
      const before = vm.story.images.stats.wholeRestores;
      expect(vm.restore(delta)).toEqual({ ok: true });
      expect(vm.story.images.stats.wholeRestores - before).toBe(whole ? 1 : 0);
      return nameIn(vm, listed);
    };
    expect(run(true)).toEqual(GRACE);
    expect(run(false)).toEqual(GRACE);
  });
});
