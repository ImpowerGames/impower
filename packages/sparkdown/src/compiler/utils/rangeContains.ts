import type { Range } from "../types/SparkDiagnostic";

export function rangeContains(range: Range, position: { line: number; character: number }): boolean {
  const { start, end } = range;
  const afterStart = position.line > start.line || (position.line === start.line && position.character >= start.character);
  const beforeEnd = position.line < end.line || (position.line === end.line && position.character <= end.character);
  return afterStart && beforeEnd;
}

const before = (a: { line: number; character: number }, b: { line: number; character: number }) =>
  a.line < b.line || (a.line === b.line && a.character <= b.character);

export const rangesMeet = (a: Range, b: Range): boolean => before(a.start, b.end) && before(b.start, a.end);

export const rangesStartTogether = (a: Range, b: Range): boolean =>
  a.start.line === b.start.line && a.start.character === b.start.character;

export const rangeCovers = (outer: Range, inner: Range): boolean =>
  before(outer.start, inner.start) && before(inner.end, outer.end);

const isEmpty = ({ start, end }: Range) => start.line === end.line && start.character === end.character;

const endsBefore = (a: Range, b: Range): boolean => !isEmpty(a) && before(a.end, b.start);

export const rangesOverlap = (a: Range, b: Range): boolean => rangesMeet(a, b) && !endsBefore(a, b) && !endsBefore(b, a);
