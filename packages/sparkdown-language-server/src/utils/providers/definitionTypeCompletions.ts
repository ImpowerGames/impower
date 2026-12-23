import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { untypedDefinitionKind } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { type CompletionItem, CompletionItemKind } from "vscode-languageserver";
import { stringPartAt } from "./defineValueAt";
import { typeNamesInScope } from "./typeNamesInScope";

const ANNOTATED = /^\s*(?:(?:[A-Za-z]+\s+)*(?:[\p{L}_][\p{L}\p{N}_-]*|\[[^\]]*\]|\([^()]*\))|[.]{3})\s*$/u;

const TYPE_STARTS = /(?:^|[|&<({[,:]|->)\s*(?:[A-Za-z_]\w*)?$/;

const OPENERS = "({<[";
const CLOSERS = ")}>]";
const QUOTES = "\"'`";

export function typeBeforeCursor(line: string): { type: string; namesKey: boolean } | undefined {
  let entryFrom = 0;
  let typeFrom = -1;
  let valueDepth = 0;
  let open: string[] = [];
  for (let at = 0; at < line.length; at++) {
    const char = line[at]!;
    if (QUOTES.includes(char)) {
      const close = line.indexOf(char, at + 1);
      if (close < 0) return undefined;
      at = close;
    } else if (line.startsWith("--", at)) {
      return undefined;
    } else if (line.startsWith("->", at)) {
      at += 1;
    } else if (typeFrom >= 0 && OPENERS.includes(char)) {
      open.push(char);
    } else if (typeFrom >= 0 && open.length > 0) {
      if (CLOSERS.includes(char)) open.pop();
    } else if (valueDepth > 0) {
      if (char === "{") valueDepth += 1;
      else if (char === "}") valueDepth -= 1;
    } else if (char === "{" && line.slice(entryFrom, at).includes("=")) {
      valueDepth = 1;
    } else if ("{},;".includes(char)) {
      entryFrom = at + 1;
      typeFrom = -1;
    } else if (char === "=") {
      typeFrom = -1;
    } else if (char === ":" && typeFrom < 0 && ANNOTATED.test(line.slice(entryFrom, at))) {
      typeFrom = at + 1;
      open = [];
    }
  }
  if (typeFrom < 0) return undefined;
  const type = line.slice(typeFrom);
  return { type, namesKey: open.at(-1) === "{" && /[,;]\s*\w*$/.test(type) };
}

export const definitionTypeCompletions = (
  document: SparkdownDocument,
  tree: Tree,
  define: SyntaxNode,
  offset: number,
): CompletionItem[] | undefined => {
  const read = (from: number, to: number) => document.read(from, to);
  const lineFrom = document.offsetAt({ line: document.positionAt(offset).line, character: 0 });
  const typing = typeBeforeCursor(read(lineFrom, offset));
  if (!typing || stringPartAt(tree, offset)) return undefined;
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (node.name === "LuauTable" && node.from < lineFrom) return undefined;
  }
  if (typing.namesKey || !TYPE_STARTS.test(typing.type) || untypedDefinitionKind(define, read)) return [];
  const { builtin, aliases } = typeNamesInScope(tree, offset, read);
  const item = (label: string, description: string, kind: CompletionItemKind): CompletionItem => ({
    label,
    kind,
    labelDetails: { description },
  });
  return [
    ...aliases.map((name) => item(name, "type", CompletionItemKind.TypeParameter)),
    ...builtin.map((name) => item(name, "built-in type", CompletionItemKind.Keyword)),
  ];
};
