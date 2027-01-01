import type { DebugMetadata } from "../compiler/diagnostics/DebugMetadata";
import { ANCHOR_STATEMENT } from "./ProgramChunk";

export interface LineRowPlace {
  firstLine: number;
  blocks: readonly { firstLine: number; span: number; withinLine?: boolean }[];
  lineEnd?: (line: number) => number;
  sourceLine: (line: number) => string | undefined;
}

export const placeOf = (
  statement: {
    firstLine: number;
    blocks?: LineRowPlace["blocks"];
    lineEnd?: LineRowPlace["lineEnd"];
  },
  source: () => string,
): LineRowPlace => {
  let lines: string[] | undefined;
  return {
    firstLine: statement.firstLine,
    blocks: statement.blocks ?? [],
    lineEnd: statement.lineEnd,
    sourceLine: (line) => (lines ??= source().split("\n"))[line],
  };
};

export type LineRow = readonly [
  anchor: number,
  firstLine: number,
  startColumn: number,
  lastLine: number,
  endColumn: number,
];

export const lineRowOf = (range: DebugMetadata, place: LineRowPlace): LineRow => {
  const { blocks, lineEnd } = place;
  const start = range.startLineNumber - 1;
  let anchor = ANCHOR_STATEMENT;
  let base = place.firstLine;
  blocks.forEach((block, k) => {
    const end = block.firstLine + block.span;
    if (end <= start && end >= base) {
      anchor = k;
      base = end;
    }
  });
  let end = range.endLineNumber - 1;
  let endColumn = Math.max(0, range.endCharacterNumber - 1);
  if (endColumn === 0 && end > start) {
    end -= 1;
    if (lineEnd) {
      endColumn = lineEnd(end);
    } else if (blocks.length === 0 && end !== place.firstLine) {
      endColumn = place.sourceLine(end - place.firstLine)?.replace(/\r$/, "").length ?? 0;
    }
  }
  for (const block of blocks) {
    if (block.withinLine) {
      continue;
    }
    const below = block.firstLine > start && block.firstLine <= end;
    const fromFirstLine =
      block.firstLine === start && block.firstLine + block.span - 1 > start && end > start;
    if (below || fromFirstLine) {
      end = below ? block.firstLine - 1 : start;
      endColumn = lineEnd?.(end) ?? 0;
      break;
    }
  }
  return [
    anchor,
    start - base,
    Math.max(0, range.startCharacterNumber - 1),
    end - base,
    endColumn,
  ];
};
