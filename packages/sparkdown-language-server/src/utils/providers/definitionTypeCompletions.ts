import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { ANNOTATION, nodeNameSet, untypedDefinitionKind, withBlankSpan } from "@impower/sparkdown/src/compiler/syntax";
import { readLuauTrivia } from "@impower/sparkdown/src/compiler/typecheck";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { type CompletionItem, CompletionItemKind } from "vscode-languageserver";
import { stringPartAt } from "./defineValueAt";
import { typeNamesInScope } from "./typeNamesInScope";

const ANNOTATED = /^\s*(?:(?:[A-Za-z]+\s+)*(?:[\p{L}_][\p{L}\p{N}_-]*|\[[^\]]*\]|\([^()]*\))|[.]{3})\s*$/u;

const TYPE_STARTS = /(?:^|[|&<({[,:]|->)\s*(?:[A-Za-z_]\w*)?$/;

const OPENERS = new Set(["(", "{", "<", "["]);
const CLOSERS = new Set([")", "}", ">", "]"]);
const FIELD_BREAKS = new Set(["{", "}", ",", ";"]);
const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const TYPEOF = "typeof";

export function typeBeforeCursor(line: string): { type: string; namesKey: boolean } | undefined {
  const { tokens, comments } = readLuauTrivia(line, 0, line.length);
  if (comments.some(({ from, to, line: toLineEnd }) => toLineEnd || !/\]=*\]\s*$/.test(line.slice(from, to)))) return undefined;
  const code = comments.reduce((text, { from, to }) => withBlankSpan(text, from, to), line);
  let entryFrom = 0;
  let typeFrom = -1;
  let valueDepth = 0;
  let open: string[] = [];
  let previous = "";
  for (const { from, to, text } of tokens) {
    const before = previous;
    previous = text;
    if (typeFrom >= 0 && before === TYPEOF && text === "(") {
      open.push(TYPEOF);
    } else if (typeFrom >= 0 && !open.includes(TYPEOF) && (text === "=" || ((text === "(" || text === "{") && NAME.test(before)))) {
      typeFrom = -1;
    } else if (typeFrom >= 0 && OPENERS.has(text)) {
      open.push(text);
    } else if (typeFrom >= 0 && open.length > 0) {
      if (CLOSERS.has(text)) open.pop();
    } else if (valueDepth > 0) {
      if (text === "{") valueDepth += 1;
      else if (text === "}") valueDepth -= 1;
    } else if (text === "{" && code.slice(entryFrom, from).includes("=")) {
      valueDepth = 1;
    } else if (FIELD_BREAKS.has(text)) {
      entryFrom = to;
      typeFrom = -1;
    } else if (text === ":" && typeFrom < 0 && ANNOTATED.test(code.slice(entryFrom, from))) {
      typeFrom = to;
      open = [];
    }
  }
  if (typeFrom < 0 || open.includes(TYPEOF)) return undefined;
  const type = code.slice(typeFrom);
  return { type, namesKey: open.at(-1) === "{" && /[,;]\s*\w*$/.test(type) };
}

const DEFINITION_LEVELS: ReadonlySet<string> = nodeNameSet([
  "LuauDefine_content",
  "LuauDefineBody",
  "LuauDefineBody_content",
  "LuauPropertyDefinition",
  "LuauPropertyDefinition_content",
  "LuauDefineBlockAssignment",
  "LuauDefineBlockAssignment_content",
  "LuauDefineBlock",
  "LuauDefineBlock_content",
]);

function isInValueFromEarlierLine(inner: SyntaxNode, lineFrom: number): boolean {
  for (let node: SyntaxNode | null = inner; node && node.name !== "LuauDefine"; node = node.parent) {
    if (node.name === ANNOTATION) return false;
    if (node.from < lineFrom && !DEFINITION_LEVELS.has(node.name)) return true;
  }
  return false;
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
  if (isInValueFromEarlierLine(tree.resolveInner(offset, -1), lineFrom)) return undefined;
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
