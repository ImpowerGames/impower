import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { ChangeSet } from "@codemirror/state";
import { type TextEdit } from "vscode-languageserver";
import { type Span } from "./formattingEdits";

export interface TextChange extends Span {
  insert: string;
}

export const changesOfEdits = (document: SparkdownDocument, edits: readonly TextEdit[]): ChangeSet =>
  ChangeSet.of(
    edits.map(({ range, newText }) => ({
      from: document.offsetAt(range.start),
      to: document.offsetAt(range.end),
      insert: newText,
    })),
    document.length,
  );

export function editsOfChanges(document: SparkdownDocument, changes: ChangeSet): TextEdit[] {
  const edits: TextEdit[] = [];
  changes.iterChanges((from, to, _from, _to, inserted) => {
    const newText = inserted.toString();
    if (document.read(from, to) !== newText) edits.push({ range: document.range(from, to), newText });
  });
  return edits;
}
