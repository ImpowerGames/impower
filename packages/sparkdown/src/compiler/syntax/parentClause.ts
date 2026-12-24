import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { skippedHeaderToken } from "./braceBlocks";
import { defineHeader, firstUnexpectedHeaderToken, ownKeywordNode } from "./defineSyntax";
import { isSyntaxTrivia } from "./luauTreeHelpers";
import type { SparkdownNodeName } from "../types/documentTypes";

type Read = (from: number, to: number) => string;

const PARENT_CLAUSE = "[as PARENT] ";

export const BRACE_HEADERS: Readonly<Partial<Record<SparkdownNodeName, string>>> = {
  LuauDefine: `KIND.NAME ${PARENT_CLAUSE}{`,
  LuauLayout: `NAME [in SCREEN] ${PARENT_CLAUSE}{`,
  LuauScreen: "NAME {",
  LuauComponent: `NAME[(PARAMETERS)] ${PARENT_CLAUSE}{`,
};

const KEYWORD_HEADERS: SparkdownNodeName[] = ["LuauLayoutNameAndInheritance", "LuauComponentNameAndInheritance"];

const headerWithParent = (declaration: LinkedNode): LinkedNode | null =>
  ownKeywordNode(declaration) ? (getDescendent(KEYWORD_HEADERS, declaration) ?? null) : defineHeader(declaration);

export const headerParentNode = ((declaration: LinkedNode): LinkedNode | null => {
  const header = headerWithParent(declaration);
  return (header && getDescendent("LuauDefineParentName", header)) ?? null;
}) as <N extends SyntaxNodeLike>(declaration: N) => NodeOf<N> | null;

function firstTokenFrom(node: SyntaxNodeLike, from: number): SyntaxNodeLike | null {
  if (node.to <= from || node.to === node.from || isSyntaxTrivia(node)) return null;
  if (!node.firstChild) return node;
  for (let child: SyntaxNodeLike | null = node.firstChild; child; child = child.nextSibling) {
    const token = firstTokenFrom(child, from);
    if (token) return token;
  }
  return null;
}

function unnamedParentWord(declaration: SyntaxNodeLike, lineTo: number, read: Read): SyntaxNodeLike | null {
  const header = headerWithParent(declaration as LinkedNode);
  const clause = header && getDescendent("LuauInheritanceOperation", header);
  if (clause) {
    return headerParentNode(declaration) ? null : (getDescendent("LuauAsKeyword", clause) ?? null);
  }
  const unread = ownKeywordNode(declaration)
    ? skippedHeaderToken(declaration, lineTo)
    : firstUnexpectedHeaderToken(declaration);
  return unread && unread.from < lineTo && read(unread.from, unread.to) === "as" ? unread : null;
}

export function parentWordWithoutName(
  declaration: SyntaxNodeLike,
  lineTo: number,
  read: Read,
): SyntaxNodeLike | null {
  if (!BRACE_HEADERS[declaration.name as SparkdownNodeName]?.includes(PARENT_CLAUSE)) return null;
  const word = unnamedParentWord(declaration, lineTo, read);
  if (!word) return null;
  const next = firstTokenFrom(declaration, word.to);
  if (!next || next.from >= lineTo) return word;
  const text = read(next.from, next.to);
  return text === "{" || (declaration.name === "LuauLayout" && text === "in") ? word : null;
}

export function missingParentMessage(declaration: SyntaxNodeLike, keyword: string): string {
  const header = `${keyword} ${BRACE_HEADERS[declaration.name as SparkdownNodeName]}`;
  const named = header.replace(PARENT_CLAUSE, "as PARENT ");
  return `This ${keyword} has no parent name after \`as\`. Write \`${named}\`, or leave out \`as\`: \`${header.replace(PARENT_CLAUSE, "")}\`.`;
}
