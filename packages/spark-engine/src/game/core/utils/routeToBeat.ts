import type { ChunkChanges } from "@impower/sparkdown/src/compiler/types";
import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import type { RoutePlan } from "@impower/sparkdown/src/route";
import {
  chunkOfAddress,
  offsetOfAddress,
} from "@impower/sparkdown/src/program/ProgramChunk";

export type RewrittenSince = Map<number, { from: number; sharedWords: number }>;

export const noteRewrittenChunks = (
  since: RewrittenSince,
  rewritten: ChunkChanges["rewritten"],
  displayed: (chunk: number) => boolean,
): void => {
  const earlier = new Map(since);
  for (const { from, to, sharedWords } of rewritten) {
    if (displayed(to)) {
      continue;
    }
    const was = earlier.get(from);
    const known = earlier.get(to);
    const origin = was?.from ?? from;
    const shared = Math.min(sharedWords, was?.sharedWords ?? sharedWords);
    since.set(to, {
      from: origin,
      sharedWords:
        known?.from === origin ? Math.max(known.sharedWords, shared) : shared,
    });
  }
};

const sameSteps = (
  a: RoutePlan["steps"],
  b: RoutePlan["steps"],
  count: number,
  rewritten: RewrittenSince,
): boolean => {
  for (let i = 0; i < count; i += 1) {
    if (
      a[i]!.decision !== b[i]!.decision ||
      !sameInstruction(a[i]!.address, b[i]!.address, rewritten)
    ) {
      return false;
    }
  }
  return true;
};

const sameInstruction = (
  was: ProgramAddress,
  now: ProgramAddress,
  rewritten: RewrittenSince,
): boolean => {
  if (was === now) {
    return true;
  }
  const shared = rewritten.get(chunkOfAddress(now));
  const offset = offsetOfAddress(now);
  return (
    shared !== undefined &&
    shared.from === chunkOfAddress(was) &&
    offset === offsetOfAddress(was) &&
    offset < shared.sharedWords
  );
};

export const routeExtends = (
  before: Pick<RoutePlan, "from" | "steps">,
  route: Pick<RoutePlan, "from" | "steps">,
  rewritten: RewrittenSince,
): boolean => {
  const a = before.steps;
  const b = route.steps;
  const shared = Math.min(a.length, b.length);
  return (
    before.from === route.from &&
    a.length !== b.length &&
    shared > 0 &&
    sameSteps(a, b, shared, rewritten)
  );
};

export const sameRouteToBeat = (
  before: Pick<RoutePlan, "from" | "steps">,
  route: Pick<RoutePlan, "from" | "steps">,
  rewritten: RewrittenSince,
): boolean => {
  const a = before.steps;
  const b = route.steps;
  return (
    before.from === route.from &&
    a.length === b.length &&
    b.length > 0 &&
    sameSteps(a, b, b.length - 1, rewritten)
  );
};
