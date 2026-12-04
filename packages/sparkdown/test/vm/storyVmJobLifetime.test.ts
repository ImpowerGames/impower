import v8 from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/program/ProgramStory";
import type { StoryVm } from "../../src/program/storyVm/StoryVm";
import { ObjectValue } from "../../src/runtime/Value";
import { fixedHost, testVm } from "../engineUnderTest";
import { rootOf, runToStop, script } from "./storyVmHarness";

const STORY = script(
  "store hud = {loading = {active = false}}",
  "store gold = 1",
  "scene start",
  "  First.",
  "  & hud.loading.active = true",
  "  & gold = 2",
  "  Second.",
  "  & hud.loading.active = false",
  "  Third.",
  "end",
  "",
  "function made()",
  '  return {name = "Ada", loading = hud.loading}',
  "end",
);

const ROOT = rootOf(STORY);

const live = (constructor: Function): number => {
  v8.setFlagsFromString("--expose-gc");
  (runInNewContext("gc") as () => void)();
  return v8.queryObjects(constructor, { format: "count" }) as number;
};

const leftAliveBy = (constructor: Function, use: (vm: StoryVm) => void): number => {
  use(testVm(ROOT, {}, fixedHost()).vm);
  const before = live(constructor);
  for (let i = 0; i < 8; i += 1) {
    use(testVm(ROOT, {}, fixedHost()).vm);
  }
  return live(constructor) - before;
};

const loadingTableOf = (vm: StoryVm): WeakRef<object> => {
  const hud = vm.story.state.variablesState.globalEntries.get("hud") as ObjectValue;
  return new WeakRef((hud.value!.get("loading") as ObjectValue).value!);
};

describe("a dropped story VM within one job", () => {
  test("leaves no story alive once the snapshots it handed out are dropped", () => {
    expect(
      leftAliveBy(ProgramStory, (vm) => {
        vm.run();
        const snapshot = vm.capture("delta");
        vm.history();
        expect(vm.snapshotNeeds(snapshot)).not.toBeNull();
        vm.run();
        expect(vm.restore(snapshot)).toEqual({ ok: true });
      }),
    ).toBe(0);
  });

  test("leaves no story alive once a keyframe that follows an earlier image is dropped", () => {
    expect(
      leftAliveBy(ProgramStory, (vm) => {
        vm.run();
        vm.capture("delta");
        vm.run();
        const keyframe = vm.capture("keyframe");
        vm.releaseSnapshot(keyframe);
      }),
    ).toBe(0);
  });

  test("leaves no story table alive once the tables it wrote and listed are dropped", () => {
    expect(
      leftAliveBy(ObjectValue, (vm) => {
        vm.run();
        const before = vm.capture("delta");
        runToStop(vm, {}, ["ended"]);
        vm.restore(before);
        const made = vm.callTracked("made", []);
        if (!made.ok || made.values[0]?.kind !== "table") throw new Error("made returned no table");
        const ref = made.values[0];
        expect(vm.holdRef(ref)).toBe(true);
        expect(vm.entries(ref.table)).not.toBeNull();
        vm.releaseRef(ref);
        expect(vm.setHostField(["hud", "loading", "active"], true)).toEqual({ ok: true });
        vm.restore(before);
      }),
    ).toBe(0);
  });

  test("keeps pristine copies only of written tables that are still alive once many were written", async () => {
    const { vm } = testVm(ROOT, {}, fixedHost());
    for (let i = 0; i < 1100; i += 1) {
      vm.run();
      vm.releaseSnapshot(vm.capture("delta"));
      vm.run();
      vm.reset(1);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    live(ObjectValue);
    expect(vm.story.images.writtenTables().length).toBeLessThan(1024);
  });

  test("lets a table the host wrote into go once the story replaces it, and still writes the host's field into the table that replaced it", async () => {
    const { vm } = testVm(ROOT, {}, fixedHost());
    expect(vm.setGlobal("hud", { loading: { active: false } })).toEqual({ ok: true });
    expect(vm.setHostField(["hud", "loading", "active"], true)).toEqual({ ok: true });
    const loading = loadingTableOf(vm);
    expect(vm.setGlobal("hud", { loading: { active: false } })).toEqual({ ok: true });
    expect(vm.setHostField(["hud", "loading", "active"], true)).toEqual({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    live(ObjectValue);
    expect(loading.deref()).toBeUndefined();
    expect(vm.global("hud")).toEqual({ ok: true, value: { loading: { active: true } } });
  });
});
