import { describe, expect, test } from "vitest";
import { CheckpointStore, type RuntimeCollections } from "../../src/game/core/classes/CheckpointStore";
import { RuntimeState } from "../../src/game/core/classes/RuntimeState";

function countedStore() {
  const live = { state: new RuntimeState() };
  const reads = { deltas: 0 };
  const counted = (changes: RuntimeCollections | null): RuntimeCollections | null => {
    if (!changes) {
      return changes;
    }
    const pe = changes.pe;
    const iterate = pe[Symbol.iterator].bind(pe);
    Object.defineProperty(pe, Symbol.iterator, {
      value: () => {
        reads.deltas += 1;
        return iterate();
      },
    });
    return changes;
  };
  let snapshots = 0;
  const store = new CheckpointStore(
    {
      captureBeat: () => ++snapshots,
      releaseSnapshot: () => {},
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
      drainRuntime: () => counted(live.state.drainDeltas()),
    },
    { baseInterval: 10 },
  );
  const expected: string[] = [];
  const capture = () => {
    expected[store.length] = live.state.toJSON();
    store.capture();
  };
  const runtimeOf = (i: number) => store.snapshotAt(i)!.save["runtime"] as string;
  return { live, store, reads, expected, capture, runtimeOf };
}

function runBeat(state: RuntimeState, n: number) {
  state.recordExecution(1000 + n);
  state.recordExecution(1000 + Math.floor(n / 3));
  if (n % 7 === 0) {
    state.choicesEncountered.push({ options: [`a${n}`, `b${n}`], selected: n % 2 });
    state.recordCondition(n % 2 === 0);
  }
}

describe("resimulating from the checkpoint the previous resimulation started at", () => {
  test("reads none of the checkpoint deltas before it again, and hands out each checkpoint's own collections", () => {
    const { live, store, reads, expected, capture, runtimeOf } = countedStore();
    for (let n = 0; n < 45; n += 1) {
      runBeat(live.state, n);
      capture();
    }
    const resimulate = (round: number) => {
      store.truncate(31);
      const before = reads.deltas;
      const point = store.restorePointAt(30)!;
      const restoring = reads.deltas - before;
      live.state = RuntimeState.of({ pe: point.executed, ce: point.ce, cde: point.cde });
      for (let n = 0; n < 2; n += 1) {
        runBeat(live.state, 200 + round * 10 + n);
        capture();
      }
      const newest = reads.deltas;
      store.checkpointAt(-1);
      return { restoring, newest: reads.deltas - newest };
    };
    const first = resimulate(0);
    expect(first.restoring).toBeGreaterThan(0);
    for (let round = 1; round <= 3; round += 1) {
      expect(resimulate(round)).toEqual({ restoring: 0, newest: 0 });
    }
    for (let i = 0; i < store.length; i += 1) {
      expect(runtimeOf(i)).toBe(expected[i]);
    }
  });

  test("keeps every remaining checkpoint's collections when a fold removes the checkpoint it restored", () => {
    const { live, store, expected, capture, runtimeOf } = countedStore();
    for (let n = 0; n < 45; n += 1) {
      runBeat(live.state, n);
      capture();
    }
    store.checkpointAt(25);
    store.checkpointAt(27);
    const folded = store.fold(0, 0);
    expect(folded).toContain(25);
    for (let n = 45; n < 52; n += 1) {
      runBeat(live.state, n);
      capture();
    }
    for (let i = 0; i < store.length; i += 1) {
      if (!store.isFolded(i)) {
        expect(runtimeOf(i)).toBe(expected[i]);
      }
    }
  });

  test("keeps the restored checkpoint's collections when the next capture after a truncate is a delta", () => {
    const { live, store, expected, capture, runtimeOf } = countedStore();
    for (let n = 0; n < 45; n += 1) {
      runBeat(live.state, n);
      capture();
    }
    const point = store.restorePointAt(30)!;
    store.truncate(31);
    live.state = RuntimeState.of({ pe: point.executed, ce: point.ce, cde: point.cde });
    expect(live.state.drainDeltas()).toBeNull();
    for (let n = 0; n < 3; n += 1) {
      runBeat(live.state, 300 + n);
      capture();
    }
    expect(store.length).toBe(34);
    expect(runtimeOf(30)).toBe(expected[30]);
    for (let i = 0; i < store.length; i += 1) {
      expect(runtimeOf(i)).toBe(expected[i]);
    }
  });

  test("hands out a restore point whose collections a restored runtime record does not share", () => {
    const { live, store, capture, runtimeOf } = countedStore();
    for (let n = 0; n < 15; n += 1) {
      runBeat(live.state, n);
      capture();
    }
    const kept = runtimeOf(12);
    const point = store.restorePointAt(12)!;
    const restored = RuntimeState.of({ pe: point.executed, ce: point.ce, cde: point.cde });
    restored.recordExecution(9999);
    restored.choicesEncountered[0]!.options.push("changed");
    restored.choicesEncountered.push({ options: ["new"], selected: 0 });
    expect(runtimeOf(12)).toBe(kept);
    expect(point.executed.has(9999)).toBe(false);
  });

  test("keeps a restore point of the newest checkpoint unchanged by the captures after it", () => {
    const { live, store, expected, capture, runtimeOf } = countedStore();
    for (let n = 0; n < 15; n += 1) {
      runBeat(live.state, n);
      capture();
    }
    const point = store.restorePointAt(-1)!;
    const executed = [...point.executed];
    const choices = point.ce.length;
    const conditions = point.cde.length;
    for (let n = 15; n < 22; n += 1) {
      runBeat(live.state, 400 + n);
      capture();
    }
    expect([...point.executed]).toEqual(executed);
    expect(point.ce.length).toBe(choices);
    expect(point.cde.length).toBe(conditions);
    for (let i = 0; i < store.length; i += 1) {
      expect(runtimeOf(i)).toBe(expected[i]);
    }
  });
});
