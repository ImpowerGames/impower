import { Text } from "@codemirror/state";
import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { SparkdownCombinedAnnotator } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { type Position, type Range, type TextEdit } from "vscode-languageserver";
import { getDocumentFormattingEdits } from "../../src/utils/providers/getDocumentFormattingEdits";
import { applyTextEdits } from "../../src/utils/providers/getFormatDirtyRange";

let cachedParser: TextmateGrammarParser | undefined;

function getParser(): TextmateGrammarParser {
  if (!cachedParser) {
    cachedParser = new TextmateGrammarParser(GRAMMAR_DEFINITION as any);
  }
  return cachedParser;
}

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
  const tree = getParser().parse(normalized);
  const document = new SparkdownDocument(
    "test://format.sd",
    "sparkdown",
    1,
    normalized,
  );
  const annotators = new SparkdownCombinedAnnotator();
  annotators.create(tree, Text.of(normalized.split("\n")));
  return { document, tree, annotations: annotators.get() };
}

export function editsOf(
  { document, tree, annotations }: ReturnType<typeof readSource>,
  options: FormatOptions = {},
): TextEdit[] {
  return getDocumentFormattingEdits(document, tree, annotations, {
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
