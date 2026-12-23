import {
  appendPart,
  isTextPart,
  plainText,
  type PrintedPart,
} from "../../../sparkdown/src/display/storyParts";

export { trimmedCounts } from "../../../sparkdown/src/display/storyParts";

export const styledLength = (runs: readonly PrintedPart[]): number => plainText(runs).length;

export const textParts = (text: string): PrintedPart[] => (text ? [{ kind: "text", text }] : []);

export function sliceParts(runs: readonly PrintedPart[], from: number, to: number): PrintedPart[] {
  const out: PrintedPart[] = [];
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
