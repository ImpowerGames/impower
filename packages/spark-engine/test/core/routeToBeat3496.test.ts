import { addressOf } from "@impower/sparkdown/src/program/ProgramChunk";
import { describe, expect, it } from "vitest";
import {
  noteRewrittenChunks,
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

const since = (...rounds: { from: number; to: number; sharedWords: number }[][]) => {
  const map: RewrittenSince = new Map();
  for (const round of rounds) {
    noteRewrittenChunks(map, round);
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

  it("reads each pair of one program against the programs before it", () => {
    const shared = since([
      { from: 1, to: 2, sharedWords: 8 },
      { from: 2, to: 5, sharedWords: 8 },
    ]);
    expect(shared.get(5)).toEqual({ from: 2, sharedWords: 8 });
  });
});
