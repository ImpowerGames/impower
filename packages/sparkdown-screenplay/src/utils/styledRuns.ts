import {
  appendRun,
  isTextRun,
  plainText,
  type DisplayRun,
} from "../../../sparkdown/src/display/displayRuns";

export const styledLength = (runs: readonly DisplayRun[]): number => plainText(runs).length;

export const textRuns = (text: string): DisplayRun[] => (text ? [{ kind: "text", text }] : []);

export function sliceRuns(runs: readonly DisplayRun[], from: number, to: number): DisplayRun[] {
  const out: DisplayRun[] = [];
  let at = 0;
  for (const run of runs) {
    if (!isTextRun(run)) {
      if (at >= from && at <= to) out.push(run);
      continue;
    }
    const start = at;
    at += run.text.length;
    const first = Math.max(start, from);
    const last = Math.min(at, to);
    if (first < last) appendRun(out, { kind: run.kind, text: run.text.slice(first - start, last - start) });
  }
  return out;
}

export function trimmedCounts(
  runs: readonly DisplayRun[],
  { start = true, end = true }: { start?: boolean; end?: boolean } = {},
): { lead: number; trail: number } {
  const text = plainText(runs);
  const lead = start ? text.length - text.trimStart().length : 0;
  const trail = end ? Math.min(text.length - lead, text.length - text.trimEnd().length) : 0;
  return { lead, trail };
}
