import {
  appendPart,
  isTextPart,
  plainText,
  type StoryPart,
} from "../../../sparkdown/src/display/storyParts";

export { trimmedCounts } from "../../../sparkdown/src/display/storyParts";

export const styledLength = (runs: readonly StoryPart[]): number => plainText(runs).length;

export const textParts = (text: string): StoryPart[] => (text ? [{ kind: "text", text }] : []);

export function sliceParts(runs: readonly StoryPart[], from: number, to: number): StoryPart[] {
  const out: StoryPart[] = [];
  let at = 0;
  for (const run of runs) {
    if (!isTextPart(run)) {
      if (at >= from && at <= to) out.push(run);
      continue;
    }
    const start = at;
    at += run.text.length;
    const first = Math.max(start, from);
    const last = Math.min(at, to);
    if (first < last) appendPart(out, { kind: run.kind, text: run.text.slice(first - start, last - start) });
  }
  return out;
}
