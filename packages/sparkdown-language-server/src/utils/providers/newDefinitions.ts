import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { CompletionItemKind, type CompletionItem } from "vscode-languageserver";
import { PLAIN_FIELD } from "./getMemberCompletions";

const AFTER_DOT = /\.\w*$/;
const READ_BEFORE = 256;

export const isKindAfterNew = (node: SyntaxNode): boolean =>
  node.name === "LuauNewKindName" || (node.name === "LuauNewClassName" && node.prevSibling?.name !== "LuauNewKindPrefix");

export const definitionsAfterNew = (
  tree: Tree,
  offset: number,
  read: (from: number, to: number) => string,
  program: SparkProgram | undefined,
): CompletionItem[] | undefined => {
  const typed = AFTER_DOT.exec(read(Math.max(0, offset - READ_BEFORE), offset));
  const node = typed && tree.resolveInner(offset - typed[0].length, -1);
  if (!node || !isKindAfterNew(node)) return undefined;
  const kind = read(node.from, node.to);
  return Object.keys(program?.context?.[kind] ?? {})
    .filter((name) => PLAIN_FIELD.test(name))
    .sort()
    .map((label) => ({ label, labelDetails: { description: kind }, kind: CompletionItemKind.TypeParameter }));
};
