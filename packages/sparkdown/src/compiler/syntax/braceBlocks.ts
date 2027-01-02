import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode, Tree } from "@lezer/common";
import { findChildByName, isErrorNode } from "./cstTraversal";
import { nodeNameSet } from "./ruleNames";

export const BRACE_BODY_NAMES = nodeNameSet(["LuauSparkleElementBlock"]);

export const STRUCT_KEYWORD_BLOCK_NAMES = nodeNameSet([
  "LuauLayout",
  "LuauComponent",
]);

export const KEYWORD_BRACE_BODY_NAMES = nodeNameSet(["LuauSparkleBraceBody"]);

const braceBodyOf = (block: LinkedNode): LinkedNode | null => {
  const content = findChildByName(block, `${block.name}_content`);
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (KEYWORD_BRACE_BODY_NAMES.has(child.name)) return child;
  }
  return null;
};

export const keywordBraceBody = braceBodyOf as <N extends SyntaxNodeLike>(block: N) => NodeOf<N> | null;

function skippedBefore(node: LinkedNode, before: number): LinkedNode | null {
  for (let child = node.firstChild; child && child.from < before; child = child.nextSibling) {
    if (isErrorNode(child) && child.to > child.from) return child;
    const inner = skippedBefore(child, before);
    if (inner) return inner;
  }
  return null;
}

export const skippedHeaderToken = ((block: LinkedNode, lineTo: number = block.to): LinkedNode | null =>
  skippedBefore(block, Math.min(braceBodyOf(block)?.from ?? lineTo, lineTo))) as <N extends SyntaxNodeLike>(
  block: N,
  lineTo?: number,
) => NodeOf<N> | null;

export function braceBodyParts(body: SyntaxNode): {
  begin: SyntaxNode | null;
  content: SyntaxNode | null;
  end: SyntaxNode | null;
} {
  return {
    begin: findChildByName(body, `${body.name}_begin`),
    content: findChildByName(body, `${body.name}_content`),
    end: findChildByName(body, `${body.name}_end`),
  };
}

export function blockOpenBrace(body: SyntaxNode): SyntaxNode | null {
  const { begin } = braceBodyParts(body);
  return begin ? (getDescendent("LuauStructBlockOpen", begin) ?? null) : null;
}

export function blockIsClosed(body: SyntaxNode): boolean {
  const { end } = braceBodyParts(body);
  return !!end && end.to > end.from && !!getDescendent("LuauStructBlockClose", end);
}

export function braceBodyCloseFrom(body: SyntaxNode): number {
  const { end } = braceBodyParts(body);
  return end && end.to > end.from ? end.from : body.to;
}

export function braceBodyHolds(body: SyntaxNode, offset: number): boolean {
  const { begin } = braceBodyParts(body);
  const openTo = begin ? begin.to : body.from + 1;
  return offset >= openTo && offset <= braceBodyCloseFrom(body);
}

export function braceBodyOwner(body: SyntaxNode): SyntaxNode {
  const content = body.parent;
  const owner = content?.parent;
  return owner && owner.name === "LuauSparkleElement" ? owner : body;
}

export function sparkleElementKeyParts(element: SyntaxNode): {
  name: SyntaxNode | null;
  slotName: SyntaxNode | null;
  words: SyntaxNode[];
  call: boolean;
} {
  const begin = findChildByName(element, "LuauSparkleElement_begin");
  const content = findChildByName(element, "LuauSparkleElement_content");
  const words: SyntaxNode[] = [];
  let name: SyntaxNode | null = null;
  let slotName: SyntaxNode | null = null;
  let call = false;
  const walk = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      switch (child.name) {
        case "LuauSparkleElementName":
        case "LuauSparkleEntryElementName":
        case "BuiltinComponentName":
          name ??= child;
          break;
        case "LuauSparkleSlotName":
          slotName = child;
          break;
        default:
          walk(child);
      }
    }
  };
  if (begin) walk(begin);
  if (content?.firstChild?.name === "LuauSparkleCallArguments") call = true;
  if (content) words.push(...sparklePartWords(content));
  return { name, slotName, words, call };
}

export function sparklePartWords(content: SyntaxNode): SyntaxNode[] {
  const words: SyntaxNode[] = [];
  const walk = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      switch (child.name) {
        case "LuauSparkleClassName":
          words.push(child);
          break;
        case "LuauSparklePropAttribute":
        case "LuauSparkleEventAttribute":
        case "LuauSparkleEventClosureAttribute":
        case "LuauSparklePropClosureAttribute":
        case "LuauSparkleEventParenAttribute":
        case "LuauSparklePropParenAttribute":
        case "LuauElementContentStringPlain":
        case "LuauSparkleElementBlock":
          break;
        default:
          walk(child);
      }
    }
  };
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (child.name === "LuauSparkleElementParts") {
      walk(child);
    } else if (
      child.name === "LuauSparkleEventClosureAttribute" ||
      child.name === "LuauSparklePropClosureAttribute"
    ) {
      const inner = findChildByName(child, `${child.name}_content`);
      for (let part = inner?.firstChild; part; part = part.nextSibling) {
        if (part.name === "LuauSparkleElementParts") walk(part);
      }
    }
  }
  return words;
}

export function braceBodyKey(
  body: SyntaxNode,
  read: (from: number, to: number) => string,
): string | null {
  const owner = braceBodyOwner(body);
  if (owner.name === "LuauSparkleElement") {
    const { name, slotName, words, call } = sparkleElementKeyParts(owner);
    if (call) return null;
    return [name, slotName, ...words]
      .filter((n): n is SyntaxNode => !!n)
      .map((n) => read(n.from, n.to).trim())
      .join(" ");
  }
  return null;
}

const CLOSURE_VALUES: Readonly<Record<string, readonly string[]>> = {
  LuauSparkleEventClosureAttribute: ["LuauSparkleHandlerClosure"],
  LuauSparklePropClosureAttribute: ["LuauSparklePropClosure", "LuauSparklePropLineCall"],
};

export const isSparkleClosureAttribute = (name: string): boolean => Object.hasOwn(CLOSURE_VALUES, name);

export function sparkleAttributeName<N extends SyntaxNodeLike>(attribute: N): NodeOf<N> | null {
  const named = findChildByName(attribute as unknown as LinkedNode, `${attribute.name}_begin`) ?? attribute;
  const name = getDescendent(["StyleAttributeName", "EventAttributeName"], named as unknown as LinkedNode);
  return (name ?? null) as NodeOf<N> | null;
}

export function sparkleAttributeValue(attribute: SyntaxNode): SyntaxNode {
  const inner = findChildByName(attribute, `${attribute.name}_content`);
  for (let part = inner?.firstChild; part; part = part.nextSibling) {
    if (CLOSURE_VALUES[attribute.name]?.includes(part.name)) return part;
  }
  return attribute;
}

export const sparkleClosureAttributeEnd = (attribute: SyntaxNode): number => sparkleAttributeValue(attribute).to;

const LAYOUT_CODE = /Closure(?!Attribute)|Interpolat|CallArguments/;

export const isLayoutCode = (name: string): boolean => LAYOUT_CODE.test(name);

export interface BraceBlockPath {
  path: string[];
  body: SyntaxNode;
  outerFrom: number;
}

const ENTRY_SEPARATOR_NAMES = nodeNameSet([
  "LuauStructBlockOpen",
  "LuauStructBlockClose",
  "LuauStructBlockSeparator",
  "LuauStructBlockEntryComma",
  "LuauStructBlockTrailingComma",
]);

const UNCLOSED_QUOTE_TOKEN_NAMES = nodeNameSet([
  "LuauSparkleElementInvalid",
  "InlinePropLiteralValue",
  "LuauSparklePropWord",
]);

const QUOTES = ['"', "'", "`"];

export function braceEntryAt(
  tree: Tree,
  offset: number,
  lineFrom: number,
  read: (from: number, to: number) => string,
): string {
  const separators: number[] = [];
  let openQuote = -1;
  tree.iterate({
    from: lineFrom,
    to: offset,
    enter: (node) => {
      if (node.to > offset && node.from >= offset) return false;
      if (ENTRY_SEPARATOR_NAMES.has(node.name) && node.to <= offset) {
        separators.push(node.to);
      } else if (node.name === "LuauSparkleElement_begin" && node.from < offset) {
        separators.push(node.from);
      } else if (UNCLOSED_QUOTE_TOKEN_NAMES.has(node.name)) {
        const quote = read(node.from, node.from + 1);
        if (
          QUOTES.includes(quote) &&
          read(node.from, offset).split(quote).length % 2 === 0
        ) {
          openQuote = Math.max(openQuote, node.from);
        }
      }
      return undefined;
    },
  });
  const before = (limit: number) =>
    separators.reduce(
      (start, to) => (to <= limit ? Math.max(start, to) : start),
      lineFrom,
    );
  const start = openQuote >= 0 ? before(openQuote) : before(offset);
  return read(start, offset);
}

const ELEMENT_VALUE_NAMES = nodeNameSet([
  "LuauSparklePropAttribute",
  "LuauSparkleEventAttribute",
  "LuauSparkleEventClosureAttribute",
  "LuauSparkleHandlerClosure",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropClosure",
  "LuauSparkleEventParenAttribute",
  "LuauSparklePropParenAttribute",
]);

export function insideElementValue(tree: Tree, offset: number): boolean {
  for (
    let node: SyntaxNode | null = tree.resolveInner(offset, -1);
    node;
    node = node.parent
  ) {
    if (BRACE_BODY_NAMES.has(node.name)) return false;
    if (ELEMENT_VALUE_NAMES.has(node.name) && offset > node.from && offset <= sparkleClosureAttributeEnd(node)) return true;
  }
  return false;
}

export function entryInsideValue(entry: string): boolean {
  return entry.includes("=") || entryInsideQuote(entry);
}

export function entryInsideQuote(entry: string): boolean {
  return /["`]|(?:^|[^\p{L}\p{N}_])'/u.test(entry);
}

export function braceBlockPathAt(
  tree: Tree,
  offset: number,
  read: (from: number, to: number) => string,
): BraceBlockPath | null {
  const path: string[] = [];
  let innermost: SyntaxNode | null = null;
  let outermost: SyntaxNode | null = null;
  for (
    let node: SyntaxNode | null = tree.resolveInner(offset, -1);
    node;
    node = node.parent
  ) {
    if (!BRACE_BODY_NAMES.has(node.name) || !braceBodyHolds(node, offset)) {
      continue;
    }
    innermost ??= node;
    outermost = node;
    const key = braceBodyKey(node, read);
    if (key != null) path.unshift(key);
  }
  return innermost && outermost
    ? { path, body: innermost, outerFrom: braceBodyOwner(outermost).from }
    : null;
}
