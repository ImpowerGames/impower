import { describe, expect, test } from "vitest";
import { CheckpointStore } from "../../src/game/core/classes/CheckpointStore";
import { KEPT_ROUTE_LIMIT } from "../../src/game/core/classes/KeptCheckpoints";
import { RuntimeState } from "../../src/game/core/classes/RuntimeState";
import { leavingRun } from "../harness/leavingRun";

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
  const captureAll = (from: number, to: number) => {
    for (let n = from; n < to; n += 1) {
      capture(n);
    }
  };
  const runtimes = () =>
    Array.from({ length: store.length }, (_, i) => runtimeOf(i));
  const kept = () => store.kept.map(({ route, length }) => [route, length]);
  const keptRun = (route: string) =>
    store.kept.find((run) => run.route === route)!;
  const sorted = () => released.toSorted((a, b) => a - b);
  return {
    store,
    live,
    capture,
    captureAll,
    runtimes,
    runtimeOf,
    reuse,
    kept,
    keptRun,
    sorted,
  };
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => from + i);

describe("the checkpoints a store keeps aside", () => {
  test("are counted against the stated limit, and the ones past it are released at once", () => {
    const { store, captureAll, kept, keptRun, sorted } = keptStore(4);
    captureAll(0, 12);
    store.keep(3, leavingRun("route"));
    expect(store.length).toBe(3);
    expect(kept()).toEqual([["route", 7]]);
    expect(sorted()).toEqual([8, 9, 10, 11, 12]);
    expect(keptRun("route").snapshotOf(6)).toBe(7);
    expect(keptRun("route").snapshotOf(7)).toBeUndefined();
    expect(keptRun("route").markOf(5)).toBe(50);
  });

  test("are all released when dropped, and when the store is cut below them", () => {
    const dropped = keptStore(100);
    dropped.captureAll(0, 10);
    dropped.store.keep(4, leavingRun("route"));
    expect(dropped.sorted()).toEqual([]);
    dropped.store.dropKept();
    expect(dropped.kept()).toEqual([]);
    expect(dropped.sorted()).toEqual([5, 6, 7, 8, 9, 10]);

    const cut = keptStore(100);
    cut.captureAll(0, 10);
    cut.store.keep(6, leavingRun("route"));
    cut.store.truncate(6);
    expect(cut.kept()).toEqual([["route", 10]]);
    expect(cut.sorted()).toEqual([]);
    cut.store.truncate(2);
    expect(cut.kept()).toEqual([]);
    expect(cut.sorted()).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test("come back in place of the checkpoints captured after them, with the collections each held", () => {
    const { store, captureAll, runtimes, keptRun, sorted } = keptStore(100);
    captureAll(0, 14);
    const original = runtimes();
    store.keep(5, leavingRun("route"));
    captureAll(100, 103);
    expect(store.length).toBe(8);
    expect(
      store.restoreKept(
        keptRun("route"),
        10,
        leavingRun("other", { coveredBy: ["route"] }),
      ),
    ).toEqual({ from: 5, marks: [50, 60, 70, 80, 90, 100] });
    expect(sorted()).toEqual([15, 16, 17]);
    expect(range(0, store.length).map((i) => store.snapshotOf(i))).toEqual(
      range(1, 12),
    );
    expect(runtimes()).toEqual(original.slice(0, 11));
  });

  test("stay whole when a later cut of the same route sets more of it aside", () => {
    const { store, capture, captureAll, runtimes, kept, keptRun } =
      keptStore(100);
    captureAll(0, 12);
    const original = runtimes();
    store.keep(8, leavingRun("first"));
    capture(200);
    store.keep(3, leavingRun("second", { coveredBy: ["first"] }));
    expect(kept()).toEqual([["first", 12]]);
    expect(
      store.restoreKept(keptRun("first"), 11, leavingRun("other")),
    ).toEqual({ from: 3, marks: range(3, 12).map((i) => i * 10) });
    expect(runtimes()).toEqual(original);
  });

  test("give way to a longer run of the same route", () => {
    const { store, captureAll, kept, sorted } = keptStore(100);
    captureAll(0, 6);
    store.keep(3, leavingRun("short"));
    captureAll(100, 110);
    store.keep(3, leavingRun("long", { covers: ["short"] }));
    expect(kept()).toEqual([["long", 13]]);
    expect(sorted()).toEqual([4, 5, 6]);
  });

  test("keep the marks they were set aside with when another run that shares them is set aside", () => {
    const { store, captureAll, keptRun } = keptStore(100);
    captureAll(0, 8);
    store.keep(4, leavingRun("first"));
    captureAll(100, 104);
    store.keep(4, leavingRun("second", { markAt: (index) => index * 7 }));
    const marks = (route: string) =>
      range(0, 8).map((i) => keptRun(route).markOf(i));
    expect(marks("first")).toEqual([0, 10, 20, 30, 40, 50, 60, 70]);
    expect(marks("second")).toEqual([0, 10, 20, 30, 28, 35, 42, 49]);
  });

  test("leave every run able to rebuild its collections after the checkpoints they share fold", () => {
    const { store, live, captureAll, runtimes, keptRun } = keptStore(100);
    captureAll(0, 6);
    const shared = live.state;
    const executed = shared.snapshotFull();
    captureAll(6, 14);
    const first = runtimes();
    store.keep(6, leavingRun("first"));
    live.state = new RuntimeState();
    for (const address of range(1000, 1006)) {
      live.state.recordExecution(address);
    }
    live.state.choicesEncountered.push(...executed.ce);
    live.state.drainDeltas();
    captureAll(200, 212);
    const second = runtimes();
    expect(store.fold(0, 0)).toEqual(expect.arrayContaining([4, 5]));
    const standing = range(0, store.length).filter((i) => !store.isFolded(i));
    for (const i of standing) {
      expect(store.snapshotAt(i)!.save["runtime"]).toBe(second[i]);
    }
    store.restoreKept(keptRun("first"), 13, leavingRun("second"));
    for (const i of range(0, 14).filter((i) => !store.isFolded(i))) {
      expect(store.snapshotAt(i)!.save["runtime"]).toBe(first[i]);
    }
    expect(store.isFolded(5)).toBe(true);
    expect(store.isFolded(6)).toBe(false);
  });

  test("keep a snapshot two runs hold until neither holds it", () => {
    const { store, capture, captureAll, kept, reuse, sorted } = keptStore(100);
    captureAll(0, 8);
    store.keep(3, leavingRun("route"));
    reuse.push(5);
    capture(100);
    expect(kept()).toEqual([["route", 8]]);
    expect(store.snapshotOf(3)).toBe(5);
    store.dropKept();
    expect(sorted()).toEqual([4, 6, 7, 8]);
    store.truncate(3);
    expect(sorted()).toEqual([4, 5, 6, 7, 8]);
  });
});

describe("the runs a store keeps side by side", () => {
  test("each come back whole, in turn", () => {
    const { store, captureAll, runtimes, kept, keptRun, sorted } =
      keptStore(100);
    captureAll(0, 12);
    const original = { first: runtimes(), second: [] as string[] };
    store.keep(5, leavingRun("first"));
    captureAll(100, 104);
    original.second = runtimes();
    store.restoreKept(keptRun("first"), 11, leavingRun("second"));
    for (const [back, left] of [
      ["second", "first"],
      ["first", "second"],
      ["second", "first"],
    ] as const) {
      expect(kept()).toEqual([
        [left, original[left].length],
        [back, original[back].length],
      ]);
      const { length } = keptRun(back);
      expect(
        store.restoreKept(
          keptRun(back),
          length - 1,
          leavingRun(left, { coveredBy: [left] }),
        )!.from,
      ).toBe(5);
      expect(runtimes()).toEqual(original[back]);
    }
    expect(sorted()).toEqual([]);
  });

  test("share the one limit, and the run used longest ago loses its end first", () => {
    const { store, captureAll, kept, sorted } = keptStore(10);
    captureAll(0, 10);
    store.keep(4, leavingRun("first"));
    captureAll(100, 108);
    store.keep(4, leavingRun("second"));
    expect(kept()).toEqual([
      ["second", 12],
      ["first", 6],
    ]);
    expect(sorted()).toEqual([7, 8, 9, 10]);
    captureAll(200, 210);
    store.keep(4, leavingRun("third"));
    expect(kept()).toEqual([["third", 14]]);
    expect(sorted()).toEqual(range(5, 19));
  });

  test("count what they share with each other once, and nothing that is live", () => {
    const { store, captureAll, kept, keptRun, sorted } = keptStore(10);
    captureAll(0, 12);
    store.keep(8, leavingRun("first"));
    captureAll(100, 104);
    store.keep(4, leavingRun("second"));
    expect(kept()).toEqual([
      ["second", 12],
      ["first", 10],
    ]);
    expect(sorted()).toEqual([11, 12]);
    store.restoreKept(keptRun("first"), 9, leavingRun("other"));
    captureAll(200, 206);
    expect(sorted()).toEqual([11, 12]);
  });

  test("are no more than the stated number of routes", () => {
    const { store, captureAll, kept, sorted } = keptStore(1000);
    captureAll(0, 3);
    for (let n = 0; n < KEPT_ROUTE_LIMIT + 2; n += 1) {
      captureAll(100 * n, 100 * n + 1);
      store.keep(3, leavingRun(`route ${n}`));
    }
    expect(kept()).toHaveLength(KEPT_ROUTE_LIMIT);
    expect(kept()[0]).toEqual([`route ${KEPT_ROUTE_LIMIT + 1}`, 4]);
    expect(sorted()).toEqual([4, 5]);
  });

  test("are never brought back once dropped", () => {
    const { store, captureAll, keptRun } = keptStore(100);
    captureAll(0, 6);
    store.keep(3, leavingRun("route"));
    const run = keptRun("route");
    store.dropKept();
    expect(store.restoreKept(run, 5, leavingRun("other"))).toBeNull();
    expect(store.length).toBe(3);
  });
});
