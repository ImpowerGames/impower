import { describe, expect, test } from "vitest";
import { CheckpointStore } from "../../src/game/core/classes/CheckpointStore";
import { RuntimeState } from "../../src/game/core/classes/RuntimeState";
import type { HeldPart } from "../../src/game/core/saves/checkpointBody";
import { leavingRun } from "../harness/leavingRun";

const LINE_CHARACTERS = 100_000;

function linesStore() {
  const runtime = new RuntimeState();
  const screen = { lines: [] as object[] };
  let snapshots = 0;
  let written = 0;
  const line = () => ({ text: `${(written += 1)} `.padEnd(LINE_CHARACTERS, "x") });
  const store = new CheckpointStore<number, string>(
    {
      captureBeat: () => ++snapshots,
      releaseSnapshot: () => {},
      snapshotNeeds: () => [],
      snapshotsSize: () => 0,
      saveWithoutStory: () => ({
        json: JSON.stringify({ modules: { ui: { lines: [] } } }),
        parts: [{ path: ["modules", "ui", "lines"], items: screen.lines }],
      }),
      saveOf: () => null,
      durableExecuted: (executed) => executed,
      snapshotRuntime: () => runtime.snapshotFull(),
      drainRuntime: () => runtime.drainDeltas(),
    },
    { baseInterval: 4 },
  );
  const show = (lines: object[]) => {
    screen.lines = lines;
    store.capture();
  };
  const add = (count: number) => {
    for (let n = 0; n < count; n += 1) {
      show([...screen.lines, line()]);
    }
  };
  const linesCounted = () => Math.floor(store.bytes / (LINE_CHARACTERS * 2));
  const linesHeld = () => {
    const parts = Array.from({ length: store.length }, (_, i) => store.checkpointAt(i)?.body.parts ?? []).flat();
    return new Set(parts.flatMap(({ items }: HeldPart) => Object.values(items))).size;
  };
  return { store, screen, line, show, add, linesCounted, linesHeld };
}

describe("the lines a store's checkpoints share (I-4977)", () => {
  test("are each counted once while checkpoints are added and folded", () => {
    const { store, add, linesCounted, linesHeld } = linesStore();
    add(14);
    expect(linesHeld()).toBe(14);
    expect(linesCounted()).toBe(14);
    expect(store.fold(0, 0).length).toBeGreaterThan(0);
    expect(linesHeld()).toBe(14);
    expect(linesCounted()).toBe(14);
  });

  test("are counted once when the checkpoints before a kept tail fold before it comes back", () => {
    const { store, screen, add, linesCounted, linesHeld } = linesStore();
    add(14);
    const shown = screen.lines;
    store.keep(5, leavingRun("route"));
    store.restoreKept(store.kept[0]!, 10, leavingRun("other"));
    screen.lines = shown.slice(0, 11);
    add(3);
    expect(store.fold(0, 0)).toContain(10);
    expect(store.restoreKept(store.kept[0]!, 13, leavingRun("other", { coveredBy: ["route"] }))?.from).toBe(11);
    expect(linesHeld()).toBe(14);
    expect(linesCounted()).toBe(14);
  });

  test("are counted once when a cut sets more checkpoints aside before a kept tail", () => {
    const { store, screen, add, linesCounted, linesHeld } = linesStore();
    add(14);
    const shown = screen.lines;
    store.keep(10, leavingRun("route"));
    screen.lines = shown.slice(0, 10);
    store.fold(0, 0);
    store.keep(6, leavingRun("route", { coveredBy: ["route"] }));
    expect(store.restoreKept(store.kept[0]!, 13, leavingRun("other"))).not.toBeNull();
    expect(linesHeld()).toBe(14);
    expect(linesCounted()).toBe(14);
  });

  test("are counted for the run that is live alone, each time two runs kept side by side change places", () => {
    const { store, screen, line, add, linesCounted, linesHeld } = linesStore();
    add(14);
    const shown = screen.lines;
    store.keep(5, leavingRun("first"));
    screen.lines = shown.slice(0, 5);
    add(4);
    screen.lines = [...screen.lines, line(), line()];
    add(1);
    for (const [route, other, length, lines] of [["first", "second", 14, 14], ["second", "first", 10, 12], ["first", "second", 14, 14]] as const) {
      const back = store.kept.find((kept) => kept.route === route);
      const leaving = leavingRun(other, { coveredBy: [other] });
      if (back) {
        store.restoreKept(back, back.length - 1, leaving);
      }
      expect(store.length).toBe(length);
      expect(linesHeld()).toBe(lines);
      expect(linesCounted()).toBe(lines);
    }
    expect(store.fold(0, 0).length).toBeGreaterThan(0);
    expect(linesHeld()).toBe(14);
    expect(linesCounted()).toBe(14);
    const second = store.kept.find((kept) => kept.route === "second")!;
    store.restoreKept(second, 9, leavingRun("first", { coveredBy: ["first"] }));
    expect(linesHeld()).toBe(12);
    expect(linesCounted()).toBe(12);
  });

  test("are not counted again by a checkpoint added right after a folded one", () => {
    const { store, screen, add, linesCounted, linesHeld } = linesStore();
    add(9);
    const shown = screen.lines;
    store.fold(0, 0);
    store.truncate(5);
    screen.lines = shown.slice(0, 5);
    add(1);
    expect(linesHeld()).toBe(6);
    expect(linesCounted()).toBe(6);
  });

  test("stay shared and counted once when the state a checkpoint holds is replaced", () => {
    const { store, screen, line, add, linesCounted, linesHeld } = linesStore();
    const replace = (index: number, lines: object[]) =>
      store.replaceModuleState(index, "ui", { state: { lines: [] }, parts: [{ path: ["lines"], items: lines }] });
    add(3);
    const [first, second] = screen.lines;
    replace(1, [first!, line()]);
    expect(linesHeld()).toBe(4);
    expect(linesCounted()).toBe(4);
    replace(1, [first!]);
    expect(linesHeld()).toBe(3);
    expect(linesCounted()).toBe(3);
    replace(2, [first!, second!]);
    add(1);
    expect(linesHeld()).toBe(4);
    expect(linesCounted()).toBe(4);
    expect(store.snapshotAt(2)!.save["modules"].ui).toEqual({ lines: [first, second] });
  });

  test("are counted in a run that comes back after the state of a checkpoint it shares was replaced", () => {
    for (const kept of [0, 1]) {
      const { store, screen, line, add, linesCounted, linesHeld } = linesStore();
      add(6);
      const shown = screen.lines;
      store.keep(4, leavingRun("first"));
      const lines = [shown.slice(0, 3), [...shown.slice(0, 4), line()]][kept]!;
      store.replaceModuleState(3, "ui", { state: { lines: [] }, parts: [{ path: ["lines"], items: lines }] });
      store.restoreKept(store.kept[0]!, 5, leavingRun("second"));
      expect(store.length).toBe(6);
      expect(linesHeld()).toBe(6 + kept);
      expect(linesCounted()).toBe(6 + kept);
    }
  });

  test("are counted when one is replaced before a line that stays", () => {
    const { store, line, show, linesCounted, linesHeld } = linesStore();
    const waiting = line();
    show([line(), waiting]);
    show([line(), waiting]);
    expect(linesHeld()).toBe(3);
    expect(linesCounted()).toBe(3);
    store.truncate(0);
    expect(store.bytes).toBe(0);
  });
});
