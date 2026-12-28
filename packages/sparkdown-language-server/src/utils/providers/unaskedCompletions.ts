import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { isLuauFile } from "@impower/sparkdown/src/compiler/syntax";
import { type Tree } from "@lezer/common";
import { CompletionTriggerKind, type CompletionContext } from "vscode-languageserver";
import { isLuauCodeAt, luauPositionAt } from "./luauPositionAt";

const OPENS_NO_LIST = new Set([")", "}", "]", '"', "\n", "\r"]);

const typedTrigger = (context: CompletionContext | undefined): string | undefined =>
  context?.triggerKind === CompletionTriggerKind.TriggerCharacter ? context.triggerCharacter : undefined;

const luauPlace = (document: SparkdownDocument, tree: Tree, offset: number) =>
  [
    tree,
    offset,
    document.offsetAt({ line: document.positionAt(offset).line, character: 0 }),
    (from: number, to: number) => document.read(from, to),
    isLuauFile(document.uri),
  ] as const;

export const isAfterSpace = (context: CompletionContext | undefined): boolean => typedTrigger(context) === " ";

export const staysClosedAt = (
  document: SparkdownDocument,
  tree: Tree,
  offset: number,
  context: CompletionContext | undefined,
): boolean => OPENS_NO_LIST.has(typedTrigger(context) ?? "") && isLuauCodeAt(...luauPlace(document, tree, offset));

export const takesTypesAt = (
  document: SparkdownDocument,
  tree: Tree,
  offset: number,
  context: CompletionContext | undefined,
): boolean =>
  !staysClosedAt(document, tree, offset, context) &&
  !(isAfterSpace(context) && luauPositionAt(...luauPlace(document, tree, offset))?.continuing);
