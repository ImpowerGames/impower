import type { ChunkChanges } from "@impower/sparkdown/src/compiler/types/ProgramChangeSummary";
import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types/ProgramAddress";
import type { RoutePlan } from "@impower/sparkdown/src/compiler/utils/planRoute";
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

export const sameRouteToBeat = (
  before: Pick<RoutePlan, "from" | "steps">,
  route: Pick<RoutePlan, "from" | "steps">,
  rewritten: RewrittenSince,
): boolean => {
  const a = before.steps;
  const b = route.steps;
  if (before.from !== route.from || a.length !== b.length || b.length === 0) {
    return false;
  }
  for (let i = 0; i < b.length - 1; i += 1) {
    if (
      a[i]!.decision !== b[i]!.decision ||
      !sameInstruction(a[i]!.address, b[i]!.address, rewritten)
    ) {
      return false;
    }
  }
  return true;
};
