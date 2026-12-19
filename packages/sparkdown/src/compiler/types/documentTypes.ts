import type { TextDocumentContentChangeEvent, DocumentUri } from "vscode-languageserver-textdocument";
import type { NodeName } from "@impower/textmate-grammar-tree/src/grammar/types/NodeName";
import type GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import type { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import type { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import type { SyntaxNodeRef, Tree } from "@lezer/common";
import type { Position, Range } from "./diagnosticTypes";

export interface DidChangeTextDocumentParams {
  textDocument: VersionedTextDocumentIdentifier;
  contentChanges: TextDocumentContentChangeEvent[];
}

export type SparkdownRule =
  | "sparkdown"
  | keyof typeof GRAMMAR_DEFINITION.repository;

export type SparkdownNodeName = NodeName<SparkdownRule>;

export type SparkdownSyntaxNodeRef = SyntaxNodeRef & {
  name: SparkdownNodeName;
  node: GrammarSyntaxNode<SparkdownNodeName>;
};

export interface VersionedTextDocumentIdentifier {
  uri: DocumentUri;
  version: number;
}

export const LANGUAGE_NAME: Lowercase<typeof GRAMMAR_DEFINITION.name> = "sparkdown";

export interface ParsedText {
  tree: Tree;
  text: string;
  parser: TextmateGrammarParser;
}

export interface DiagnosticDocument {
  readonly uri: string;
  readonly version: number;
  readonly length: number;
  readonly lineCount: number;
  getText(range?: Range): string;
  getLineText(line: number): string;
  lineAt(offset: number): number;
  offsetAt(position: Position): number;
  positionAt(offset: number): Position;
  range(from: number, to: number): Range;
  read(from: number, to: number): string;
}
