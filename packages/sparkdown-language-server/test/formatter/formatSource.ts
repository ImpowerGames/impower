import { Text } from "@codemirror/state";
import { SparkdownCombinedAnnotator } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { sharedSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { type Position, type Range, type TextEdit } from "vscode-languageserver";
import { getDocumentFormattingEdits } from "../../src/utils/providers/getDocumentFormattingEdits";
import { applyTextEdits } from "../../src/utils/providers/getFormatDirtyRange";

export interface FormatOptions {
  tabSize?: number;
  insertSpaces?: boolean;
  trimTrailingWhitespace?: boolean;
  insertFinalNewline?: boolean;
  trimFinalNewlines?: boolean;
  range?: Range;
  typedAt?: Position;
}

export const formatTyped = (source: string, position: Position): string => formatSource(source, { typedAt: position });

export function readSource(source: string) {
  const normalized = source.replace(/\r\n|\r/g, "\n");
  const tree = sharedSparkdownParser().parse(normalized);
  const document = new SparkdownDocument(
    "test://format.sd",
    "sparkdown",
    1,
    normalized,
  );
  const annotator = new SparkdownCombinedAnnotator();
  annotator.create(tree, Text.of(normalized.split("\n")));
  return { document, tree, annotator };
}

export function editsOf(
  { document, tree, annotator }: ReturnType<typeof readSource>,
  options: FormatOptions = {},
): TextEdit[] {
  return getDocumentFormattingEdits(document, tree, annotator, {
    tabSize: options.tabSize ?? 2,
    insertSpaces: options.insertSpaces ?? true,
    trimTrailingWhitespace: options.trimTrailingWhitespace ?? true,
    insertFinalNewline: options.insertFinalNewline ?? true,
    trimFinalNewlines: options.trimFinalNewlines ?? true,
  }, options.range, options.typedAt)!;
}

export function formatSource(
  source: string,
  options: FormatOptions = {},
): string {
  const script = readSource(source);
  const edits = editsOf(script, options);
  return edits.length === 0 ? source : applyTextEdits(script.document, edits);
}
