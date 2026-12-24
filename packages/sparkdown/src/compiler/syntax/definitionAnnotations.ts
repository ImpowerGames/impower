import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName } from "./cstTraversal";
import {
  ANNOTATION,
  defineHeader,
  defineKindNode,
  defineMemberContent,
  OWN_KEYWORD_KINDS,
  propertyAnnotation,
  propertyAssignment,
} from "./defineSyntax";

const DEFINE_OPEN_TYPE = "LuauDefineOpenType";

export const levelOpenAnnotations = ((level: LinkedNode): LinkedNode[] => {
  const annotations: LinkedNode[] = [];
  for (let child = level.firstChild; child; child = child.nextSibling) {
    const annotation = child.name === DEFINE_OPEN_TYPE && getDescendent(ANNOTATION, child);
    if (annotation) annotations.push(annotation);
  }
  return annotations;
}) as <N extends SyntaxNodeLike>(level: N) => NodeOf<N>[];

export function isRepeatedOpenType(annotation: SyntaxNodeLike): boolean {
  let mark = annotation.parent;
  while (mark && mark.name !== DEFINE_OPEN_TYPE && mark.name !== "LuauPropertyDefinition") mark = mark.parent;
  if (mark?.name !== DEFINE_OPEN_TYPE) return false;
  for (let node = mark.prevSibling; node; node = node.prevSibling) if (node.name === DEFINE_OPEN_TYPE) return true;
  return false;
}

export const lastOpenNode = ((mark: LinkedNode): LinkedNode => {
  const next = mark.nextSibling;
  return next?.name === DEFINE_OPEN_TYPE ? next : mark;
}) as <N extends SyntaxNodeLike>(mark: N) => N;

export function withBlankSpan(text: string, from: number, to: number): string {
  const start = Math.min(Math.max(from, 0), text.length);
  const end = Math.min(Math.max(to, start), text.length);
  return text.slice(0, start) + text.slice(start, end).replace(/[^\r\n]/g, " ") + text.slice(end);
}

export const propertyBlock = ((property: LinkedNode): LinkedNode | null => {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  const assignment = content && findChildByName(content, "LuauDefineBlockAssignment");
  const held = assignment && findChildByName(assignment, "LuauDefineBlockAssignment_content");
  return held ? findChildByName(held, "LuauDefineBlock") : null;
}) as <N extends SyntaxNodeLike>(property: N) => NodeOf<N> | null;

export const blockLevel = ((block: LinkedNode): LinkedNode | null =>
  findChildByName(block, "LuauDefineBlock_content")) as <N extends SyntaxNodeLike>(block: N) => NodeOf<N> | null;

const UNFINISHED_TYPE = "LuauDefineUnfinishedType";
const OPEN_MISSING_TYPE = "LuauDefineOpenMissingType";

function unfinishedPropertyType(property: SyntaxNodeLike): SyntaxNodeLike | null {
  const content = findChildByName(property as LinkedNode, "LuauPropertyDefinition_content");
  const colon = content && findChildByName(content, "LuauPropertyColonAssignment");
  const held = colon ? findChildByName(colon, "LuauPropertyColonAssignment_content") : content;
  return held && findChildByName(held, UNFINISHED_TYPE);
}

function writtenAnnotations<N extends SyntaxNodeLike>(
  define: N,
  read: (from: number, to: number) => string,
): { valued: NodeOf<N>[]; unvalued: NodeOf<N>[] } {
  const valued: SyntaxNodeLike[] = [];
  const unvalued: SyntaxNodeLike[] = [];
  const readLevel = (level: SyntaxNodeLike | null): void => {
    for (let child = level?.firstChild ?? null; child; child = child.nextSibling) {
      if (child.name === DEFINE_OPEN_TYPE) {
        const annotation = getDescendent(ANNOTATION, child as LinkedNode);
        const unfinished = getDescendent([UNFINISHED_TYPE, OPEN_MISSING_TYPE], child as LinkedNode);
        if (annotation) valued.push(annotation);
        if (unfinished) unvalued.push(unfinished);
      } else if (child.name === "LuauDefineBlock") {
        readLevel(blockLevel(child));
      } else if (child.name === "LuauPropertyDefinition") {
        const annotation = propertyAnnotation(child);
        const unfinished = annotation ? null : unfinishedPropertyType(child);
        if (annotation) (unvaluedAnnotation(child) ? unvalued : valued).push(annotation);
        else if (unfinished) unvalued.push(unfinished);
        const block = propertyBlock(child);
        if (block) readLevel(blockLevel(block));
      }
    }
  };
  if (read(define.from, define.to).includes(":")) readLevel(defineMemberContent(define));
  return { valued: valued as NodeOf<N>[], unvalued: unvalued as NodeOf<N>[] };
}

export const definitionAnnotations = <N extends SyntaxNodeLike>(
  define: N,
  read: (from: number, to: number) => string,
): NodeOf<N>[] => writtenAnnotations(define, read).valued;

export const unvaluedTypes = <N extends SyntaxNodeLike>(
  define: N,
  read: (from: number, to: number) => string,
): NodeOf<N>[] => writtenAnnotations(define, read).unvalued;

export const unvaluedAnnotation = ((property: LinkedNode): LinkedNode | null => {
  const annotation = property.name === "LuauPropertyDefinition" ? propertyAnnotation(property) : null;
  return annotation && !propertyBlock(property) && !propertyAssignment(property) ? annotation : null;
}) as <N extends SyntaxNodeLike>(property: N) => NodeOf<N> | null;

export const openMissingType = ((mark: LinkedNode): LinkedNode | null =>
  getDescendent(OPEN_MISSING_TYPE, lastOpenNode(mark)) ?? null) as <N extends SyntaxNodeLike>(mark: N) => NodeOf<N> | null;

export const unfinishedTypeOperator = ((node: LinkedNode): LinkedNode | null =>
  getDescendent("LuauDefineLastTypeOperator", node) ?? null) as <N extends SyntaxNodeLike>(node: N) => NodeOf<N> | null;

export function untypedDefinitionKind(
  define: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): string | null {
  const header = defineHeader(define);
  const node = defineKindNode(define) ?? (header && getDescendent("LuauDefineName", header as LinkedNode));
  const kind = node ? read(node.from, node.to).trim() : "";
  return kind === "style" || OWN_KEYWORD_KINDS.has(kind) ? kind : null;
}
