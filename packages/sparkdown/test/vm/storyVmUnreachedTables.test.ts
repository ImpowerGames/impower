import v8 from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";
import { MAX_BRIDGED_KEYFRAMES } from "../../src/ts-vm/ProgramSnapshots";
import type { ObjectValue } from "../../src/ts-vm/Value";
import type { ValueRef, Vm } from "../../src/vm";
import { script, vmOf } from "./storyVmHarness";
import { storyOf } from "../tsVmInternals";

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

const heldAndUnreached = (vm: Vm): Table => {
  vm.run();
  const listed = vm.variables({ kind: "globals" })?.find(({ name }) => name === "listed")?.value as Table;
  expect(vm.holdRef(listed)).toBe(true);
  expect(vm.setEntry(listed.table, "name", "Grace")).toEqual({ ok: true });
  expect(vm.setGlobal("listed", null)).toEqual({ ok: true });
  return listed;
};

const nameIn = (vm: Vm, table: Table) => vm.entries(table.table);

const GRACE = [{ key: "name", value: { kind: "value", value: "Grace" } }];

describe("a host-held table the restored snapshot does not reach", () => {
  test("keeps the contents it had at capture through a whole restore once the snapshots between were collected", async () => {
    const { vm } = vmOf(STORY);
    const listed = heldAndUnreached(vm);
    const fork = vm.capture("keyframe");
    for (let i = 0; i < 2; i += 1) {
      vm.releaseSnapshot(vm.capture("delta"));
      vm.releaseSnapshot(vm.capture("keyframe"));
    }
    await nextJobAndCollect();
    const before = storyOf(vm).snapshots.stats.wholeRestores;
    expect(vm.restore(fork)).toEqual({ ok: true });
    expect(storyOf(vm).snapshots.stats.wholeRestores - before).toBe(1);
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
    const before = storyOf(vm).snapshots.stats.wholeRestores;
    expect(vm.restore(fork)).toEqual({ ok: true });
    expect(storyOf(vm).snapshots.stats.wholeRestores - before).toBe(1);
    expect(nameIn(vm, listed)).toEqual(GRACE);
  });

  test("gets back the contents it had at capture through a bridged restore after the host wrote it", () => {
    const { vm } = vmOf(STORY);
    const listed = heldAndUnreached(vm);
    const fork = vm.capture("keyframe");
    expect(vm.setEntry(listed.table, "name", "Hopper")).toEqual({ ok: true });
    vm.capture("delta");
    vm.capture("keyframe");
    const before = storyOf(vm).snapshots.stats.wholeRestores;
    expect(vm.restore(fork)).toEqual({ ok: true });
    expect(storyOf(vm).snapshots.stats.wholeRestores - before).toBe(0);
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
      const before = storyOf(vm).snapshots.stats.wholeRestores;
      expect(vm.restore(delta)).toEqual({ ok: true });
      expect(storyOf(vm).snapshots.stats.wholeRestores - before).toBe(whole ? 1 : 0);
      return nameIn(vm, listed);
    };
    expect(run(true)).toEqual(GRACE);
    expect(run(false)).toEqual(GRACE);
  });

  test("shares one copy between keyframes captured while it is not written", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const table = storyOf(vm).state.variablesState.globalEntries.get("listed") as ObjectValue;
    const listed = heldAndUnreached(vm);
    const first = storyOf(vm).capture(true);
    storyOf(vm).capture(false);
    const second = storyOf(vm).capture(true);
    expect(second.unreached!.tables.get(table)).toBe(first.unreached!.tables.get(table));
    expect(vm.setEntry(listed.table, "name", "Hopper")).toEqual({ ok: true });
    const third = storyOf(vm).capture(true);
    expect(third.unreached!.tables.get(table)).not.toBe(first.unreached!.tables.get(table));
  });
});

const CLOSURES = script(
  "store bump = nil",
  "store peek = nil",
  "scene start",
  "  local function make()",
  "    local n = 0",
  "    bump = function() n = n + 1 end",
  "    peek = function() return n end",
  "  end",
  "  & make()",
  "  & bump()",
  "  First.",
  "  Second.",
  "end",
  "",
  "function apply(f)",
  "  return f()",
  "end",
);

type Fn = Extract<ValueRef, { kind: "function" }>;

describe("a closed cell that only host-held closures reach", () => {
  const held = (vm: Vm) => {
    vm.run();
    const globals = vm.variables({ kind: "globals" }) ?? [];
    const [bump, peek] = ["bump", "peek"].map((name) => globals.find((v) => v.name === name)?.value as Fn);
    expect(vm.holdRef(bump!)).toBe(true);
    expect(vm.holdRef(peek!)).toBe(true);
    const apply = (f: Fn) => vm.callTracked("apply", [{ kind: "function", function: f.function }]);
    expect(apply(bump!)).toMatchObject({ ok: true });
    expect(vm.setGlobal("bump", null)).toEqual({ ok: true });
    expect(vm.setGlobal("peek", null)).toEqual({ ok: true });
    return { bump: () => apply(bump!), peek: () => apply(peek!) };
  };

  test("gets back the value it held at capture through either restore path", () => {
    const run = (whole: boolean) => {
      const { vm } = vmOf(CLOSURES);
      const cell = held(vm);
      expect(cell.peek()).toMatchObject({ ok: true, values: [{ kind: "value", value: 2 }] });
      const fork = vm.capture("keyframe");
      expect(cell.bump()).toMatchObject({ ok: true });
      expect(cell.peek()).toMatchObject({ ok: true, values: [{ kind: "value", value: 3 }] });
      for (let i = 0; i <= (whole ? MAX_BRIDGED_KEYFRAMES : 0); i += 1) {
        vm.capture("keyframe");
      }
      const before = storyOf(vm).snapshots.stats.wholeRestores;
      expect(vm.restore(fork)).toEqual({ ok: true });
      expect(storyOf(vm).snapshots.stats.wholeRestores - before).toBe(whole ? 1 : 0);
      return cell.peek();
    };
    expect(run(true)).toMatchObject({ ok: true, values: [{ kind: "value", value: 2 }] });
    expect(run(false)).toMatchObject({ ok: true, values: [{ kind: "value", value: 2 }] });
  });
});
