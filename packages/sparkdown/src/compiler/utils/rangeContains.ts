import type { Range } from "../types/SparkDiagnostic";

export function rangeContains(range: Range, position: { line: number; character: number }): boolean {
  const { start, end } = range;
  const afterStart = position.line > start.line || (position.line === start.line && position.character >= start.character);
  const beforeEnd = position.line < end.line || (position.line === end.line && position.character <= end.character);
  return afterStart && beforeEnd;
}
