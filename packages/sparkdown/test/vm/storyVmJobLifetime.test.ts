import v8 from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import type { Vm } from "../../src/vm";
import { ObjectValue } from "../../src/ts-vm/Value";
import { fixedHost, testVm } from "../engineUnderTest";
import { rootOf, runToStop, script } from "./storyVmHarness";
import { storyOf, storyVmOf } from "../tsVmInternals";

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

const leftAliveBy = (constructor: Function, use: (vm: Vm) => void): number => {
  use(testVm(ROOT, {}, fixedHost()).vm);
  const before = live(constructor);
  for (let i = 0; i < 8; i += 1) {
    use(testVm(ROOT, {}, fixedHost()).vm);
  }
  return live(constructor) - before;
};

const loadingTableOf = (vm: Vm): WeakRef<object> => {
  const hud = storyOf(vm).state.variablesState.globalEntries.get("hud") as ObjectValue;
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

  test("leaves no story alive once a VM reset after a short history is dropped", () => {
    expect(
      leftAliveBy(ProgramStory, (vm) => {
        vm.run();
        expect(vm.history().length).toBeGreaterThan(0);
        vm.reset(1);
      }),
    ).toBe(0);
  });

  test("leaves no story alive once a keyframe that follows an earlier snapshot is dropped", () => {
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
    expect(storyOf(vm).snapshots.writtenTables().length).toBeLessThan(1024);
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

const nextJob = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  live(ObjectValue);
};

describe("a live story VM across jobs", () => {
  test("lets a table the host wrote go once the story replaces the table it was written into", async () => {
    const { vm } = testVm(ROOT, {}, fixedHost());
    const payload = (() => {
      expect(vm.setGlobal("hud", {})).toEqual({ ok: true });
      expect(vm.setHostField(["hud", "loading"], { active: true })).toEqual({ ok: true });
      const hud = storyOf(vm).state.variablesState.globalEntries.get("hud") as ObjectValue;
      return new WeakRef(hud.value!.get("loading") as ObjectValue);
    })();
    expect(vm.setGlobal("hud", {})).toEqual({ ok: true });
    await nextJob();
    expect(payload.deref()).toBeUndefined();
    expect(vm.global("hud")).toEqual({ ok: true, value: {} });
  });

  test("stops naming tables the debugger listed once a run follows, after more were listed than the registry keeps", async () => {
    const { vm } = testVm(ROOT, {}, fixedHost());
    let first = -1;
    for (let i = 0; i < 2300; i += 1) {
      expect(vm.setGlobal("hud", { n: i })).toEqual({ ok: true });
      const listed = vm.variables({ kind: "globals" })!.find((variable) => variable.name === "hud")!.value;
      if (listed.kind !== "table") throw new Error("hud is not a table");
      if (i === 0) first = listed.table;
    }
    vm.run();
    await nextJob();
    expect(vm.entries(first)).toBeNull();
  });

  test("stops naming tables after a reset that released more held tables than the registry keeps", async () => {
    const { vm } = testVm(ROOT, {}, fixedHost());
    for (let i = 0; i < 1024; i += 1) {
      const made = vm.callTracked("made", []);
      if (!made.ok || made.values[0]?.kind !== "table") throw new Error("made returned no table");
      expect(vm.holdRef(made.values[0])).toBe(true);
    }
    vm.reset(1);
    const made = vm.callTracked("made", []);
    if (!made.ok || made.values[0]?.kind !== "table") throw new Error("made returned no table");
    const id = made.values[0].table;
    for (let i = 1; i < 1100; i += 1) {
      vm.callTracked("made", []);
    }
    await nextJob();
    expect(vm.entries(id)).toBeNull();
  });

  test("lets a released keyframe go although a later keyframe was bridged from it", async () => {
    const { vm } = testVm(ROOT, {}, fixedHost());
    expect(vm.setGlobal("hud", { data: "x".repeat(256 * 1024) })).toEqual({ ok: true });
    const old = vm.capture("keyframe");
    const oldSnapshot = new WeakRef(storyVmOf(vm).programSnapshotOf(old)!);
    expect(vm.setGlobal("hud", {})).toEqual({ ok: true });
    const latest = vm.capture("keyframe");
    vm.releaseSnapshot(old);
    expect(vm.canRestore(old)).toBe(false);
    await nextJob();
    expect(oldSnapshot.deref()).toBeUndefined();
    expect(storyVmOf(vm).programSnapshotOf(latest)!.link?.target.snapshot ?? null).toBeNull();
    expect(vm.restore(latest)).toEqual({ ok: true });
  });

  test("lets a released keyframe go when the next keyframe is captured after the release", async () => {
    const { vm } = testVm(ROOT, {}, fixedHost());
    const before = vm.capture("keyframe");
    const released = new WeakRef(storyVmOf(vm).programSnapshotOf(before)!);
    vm.releaseSnapshot(before);
    expect(vm.canRestore(before)).toBe(false);
    expect(vm.setGlobal("gold", 5)).toEqual({ ok: true });
    const after = vm.capture("keyframe");
    await nextJob();
    expect(released.deref()).toBeUndefined();
    expect(vm.restore(after)).toEqual({ ok: true });
    expect(vm.global("gold")).toEqual({ ok: true, value: 5 });
  });

  test("lets a released keyframe go when a save left an unnamed snapshot between it and the next keyframe", async () => {
    const { vm } = testVm(ROOT, {}, fixedHost());
    const before = vm.capture("keyframe");
    const released = new WeakRef(storyVmOf(vm).programSnapshotOf(before)!);
    expect(vm.setGlobal("gold", 5)).toEqual({ ok: true });
    expect(vm.toSaveAt(before, "1.0", "beat").ok).toBe(true);
    const after = vm.capture("keyframe");
    vm.releaseSnapshot(before);
    expect(vm.canRestore(before)).toBe(false);
    await nextJob();
    expect(released.deref()).toBeUndefined();
    expect(vm.restore(after)).toEqual({ ok: true });
    expect(vm.global("gold")).toEqual({ ok: true, value: 5 });
  });

  test("keeps nothing of the branches restored away from a kept keyframe once they are released", async () => {
    const { vm } = testVm(ROOT, {}, fixedHost());
    const kept = vm.capture("keyframe");
    const branches = Array.from({ length: 32 }, (_, i) => {
      expect(vm.setGlobal("gold", i + 2)).toEqual({ ok: true });
      const branch = vm.capture("keyframe");
      const link = storyVmOf(vm).programSnapshotOf(branch)!.link;
      if (!link) throw new Error("the branch keyframe has no bridge");
      const record = new WeakRef(link);
      vm.releaseSnapshot(branch);
      expect(vm.restore(kept)).toEqual({ ok: true });
      return record;
    });
    await nextJob();
    expect(branches.filter((record) => record.deref() !== undefined)).toHaveLength(0);
    expect(vm.canRestore(kept)).toBe(true);
  });

  test("lets a table go that only a released keyframe's bridge recorded as written", async () => {
    const { vm } = testVm(SCRATCH, {}, fixedHost());
    const before = vm.capture("keyframe");
    expect(vm.call("scratch", []).ok).toBe(true);
    const after = vm.capture("keyframe");
    const scratch = (() => {
      const link = storyVmOf(vm).programSnapshotOf(after)!.link;
      if (!link) throw new Error("the later keyframe has no bridge");
      const [table] = [...(link.target.keys.get(link)?.tables ?? [])];
      if (!table) throw new Error("the bridge recorded no written table");
      return new WeakRef(table);
    })();
    vm.releaseSnapshot(before);
    expect(vm.canRestore(before)).toBe(false);
    await nextJob();
    expect(scratch.deref()).toBeUndefined();
    expect(vm.restore(after)).toEqual({ ok: true });
  });

  test("lets a released beat snapshot go once a reset drops the history that still recorded it", async () => {
    const { vm } = testVm(SCRATCH, {}, fixedHost());
    expect(vm.run().stop.kind).toBe("beat");
    const recorded = vm.history().at(-1)!.snapshot;
    expect(vm.restore(recorded)).toEqual({ ok: true });
    const recordedSnapshot = new WeakRef(storyVmOf(vm).programSnapshotOf(recorded)!);
    const successor = vm.capture("keyframe");
    vm.releaseSnapshot(recorded);
    expect(vm.canRestore(recorded)).toBe(true);
    vm.reset(1);
    await nextJob();
    expect(recordedSnapshot.deref()).toBeUndefined();
    expect(vm.history()).toEqual([]);
    expect(vm.restore(successor)).toEqual({ ok: true });
  });
});

describe("a released beat snapshot the history stops recording", () => {
  test("lets it go and cuts the bridge into it once a rewind drops it, without anyone asking for its id", async () => {
    const { vm } = testVm(SCRATCH, {}, fixedHost());
    const start = vm.capture("keyframe");
    expect(vm.run().stop.kind).toBe("beat");
    const recorded = vm.history().at(-1)!.snapshot;
    expect(vm.restore(recorded)).toEqual({ ok: true });
    const recordedSnapshot = new WeakRef(storyVmOf(vm).programSnapshotOf(recorded)!);
    const successor = vm.capture("keyframe");
    vm.releaseSnapshot(recorded);
    expect(vm.canRestore(recorded)).toBe(true);
    expect(vm.restore(start)).toEqual({ ok: true });
    await nextJob();
    expect(recordedSnapshot.deref()).toBeUndefined();
    expect(vm.history().map((record) => record.snapshot)).toEqual([start]);
    expect(storyVmOf(vm).programSnapshotOf(successor)!.link?.target.snapshot ?? null).toBeNull();
    expect(vm.restore(successor)).toEqual({ ok: true });
  });

  test.each(["a rewind", "a reset"])(
    "lets a beat nobody owned go, with the released keyframe it came from, once %s drops it from the history",
    async (drop) => {
      const { vm } = testVm(SCRATCH, {}, fixedHost());
      const start = vm.capture("keyframe");
      expect(vm.setGlobal("gold", 10)).toEqual({ ok: true });
      const keyframe = vm.capture("keyframe");
      const keyframeSnapshot = new WeakRef(storyVmOf(vm).programSnapshotOf(keyframe)!);
      expect(vm.run().stop.kind).toBe("beat");
      const beat = new WeakRef(storyOf(vm).history.records.at(-1)!.snapshot);
      const successor = vm.capture("keyframe");
      vm.releaseSnapshot(keyframe);
      if (drop === "a rewind") {
        expect(vm.restore(start)).toEqual({ ok: true });
      } else {
        vm.reset(1);
      }
      await nextJob();
      expect(beat.deref()).toBeUndefined();
      expect(keyframeSnapshot.deref()).toBeUndefined();
      expect(vm.canRestore(keyframe)).toBe(false);
      expect(vm.restore(successor)).toEqual({ ok: true });
    },
  );
});

describe("a beat snapshot nobody owned that a keyframe bridged to", () => {
  test("loses the bridge into it once the beat that depended on it also leaves the history", async () => {
    const { vm } = testVm(THREE_BEATS, { rewindBeats: 2 }, fixedHost());
    expect(vm.run({ steps: 1 }).stop.kind).toBe("stepLimit");
    const kept = vm.capture("keyframe");
    const first = vm.history()[0]!.snapshot;
    const firstSnapshot = new WeakRef(storyVmOf(vm).programSnapshotOf(first)!);
    expect(storyVmOf(vm).programSnapshotOf(kept)!.link?.target.snapshot).toBe(firstSnapshot.deref());
    expect(vm.restore(first)).toEqual({ ok: true });
    expect(vm.run().stop.kind).toBe("beat");
    expect(vm.run().stop.kind).toBe("beat");
    expect(vm.history().map((record) => record.snapshot)).not.toContain(first);
    vm.reset(1);
    await nextJob();
    expect(storyVmOf(vm).programSnapshotOf(kept)!.link?.target.snapshot ?? null).toBeNull();
    expect(vm.restore(kept)).toEqual({ ok: true });
  });

  test("is let go, with the released keyframe it came from, when it enters and leaves the history within one run", async () => {
    const { vm } = testVm(THREE_BEATS, { rewindBeats: 1 }, fixedHost());
    const keyframe = vm.capture("keyframe");
    const keyframeSnapshot = new WeakRef(storyVmOf(vm).programSnapshotOf(keyframe)!);
    for (let i = 0; i < 63; i += 1) {
      expect(vm.setGlobal("gold", i + 2)).toEqual({ ok: true });
      vm.releaseSnapshot(vm.capture("delta"));
    }
    expect(vm.setGlobal("gold", 99)).toEqual({ ok: true });
    expect(vm.run().stop.kind).toBe("beat");
    const ended = storyOf(vm).history.records.at(-1)!.snapshot;
    expect(ended.keyframe).toBe(ended);
    expect(ended.link?.target.snapshot ?? null).toBeNull();
    vm.releaseSnapshot(keyframe);
    expect(vm.canRestore(keyframe)).toBe(false);
    await nextJob();
    expect(keyframeSnapshot.deref()).toBeUndefined();
  });
});

const THREE_BEATS = rootOf(
  script("store gold = 1", "scene start", "  First.", "  & gold = 2", "  Second.", "  & gold = 3", "  Third.", "end"),
);

const SCRATCH = rootOf(
  script("store gold = 1", "scene start", "  Start.", "end", "", "function scratch()", "  local temp = {marker = 0}", "  temp.marker = 91", "end"),
);

const REPLAY = rootOf(
  script(
    "store gold = 1",
    "store hud = {active = false}",
    "scene start",
    "  Entry.",
    "  & hud.mark = 1",
    "  & spin()",
    "  choose",
    "    * North",
    "      Northward.",
    "    * South",
    "      Southward.",
    "  end",
    "  fin",
    "end",
    "",
    "function spin()",
    "  for i = 1, 2000 do",
    "  end",
    "end",
  ),
);

describe("a load that a host callback breaks during its choice replay", () => {
  const saveAfterChoosing = (index: number): string => {
    const { vm } = testVm(REPLAY, {}, fixedHost());
    expect(runToStop(vm).last.stop.kind).toBe("choices");
    expect(vm.choose(index)).toMatchObject({ ok: true });
    const saved = vm.toSave("choice");
    if (!saved.ok) throw new Error("no save");
    return saved.save;
  };

  test.each(["past the keyframes a bridge reaches", "past a released keyframe"])(
    "leaves the story, its history and the host's fields as they were, restoring %s",
    (cut) => {
      const incoming = saveAfterChoosing(0);
      const failure = new Error("host callback failed during replay");
      let replaying = false;
      const { vm } = testVm(
        REPLAY,
        {},
        fixedHost({
          progress: () => {
            if (replaying) throw failure;
          },
        }),
      );
      expect(runToStop(vm).last.stop.kind).toBe("choices");
      expect(vm.choose(1)).toMatchObject({ ok: true });
      expect(vm.run({ steps: 1 }).stop.kind).toBe("stepLimit");
      expect(vm.setGlobal("gold", 97)).toEqual({ ok: true });
      const original = vm.capture("keyframe");
      vm.capture("keyframe");
      if (cut === "past a released keyframe") {
        vm.releaseSnapshot(original);
        expect(vm.canRestore(original)).toBe(false);
      } else {
        for (let i = 0; i < 8; i += 1) vm.capture("keyframe");
      }
      for (let i = 0; i < 63; i += 1) vm.capture("delta");
      const standing = vm.standing();
      const history = vm.history();
      expect(vm.setHostField(["hud", "active"], true)).toEqual({ ok: true });
      const hud = vm.global("hud");
      replaying = true;
      expect(() => vm.loadSave(incoming)).toThrow(failure);
      replaying = false;
      expect(vm.standing()).toEqual(standing);
      expect(vm.history()).toEqual(history);
      expect(vm.global("gold")).toEqual({ ok: true, value: 97 });
      expect(vm.global("hud")).toEqual(hud);
    },
  );
});
