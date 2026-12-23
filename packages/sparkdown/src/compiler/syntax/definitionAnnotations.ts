import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName } from "./cstTraversal";
import { defineHeader, defineKindNode, defineMemberContent, OWN_KEYWORD_KINDS } from "./defineSyntax";
import { isSyntaxTrivia } from "./luauTreeHelpers";

const ANNOTATION = "LuauTypeAnnotationOperation";

const KEY_HOLDERS: ReadonlySet<string> = new Set(["LuauVariableAssignment", "LuauVariableAssignment_content"]);

const DEFINE_OPEN_TYPE = "LuauDefineOpenType";

const FIELD_ENDS: ReadonlySet<string> = new Set(["Newline", "LuauCommaSeparator", "LuauSemicolonSeparator"]);

export const propertyAnnotation = ((property: LinkedNode): LinkedNode | null => {
  let content = findChildByName(property, "LuauPropertyDefinition_content");
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === ANNOTATION) return child;
    if (!KEY_HOLDERS.has(child.name)) continue;
    content = findChildByName(child, `${child.name}_content`);
    const annotation = content && findChildByName(content, ANNOTATION);
    if (annotation) return annotation;
  }
  return null;
}) as <N extends SyntaxNodeLike>(property: N) => NodeOf<N> | null;

export const levelOpenAnnotation = ((level: LinkedNode): LinkedNode | null => {
  const open = findChildByName(level, DEFINE_OPEN_TYPE);
  return (open && getDescendent(ANNOTATION, open)) ?? null;
}) as <N extends SyntaxNodeLike>(level: N) => NodeOf<N> | null;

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

export function definitionAnnotations<N extends SyntaxNodeLike>(define: N): NodeOf<N>[] {
  const found: SyntaxNodeLike[] = [];
  const readLevel = (level: SyntaxNodeLike | null): void => {
    for (let child = level?.firstChild ?? null; child; child = child.nextSibling) {
      if (child.name === DEFINE_OPEN_TYPE) {
        const annotation = getDescendent(ANNOTATION, child as LinkedNode);
        if (annotation) found.push(annotation);
      } else if (child.name === "LuauDefineBlock") {
        readLevel(blockLevel(child));
      } else if (child.name === "LuauPropertyDefinition") {
        const annotation = propertyAnnotation(child);
        if (annotation) found.push(annotation);
        const block = propertyBlock(child);
        if (block) readLevel(blockLevel(block));
      }
    }
  };
  readLevel(defineMemberContent(define));
  return found as NodeOf<N>[];
}

export interface UnvaluedProperty {
  keyTo: number;
  type: { from: number; to: number };
  word: { from: number; to: number } | null;
  to: number;
}

function unvaluedPath(start: SyntaxNodeLike, read: (from: number, to: number) => string): UnvaluedProperty | null {
  const content = findChildByName(start, "LuauAccessPath_content");
  const parts: SyntaxNodeLike[] = [];
  for (let part = content?.firstChild ?? null; part; part = part.nextSibling) {
    if (part.name === "LuauAccessPart") parts.push(part);
  }
  const [name, accessor, ...rest] = parts;
  if (name?.firstChild?.name !== "LuauVariable" || accessor?.firstChild?.name !== "LuauMethodNameAccessor" || rest.length > 0) return null;
  const word = getDescendent("LuauFunctionName", accessor as LinkedNode);
  if (!word) return null;
  let to = word.to;
  let next: SyntaxNodeLike | null = start.nextSibling;
  if (next?.name === "LuauUnreadCharacter" && next.from === to && read(next.from, next.to) === "?") {
    to = next.to;
    next = next.nextSibling;
  }
  while (next && next.name !== "Newline" && isSyntaxTrivia(next)) next = next.nextSibling;
  if (next && !FIELD_ENDS.has(next.name)) return null;
  return { keyTo: name.to, type: { from: word.from, to }, word, to };
}

function unvaluedDeclaration(start: SyntaxNodeLike, read: (from: number, to: number) => string): UnvaluedProperty | null {
  const linked = start as LinkedNode;
  const key = getDescendent("LuauVariableName", linked);
  if (!key || !getDescendent("LuauScopeModifier", linked) || getDescendent("LuauAssignmentOperation", linked)) return null;
  const written = getDescendent("LuauTypeLiteral", linked);
  if (!written) return null;
  const to = written.from + read(written.from, written.to).trimEnd().length;
  const name = getDescendent(["LuauPrimitiveType", "LuauTypeName"], written);
  const isName = name?.from === written.from && name.to === to;
  return { keyTo: key.to, type: { from: written.from, to }, word: isName ? name : null, to };
}

export function unvaluedProperty(
  start: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): UnvaluedProperty | null {
  if (start.name === "LuauAccessPath") return unvaluedPath(start, read);
  return start.name === "LuauVariableDefinition" ? unvaluedDeclaration(start, read) : null;
}

export function untypedDefinitionKind(
  define: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): string | null {
  const header = defineHeader(define);
  const node = defineKindNode(define) ?? (header && getDescendent("LuauDefineName", header as LinkedNode));
  const kind = node ? read(node.from, node.to).trim() : "";
  return kind === "style" || OWN_KEYWORD_KINDS.has(kind) ? kind : null;
}
