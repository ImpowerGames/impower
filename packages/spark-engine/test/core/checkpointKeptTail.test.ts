import { describe, expect, test } from "vitest";
import { CheckpointStore } from "../../src/game/core/classes/CheckpointStore";
import { RuntimeState } from "../../src/game/core/classes/RuntimeState";

function keptStore(keptLimit: number) {
  const live = { state: new RuntimeState() };
  const released: number[] = [];
  let snapshots = 0;
  const reuse: number[] = [];
  const store = new CheckpointStore<number, string>(
    {
      captureBeat: () => reuse.shift() ?? ++snapshots,
      releaseSnapshot: (snapshot) => {
        released.push(snapshot);
      },
      snapshotNeeds: () => [],
      snapshotsSize: () => 0,
      saveWithoutStory: () => ({
        json: JSON.stringify({
          modules: {},
          runtime: live.state.toJSONWithoutCollections(),
        }),
        parts: [],
      }),
      saveOf: () => null,
      durableExecuted: (executed) => executed,
      snapshotRuntime: () => live.state.snapshotFull(),
      drainRuntime: () => live.state.drainDeltas(),
    },
    { baseInterval: 4, keptLimit },
  );
  const capture = (n: number) => {
    live.state.recordExecution(1000 + n);
    if (n % 3 === 0) {
      live.state.choicesEncountered.push({ options: [`a${n}`], selected: 0 });
    }
    store.capture();
  };
  const runtimeOf = (i: number) =>
    store.snapshotAt(i)!.save["runtime"] as string;
  return { store, released, capture, runtimeOf, reuse };
}

describe("the checkpoints a store keeps aside", () => {
  test("are counted against the stated limit, and the ones past it are released at once", () => {
    const { store, released, capture } = keptStore(4);
    for (let n = 0; n < 12; n += 1) {
      capture(n);
    }
    store.keep(3, () => "route", (index) => index * 10);
    expect(store.length).toBe(3);
    expect(store.kept).toEqual({ from: 3, length: 4, route: "route" });
    expect(released.sort((a, b) => a - b)).toEqual([8, 9, 10, 11, 12]);
    expect(store.keptSnapshotOf(6)).toBe(7);
    expect(store.keptSnapshotOf(7)).toBeUndefined();
    expect(store.keptMarkOf(5)).toBe(50);
  });

  test("are all released when dropped, and when the store is cut below them", () => {
    const dropped = keptStore(100);
    for (let n = 0; n < 10; n += 1) {
      dropped.capture(n);
    }
    dropped.store.keep(4, () => "route", (index) => index);
    expect(dropped.released).toEqual([]);
    dropped.store.dropKept();
    expect(dropped.store.kept).toBeNull();
    expect(dropped.released.sort((a, b) => a - b)).toEqual([5, 6, 7, 8, 9, 10]);

    const cut = keptStore(100);
    for (let n = 0; n < 10; n += 1) {
      cut.capture(n);
    }
    cut.store.keep(6, () => "route", (index) => index);
    cut.store.truncate(6);
    expect(cut.store.kept).not.toBeNull();
    expect(cut.released).toEqual([]);
    cut.store.truncate(2);
    expect(cut.store.kept).toBeNull();
    expect(cut.released.sort((a, b) => a - b)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test("come back in place of the checkpoints captured after them, with the collections each held", () => {
    const { store, released, capture, runtimeOf } = keptStore(100);
    for (let n = 0; n < 14; n += 1) {
      capture(n);
    }
    const original = Array.from({ length: 14 }, (_, i) => runtimeOf(i));
    store.keep(5, () => "route", (index) => index * 10);
    for (let n = 100; n < 103; n += 1) {
      capture(n);
    }
    expect(store.length).toBe(8);
    const marks = store.restoreKept(10);
    expect(marks).toEqual([50, 60, 70, 80, 90, 100]);
    expect(released.sort((a, b) => a - b)).toEqual([15, 16, 17]);
    expect(store.length).toBe(11);
    expect(store.kept).toEqual({ from: 11, length: 3, route: "route" });
    for (let i = 0; i < 11; i += 1) {
      expect(store.snapshotOf(i)).toBe(i + 1);
      expect(runtimeOf(i), `checkpoint ${i}`).toBe(original[i]);
    }
  });

  test("take in the checkpoints a later cut sets aside before them", () => {
    const { store, capture, runtimeOf } = keptStore(100);
    for (let n = 0; n < 12; n += 1) {
      capture(n);
    }
    const original = Array.from({ length: 12 }, (_, i) => runtimeOf(i));
    store.keep(8, () => "first", (index) => index);
    capture(200);
    store.keep(3, () => "second", (index) => index);
    expect(store.kept).toEqual({ from: 3, length: 9, route: "first" });
    expect(store.restoreKept(11)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11]);
    for (let i = 0; i < 12; i += 1) {
      expect(runtimeOf(i), `checkpoint ${i}`).toBe(original[i]);
    }
    expect(store.kept).toBeNull();
  });

  test("leave the first one still kept able to rebuild its collections after the live checkpoints before it fold", () => {
    const { store, capture, runtimeOf } = keptStore(100);
    for (let n = 0; n < 14; n += 1) {
      capture(n);
    }
    const original = Array.from({ length: 14 }, (_, i) => runtimeOf(i));
    store.keep(5, () => "route", (index) => index);
    capture(100);
    store.restoreKept(10);
    for (let n = 200; n < 203; n += 1) {
      capture(n);
    }
    expect(store.fold(0, 0).length).toBeGreaterThan(0);
    expect(store.isFolded(10)).toBe(true);
    expect(store.restoreKept(13)).toEqual([11, 12, 13]);
    for (let i = 11; i < 14; i += 1) {
      expect(runtimeOf(i), `checkpoint ${i}`).toBe(original[i]);
    }
  });

  test("are dropped, without releasing it, when a capture hands back a snapshot one of them holds", () => {
    const { store, released, capture, reuse } = keptStore(100);
    for (let n = 0; n < 8; n += 1) {
      capture(n);
    }
    store.keep(3, () => "route", (index) => index);
    reuse.push(5);
    capture(100);
    expect(store.kept).toBeNull();
    expect(store.snapshotOf(3)).toBe(5);
    expect(released.sort((a, b) => a - b)).toEqual([4, 6, 7, 8]);
  });
});
