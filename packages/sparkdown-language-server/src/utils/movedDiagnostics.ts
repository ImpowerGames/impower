import type { Position, Range, SparkDiagnostic } from "@impower/sparkdown/src/compiler/types";
import type { ReplacedText } from "./replacedText";

interface MovedRange {
  range: Range;
  edited: boolean;
}

const order = (a: Position, b: Position) => a.line - b.line || a.character - b.character;

const after = (position: Position, { end, to }: ReplacedText): Position =>
  position.line === end.line
    ? { line: to.line, character: to.character + position.character - end.character }
    : { line: position.line + to.line - end.line, character: position.character };

function movedPoint(point: Position, replaced: ReplacedText): Position | undefined {
  const { start, end } = replaced;
  const fromStart = order(point, start);
  const fromEnd = order(point, end);
  if (fromStart < 0) return point;
  if (fromEnd > 0) return after(point, replaced);
  const startsLine = start.character === 0;
  if (fromStart === 0 && fromEnd === 0) return startsLine ? after(point, replaced) : point;
  if (fromStart === 0) return startsLine && end.line > start.line ? undefined : point;
  return fromEnd === 0 ? after(point, replaced) : undefined;
}

function aroundInserted(range: Range, replaced: ReplacedText): MovedRange {
  const { start, to, joinedBefore, joinedAfter } = replaced;
  if (order(range.end, start) === 0) {
    const joined = { line: start.line, character: start.character + joinedBefore };
    return { range: { start: range.start, end: joined }, edited: joinedBefore > 0 };
  }
  if (order(range.start, start) === 0) {
    const joined = { line: to.line, character: to.character - joinedAfter };
    return { range: { start: joined, end: after(range.end, replaced) }, edited: joinedAfter > 0 };
  }
  return { range: { start: range.start, end: after(range.end, replaced) }, edited: true };
}

function upToReplaced({ start }: Range, { textBeforeEnds }: ReplacedText, edited: boolean): MovedRange | undefined {
  return order(start, textBeforeEnds) < 0 ? { range: { start, end: textBeforeEnds }, edited } : undefined;
}

function movedRange(range: Range, replaced: ReplacedText): MovedRange | undefined {
  const { start, end, to } = replaced;
  if (order(range.start, range.end) === 0) {
    const point = movedPoint(range.start, replaced);
    return point && { range: { start: point, end: point }, edited: false };
  }
  if (order(range.end, start) < 0) return { range, edited: false };
  if (order(range.start, end) > 0) return { range: { start: after(range.start, replaced), end: after(range.end, replaced) }, edited: false };
  if (order(start, end) === 0) return aroundInserted(range, replaced);
  if (order(range.end, start) === 0) return upToReplaced(range, replaced, false);
  if (order(range.start, end) === 0) return { range: { start: after(range.start, replaced), end: after(range.end, replaced) }, edited: false };
  if (order(range.start, start) >= 0 && order(range.end, end) <= 0) return undefined;
  if (order(range.end, end) < 0) return upToReplaced(range, replaced, true);
  return { range: { start: order(range.start, start) <= 0 ? range.start : to, end: after(range.end, replaced) }, edited: true };
}

function withoutFixes<T extends SparkDiagnostic>({ data: _data, ...rest }: T): T {
  return rest as T;
}

function movedDiagnostic<T extends SparkDiagnostic>(diagnostic: T, uri: string, replaced: ReplacedText): T[] {
  const moved = movedRange(diagnostic.range, replaced);
  if (!moved) return [];
  const related = diagnostic.relatedInformation?.flatMap((info) => {
    if (info.location.uri !== uri) return [info];
    const place = movedRange(info.location.range, replaced);
    return place ? [{ ...info, location: { ...info.location, range: place.range } }] : [];
  });
  return [{ ...(moved.edited ? withoutFixes(diagnostic) : diagnostic), range: moved.range, ...(related ? { relatedInformation: related } : {}) }];
}

export function moveDiagnostics<T extends SparkDiagnostic>(diagnostics: readonly T[], uri: string, edits: readonly ReplacedText[]): T[] {
  return edits.reduce<T[]>((moved, replaced) => moved.flatMap((diagnostic) => movedDiagnostic(diagnostic, uri, replaced)), [...diagnostics]);
}
