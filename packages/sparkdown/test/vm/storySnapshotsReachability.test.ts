import { describe, expect, test } from "vitest";
import type { ProgramSnapshot } from "../../src/program/ProgramSnapshots";
import { StorySnapshots } from "../../src/program/storyVm/StorySnapshots";

const counter = { parents: 0 };

function chain(
  length: number,
  owner: { unbridgeTo: (snapshot: ProgramSnapshot) => void } = { unbridgeTo: () => {} },
): ProgramSnapshot[] {
  const snapshots: ProgramSnapshot[] = [];
  for (let i = 0; i < length; i += 1) {
    const parent = snapshots[i - 1] ?? null;
    const snapshot = { snapshots: owner, depth: i } as unknown as ProgramSnapshot & { keyframe: ProgramSnapshot };
    Object.defineProperty(snapshot, "parent", {
      get: () => {
        counter.parents += 1;
        return parent;
      },
    });
    snapshot.keyframe = snapshots[0] ?? snapshot;
    snapshots.push(snapshot);
  }
  return snapshots;
}

describe("settling released story snapshots", () => {
  test("reads each owned snapshot's parent link about once, not once per snapshot after it in its chain", () => {
    const snapshots = new StorySnapshots(() => []);
    const deltas = chain(64);
    const ids = deltas.map((snapshot) => snapshots.own(snapshot, false));
    snapshots.release(ids[63]!);
    counter.parents = 0;
    snapshots.settle();
    expect(counter.parents).toBeLessThanOrEqual(2 * deltas.length);
    expect(snapshots.programSnapshot(ids[63]!)).toBeNull();
  });

  test("keeps a released snapshot that an owned snapshot after it in its chain, or after a choice from it, still needs", () => {
    const snapshots = new StorySnapshots(() => []);
    const first = chain(8);
    const second = chain(4);
    second[0]!.afterChoice = { menu: first[2]!, address: 0 };
    const firstIds = first.map((snapshot) => snapshots.own(snapshot, false));
    const secondIds = second.map((snapshot) => snapshots.own(snapshot, false));
    snapshots.release(firstIds[5]!);
    snapshots.release(firstIds[7]!);
    snapshots.settle();
    expect(snapshots.programSnapshot(firstIds[5]!)).toBe(first[5]);
    expect(snapshots.programSnapshot(firstIds[7]!)).toBeNull();
    for (let i = 3; i < 8; i += 1) {
      snapshots.release(firstIds[i]!);
    }
    snapshots.release(firstIds[2]!);
    snapshots.settle();
    expect(snapshots.programSnapshot(firstIds[2]!)).toBe(first[2]);
    expect(snapshots.programSnapshot(firstIds[3]!)).toBeNull();
    expect(snapshots.needs(secondIds[3]!)).toEqual([secondIds[0], secondIds[1], secondIds[2]]);
    expect(snapshots.needs(secondIds[0]!)).toEqual([firstIds[2]]);
  });

  test("stops walking owned snapshots on a history change once every released snapshot is known to be needed", () => {
    let history: ProgramSnapshot[] = [];
    const snapshots = new StorySnapshots(() => history);
    const deltas = chain(64);
    const ids = deltas.map((snapshot) => snapshots.own(snapshot, false));
    snapshots.release(ids[60]!);
    snapshots.settle();
    counter.parents = 0;
    for (let i = 0; i < 10; i += 1) {
      history = deltas.slice(0, i + 1);
      snapshots.noteHistory();
    }
    expect(counter.parents).toBeLessThanOrEqual(10 * 8);
    expect(snapshots.programSnapshot(ids[60]!)).toBe(deltas[60]);
    snapshots.release(ids[61]!);
    snapshots.release(ids[62]!);
    snapshots.release(ids[63]!);
    history = [];
    snapshots.noteHistory();
    expect(snapshots.programSnapshot(ids[60]!)).toBeNull();
    expect(snapshots.programSnapshot(ids[63]!)).toBeNull();
  });

  test("keeps an unowned bridged snapshot bridged while an owned snapshot needs it, and unbridges it once none does", () => {
    const unbridged: ProgramSnapshot[] = [];
    let history: ProgramSnapshot[] = [];
    const snapshots = new StorySnapshots(() => history);
    const deltas = chain(3, { unbridgeTo: (snapshot) => unbridged.push(snapshot) });
    const ids = deltas.slice(1).map((snapshot) => snapshots.own(snapshot, false));
    history = [deltas[0]!];
    expect(snapshots.bridgeable(deltas[0]!)).toBe(true);
    snapshots.noteHistory();
    history = [];
    snapshots.noteHistory();
    expect(unbridged).toEqual([]);
    for (const id of ids) {
      snapshots.release(id);
    }
    snapshots.settle();
    snapshots.noteHistory();
    expect(unbridged).toContain(deltas[0]);
  });
});
