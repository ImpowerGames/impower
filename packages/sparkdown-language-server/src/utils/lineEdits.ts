import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/documents";

export interface LineEdit {
  first: number;
  last: number;
  shift: number;
}

const NEWLINE = /\r\n|\r|\n/g;

const isWhole = (change: SparkdownDocumentContentChangeEvent) => !("range" in change) || !change.range;

function rangedEdit(change: SparkdownDocumentContentChangeEvent): LineEdit[] {
  if (!("range" in change) || !change.range) return [];
  const first = change.range.start.line;
  const last = change.range.end.line;
  const inserted = change.text.match(NEWLINE)?.length ?? 0;
  return [{ first, last, shift: inserted - (last - first) }];
}

function rewrittenLines(before: string, after: string): LineEdit[] {
  const from = before.split(NEWLINE);
  const to = after.split(NEWLINE);
  const shorter = Math.min(from.length, to.length);
  let leading = 0;
  while (leading < shorter && from[leading] === to[leading]) leading += 1;
  let trailing = 0;
  while (trailing < shorter - leading && from[from.length - 1 - trailing] === to[to.length - 1 - trailing]) trailing += 1;
  return [{ first: leading, last: from.length - 1 - trailing, shift: to.length - from.length }];
}

export function lineEditsOf(changes: readonly SparkdownDocumentContentChangeEvent[], textBefore: () => string): LineEdit[] {
  const whole = changes.findLastIndex(isWhole);
  const ranged = changes.slice(whole + 1).flatMap(rangedEdit);
  return whole < 0 ? ranged : [...rewrittenLines(textBefore(), changes[whole]!.text), ...ranged];
}
