import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { type PreviewCompileProgramParams } from "@impower/sparkdown/src/compiler/classes/messages/PreviewCompileProgramMessage";

const lineBreaks = (text: string) => text.split(/\r\n|\r|\n/).length - 1;

export function editedLines(
  document: SparkdownDocument,
  contentChanges: PreviewCompileProgramParams["contentChanges"],
): string[] {
  const edited = document.clone();
  let touched = new Set<number>();
  for (const change of contentChanges) {
    if (!("range" in change)) {
      return [];
    }
    const { start, end } = change.range;
    const last = start.line + lineBreaks(change.text);
    const moved = last - end.line;
    const next = new Set<number>();
    for (const line of touched) {
      if (line < start.line) {
        next.add(line);
      } else if (line > end.line) {
        next.add(line + moved);
      }
    }
    for (let line = start.line; line <= last; line++) {
      next.add(line);
    }
    touched = next;
    edited.update([change], edited.version + 1);
  }
  return [...touched].sort((a, b) => a - b).map(edited.getLineText);
}
