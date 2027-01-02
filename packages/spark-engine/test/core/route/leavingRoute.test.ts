import type { RouteStep } from "@impower/sparkdown/src/route";
import { expect, test } from "vitest";
import type { KeptRoute } from "../../../src/game/core/route/keptRoute";
import { leavingRoute } from "../../../src/game/core/route/leavingRoute";

const routeOf = (checkpoints: (number | undefined)[]): KeptRoute => ({
  steps: checkpoints.map(
    (checkpoint, i): RouteStep => ({
      seq: "start",
      address: 10 + i,
      decision: -1,
      checkpoint,
    }),
  ),
  decisions: [],
});

const holding = (length: number, folded: number[] = []) => (index: number) =>
  index < length && !folded.includes(index) ? index + 1 : undefined;

const keptRun = (route: KeptRoute, length: number, folded?: number[]) => ({
  route,
  length,
  snapshotOf: holding(length, folded),
  markOf: () => undefined,
});

const leavingRun = (route: KeptRoute, length: number, folded?: number[]) =>
  leavingRoute(route, holding(length, folded), new Map(), []);

const WHOLE = routeOf([0, 1, 2, 3]);

test.each([
  ["the same checkpoints", WHOLE, 4, [], WHOLE, 4, [], true],
  ["more than the other", WHOLE, 4, [], routeOf([0, 1]), 2, [], true],
  ["fewer than the other", routeOf([0, 1]), 2, [], WHOLE, 4, [], false],
  ["a trimmed end", WHOLE, 3, [], WHOLE, 4, [], false],
  ["the last one folded", WHOLE, 4, [3], WHOLE, 4, [], false],
  ["one on the way folded", WHOLE, 4, [1], WHOLE, 4, [], false],
  ["the same one folded", WHOLE, 4, [1], WHOLE, 4, [1], true],
  ["no step that holds the last one", routeOf([0, 1, 2, undefined]), 3, [], routeOf([0, 1, 2, 2]), 3, [], false],
] as const)(
  "a run holds all of another's checkpoints or not: %s",
  (_, outer, outerLength, outerFolded, inner, innerLength, innerFolded, holdsAll) => {
    const kept = keptRun(outer, outerLength, [...outerFolded]);
    const leaving = leavingRun(inner, innerLength, [...innerFolded]);
    expect(leaving.coveredBy(kept)).toBe(holdsAll);
    const longer = leavingRun(outer, outerLength, [...outerFolded]);
    expect(longer.covers(keptRun(inner, innerLength, [...innerFolded]))).toBe(holdsAll);
  },
);
