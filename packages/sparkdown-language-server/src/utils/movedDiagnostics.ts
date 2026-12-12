import type { SparkdownDocumentContentChangeEvent } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import type { Range, SparkDiagnostic } from "@impower/sparkdown/src/compiler/types/SparkDiagnostic";

interface LineEdit {
  first: number;
  last: number;
  shift: number;
}

function lineEditOf(change: SparkdownDocumentContentChangeEvent): LineEdit | undefined {
  if (!("range" in change) || !change.range) return undefined;
  const first = change.range.start.line;
  const last = change.range.end.line;
  let inserted = 0;
  for (let i = change.text.indexOf("\n"); i >= 0; i = change.text.indexOf("\n", i + 1)) inserted++;
  return { first, last, shift: inserted - (last - first) };
}

const touches = (range: Range, edit: LineEdit) => range.start.line <= edit.last && range.end.line >= edit.first;

function shifted(range: Range, edit: LineEdit): Range {
  if (range.start.line <= edit.last || edit.shift === 0) return range;
  return {
    start: { line: range.start.line + edit.shift, character: range.start.character },
    end: { line: range.end.line + edit.shift, character: range.end.character },
  };
}

export function moveDiagnostics<T extends SparkDiagnostic>(
  diagnostics: readonly T[],
  uri: string,
  changes: readonly SparkdownDocumentContentChangeEvent[],
): T[] {
  let moved: T[] = [...diagnostics];
  for (const change of changes) {
    const edit = lineEditOf(change);
    if (!edit) return [];
    moved = moved
      .filter((d) => !touches(d.range, edit))
      .map((d) => {
        const range = shifted(d.range, edit);
        const related = d.relatedInformation?.map((info) =>
          info.location.uri === uri && !touches(info.location.range, edit)
            ? { ...info, location: { ...info.location, range: shifted(info.location.range, edit) } }
            : info,
        );
        return range === d.range && related?.every((info, i) => info === d.relatedInformation![i]) !== false
          ? d
          : { ...d, range, ...(related ? { relatedInformation: related } : {}) };
      });
  }
  return moved;
}
