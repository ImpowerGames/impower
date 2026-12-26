import type { BodyInjection, SourceReader } from "./displaySegments";

export function pastCommentLine(
  injections: readonly BodyInjection[],
  idx: number,
  bodyEnd: number,
  ctx: SourceReader,
): { nextIndex: number; nextPos: number } | undefined {
  let nextIndex = idx;
  let nextPos = injections[idx]!.from;
  while (nextPos < bodyEnd) {
    const next = injections[nextIndex];
    if (next?.from === nextPos) {
      if (next.kind !== "comment") return undefined;
      nextIndex++;
      nextPos = next.to;
      continue;
    }
    const char = ctx.read(nextPos, nextPos + 1);
    if (char === "\n") return { nextIndex, nextPos: nextPos + 1 };
    if (char !== " " && char !== "\t") return undefined;
    nextPos++;
  }
  return { nextIndex, nextPos };
}
