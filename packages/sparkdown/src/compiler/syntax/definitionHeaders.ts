import type { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { keywordBraceBody, sparkleElementKeyParts, STRUCT_KEYWORD_BLOCK_NAMES } from "./braceBlocks";
import { amendKeywordNode } from "./amendSyntax";
import { findChildByName } from "./cstTraversal";
import {
  DEFINE_BLOCK_CONTENT,
  defineBody,
  defineHeader,
  defineKindNode,
  defineWrittenKindNode,
  isDefineMemberContent,
} from "./defineSyntax";

type ReadText = (from: number, to: number) => string;

export interface TreeAndText {
  readonly tree: Tree;
  readonly text: Text;
}

interface HeaderReading {
  readonly path: string;
  readonly kind: string;
}

interface OpenHeader extends HeaderReading {
  readonly to: number;
}

export interface ChangedHeaderEnds {
  readonly path: number;
  readonly kind: number;
}

function blocksStartingWithin(container: SyntaxNode, from: number, to: number): number {
  let blocks = 0;
  for (let child = container.childAfter(from - 1); child && child.from < to; child = child.nextSibling) {
    if (child.name === "LuauDefineBlock" && child.from >= from) blocks += 1;
  }
  return blocks;
}

function defineKindReading(define: SyntaxNode, read: ReadText): string {
  const written = defineWrittenKindNode(define);
  const kind = defineKindNode(define);
  const header = defineHeader(define);
  const name = header && !kind ? getDescendent("LuauDefineName", header) : null;
  const words = [written, kind, name].map((word) => (word ? read(word.from, word.to).trim() : null));
  return JSON.stringify([!!amendKeywordNode(define), ...words]);
}

function headerReading(node: SyntaxNode, text: Text, from: number, to: number): HeaderReading | null {
  const read: ReadText = (start, end) => text.sliceString(start, end);
  if (node.name === "LuauDefine") {
    const header = read(node.from, defineBody(node)?.from ?? text.lineAt(node.from).to);
    return { path: header, kind: defineKindReading(node, read) };
  }
  if (STRUCT_KEYWORD_BLOCK_NAMES.has(node.name)) {
    return { path: read(node.from, keywordBraceBody(node)?.from ?? text.lineAt(node.from).to), kind: "" };
  }
  if (node.name === "LuauDefineBlockAssignment") {
    const begin = findChildByName(node, "LuauDefineBlockAssignment_begin");
    const key = begin ? read(begin.from, begin.to) : "";
    return { path: key, kind: key };
  }
  if (node.name === "LuauSparkleElement") {
    const { name, slotName, words, call } = sparkleElementKeyParts(node);
    const parts = [name, slotName, ...words].map((part) => part && read(part.from, part.to));
    return { path: JSON.stringify([call, ...parts]), kind: "" };
  }
  if (node.name === DEFINE_BLOCK_CONTENT || isDefineMemberContent(node)) {
    return { path: String(blocksStartingWithin(node, from, to)), kind: "" };
  }
  return null;
}

function headersOpenAt({ tree, text }: TreeAndText, from: number, to: number): OpenHeader[] {
  const headers: OpenHeader[] = [];
  for (let node: SyntaxNode | null = tree.resolveInner(to, 1); node; node = node.parent) {
    if (node.from >= to || node.to <= to) continue;
    const reading = headerReading(node, text, from, to);
    if (reading) headers.push({ path: `${node.name} ${reading.path}`, kind: `${node.name} ${reading.kind}`, to: node.to });
  }
  return headers.reverse();
}

export function changedHeaderEnds(before: TreeAndText, after: TreeAndText, from: number, to: number): ChangedHeaderEnds {
  const shift = after.text.length - before.text.length;
  const now = headersOpenAt(after, from, to);
  const was = headersOpenAt(before, from, to - shift);
  const endOf = (reading: keyof HeaderReading): number => {
    for (let i = 0; i < Math.max(now.length, was.length); i++) {
      if (now[i]?.[reading] === was[i]?.[reading]) continue;
      return Math.min(Math.max(now[i]?.to ?? to, (was[i]?.to ?? to - shift) + shift), after.text.length);
    }
    return to;
  };
  return { path: endOf("path"), kind: endOf("kind") };
}
