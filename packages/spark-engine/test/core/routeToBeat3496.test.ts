import { addressOf } from "@impower/sparkdown/src/program/ProgramChunk";
import { describe, expect, it } from "vitest";
import {
  noteRewrittenChunks,
  routeExtends,
  sameRouteToBeat,
  type RewrittenSince,
} from "../../src/game/core/utils/routeToBeat";

const route = (steps: [chunk: number, offset: number, decision?: number][], from = "start") => ({
  from,
  steps: steps.map(([chunk, offset, decision = -1], i) => ({
    seq: String(i),
    address: addressOf(chunk, offset),
    decision,
  })),
});

const DISPLAYED = new Set([1, 7]);

const since = (...rounds: { from: number; to: number; sharedWords: number }[][]) => {
  const map: RewrittenSince = new Map();
  for (const round of rounds) {
    noteRewrittenChunks(map, round, (chunk) => DISPLAYED.has(chunk));
  }
  return map;
};

const BEFORE = route([[1, 0], [1, 2], [1, 4], [1, 6]]);
const AFTER = route([[2, 0], [2, 2], [2, 4], [2, 6]]);

describe("whether two routes run the same steps before the beat (I-3496)", () => {
  it("holds for equal addresses, whatever the last step is", () => {
    expect(sameRouteToBeat(BEFORE, route([[1, 0], [1, 2], [1, 4], [9, 0]]), since())).toBe(true);
  });

  it("holds through a rewritten statement while the steps lie in what it shares", () => {
    expect(sameRouteToBeat(BEFORE, AFTER, since())).toBe(false);
    expect(sameRouteToBeat(BEFORE, AFTER, since([{ from: 1, to: 2, sharedWords: 6 }]))).toBe(true);
    expect(sameRouteToBeat(BEFORE, AFTER, since([{ from: 1, to: 2, sharedWords: 4 }]))).toBe(false);
    expect(sameRouteToBeat(BEFORE, AFTER, since([{ from: 3, to: 2, sharedWords: 6 }]))).toBe(false);
  });

  it("fails for another offset, decision, length or start", () => {
    const shared = since([{ from: 1, to: 2, sharedWords: 100 }]);
    expect(sameRouteToBeat(BEFORE, route([[2, 0], [2, 4], [2, 6], [2, 8]]), shared)).toBe(false);
    expect(sameRouteToBeat(BEFORE, route([[2, 0], [2, 2, 0], [2, 4], [2, 6]]), shared)).toBe(false);
    expect(sameRouteToBeat(BEFORE, route([[2, 0], [2, 2], [2, 4]]), shared)).toBe(false);
    expect(sameRouteToBeat(BEFORE, { ...AFTER, from: "other" }, shared)).toBe(false);
    expect(sameRouteToBeat(route([]), route([]), shared)).toBe(false);
  });

  it("follows a statement rewritten by several programs, as far as every one of them shares", () => {
    const now = route([[3, 0], [3, 2], [3, 4], [3, 6]]);
    const rounds = (first: number, second: number) =>
      since([{ from: 1, to: 2, sharedWords: first }], [{ from: 2, to: 3, sharedWords: second }]);
    expect(sameRouteToBeat(BEFORE, now, rounds(6, 8))).toBe(true);
    expect(sameRouteToBeat(BEFORE, now, rounds(4, 8))).toBe(false);
    expect(sameRouteToBeat(BEFORE, now, rounds(8, 4))).toBe(false);
    expect(sameRouteToBeat(BEFORE, now, since([{ from: 2, to: 3, sharedWords: 8 }]))).toBe(false);
  });

  it("follows a rewrite of a statement that came back after another program replaced it", () => {
    const undone = [
      [{ from: 1, to: 2, sharedWords: 2 }],
      [{ from: 2, to: 1, sharedWords: 2 }],
    ];
    const now = route([[3, 0], [3, 2], [3, 4], [3, 6]]);
    expect(
      sameRouteToBeat(BEFORE, now, since(...undone, [{ from: 1, to: 3, sharedWords: 6 }])),
    ).toBe(true);
    expect(
      sameRouteToBeat(BEFORE, now, since(...undone, [{ from: 1, to: 3, sharedWords: 4 }])),
    ).toBe(false);
  });

  it("follows no statement to a displayed one that took another's place", () => {
    const swapped = since([{ from: 1, to: 2, sharedWords: 2 }], [{ from: 2, to: 7, sharedWords: 2 }]);
    expect(swapped.has(7)).toBe(false);
  });

  it("keeps the most a statement is known to share when a program brings it back", () => {
    const back = (from: number, shared: number) =>
      since(
        [{ from: 1, to: 2, sharedWords: 6 }],
        [{ from: 2, to: 3, sharedWords: shared }],
        [{ from, to: 2, sharedWords: shared }],
      );
    expect(back(3, 2).get(2)).toEqual({ from: 1, sharedWords: 6 });
    expect(sameRouteToBeat(BEFORE, AFTER, back(3, 2))).toBe(true);
    expect(back(5, 2).get(2)).toEqual({ from: 5, sharedWords: 2 });
  });

  it("reads each pair of one program against the programs before it", () => {
    const shared = since([
      { from: 1, to: 2, sharedWords: 8 },
      { from: 2, to: 5, sharedWords: 8 },
    ]);
    expect(shared.get(5)).toEqual({ from: 2, sharedWords: 8 });
  });
});

describe("whether one route runs on past the other's end (I-3620)", () => {
  const shorter = route([[2, 0], [2, 2]]);

  it("holds both ways while every step of the shorter one is shared", () => {
    const shared = since([{ from: 1, to: 2, sharedWords: 3 }]);
    expect(routeExtends(BEFORE, shorter, shared)).toBe(true);
    expect(routeExtends(route([[1, 0], [1, 2]]), AFTER, shared)).toBe(true);
    expect(routeExtends(BEFORE, shorter, since([{ from: 1, to: 2, sharedWords: 2 }]))).toBe(false);
  });

  it("fails for routes of one length, another decision or start, and no steps", () => {
    const shared = since([{ from: 1, to: 2, sharedWords: 100 }]);
    expect(routeExtends(BEFORE, AFTER, shared)).toBe(false);
    expect(routeExtends(BEFORE, route([[2, 0], [2, 2, 0]]), shared)).toBe(false);
    expect(routeExtends(BEFORE, { ...shorter, from: "other" }, shared)).toBe(false);
    expect(routeExtends(BEFORE, route([]), shared)).toBe(false);
  });
});
