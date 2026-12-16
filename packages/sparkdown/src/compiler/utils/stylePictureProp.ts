import type { SyntaxNode } from "@lezer/common";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { getPictureName } from "../../../../sparkle-style-transformer/src/utils/transformers";
import { joinSparkleContinuations } from "../lower/utils/sparkleContinuations";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { sparkleElementKeyParts, structBlockKeyNode } from "./braceBlocks";
import { configDefineKind, defineHeader } from "./defineParts";
import { configDefineFields, readConfigDefine } from "../lower/lowerers/configDefineReading";
import { hashText } from "../../morph/hash";
import { AstExprConstantString } from "../typecheck/Ast";
import { readSelectorPath, subjectsAlong } from "./styleImageConditions";

export const STYLE_PICTURE_HOSTS: ReadonlySet<string> = new Set([
  "LuauStructBlockProperty",
  "LuauSparklePropAttribute",
  "LuauDefine",
]);

export type StylePictureName = "image" | "background-image";

export interface StylePictureProp {
  property: StylePictureName;
  key: { from: number; to: number };
  value?: { text: string; from: number; to: number };
  bound?: { from: number; to: number };
  inline: boolean;
  targets?: string[];
}

const PICTURE_PROPS = new Set<string>(["image", "background-image"]);

const PICTURE_WORD = /image|\\/i;

const BOUND_VALUES = new Set(["LuauSparklePropClosure", "LuauInterpolatedStringExpression", "LuauFunctionCallShorthand"]);

const STYLE_HOSTS = new Set(["LuauStyle"]);

const STOP_HOSTS = new Set(["LuauLayout", "LuauScreen", "LuauComponent", "LuauMorph", "LuauAnimation", "LuauTheme"]);

const insideStyle = (node: SyntaxNodeLike): boolean => {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (STYLE_HOSTS.has(parent.name)) return true;
    if (STOP_HOSTS.has(parent.name)) return false;
  }
  return false;
};

const childNamed = <N extends SyntaxNodeLike>(node: N, name: string): NodeOf<N> | null => {
  for (let child = (node as unknown as LinkedNode).firstChild; child; child = child.nextSibling) {
    if (child.name === name) return child as NodeOf<N>;
  }
  return null;
};

const firstDescendantIn = (node: SyntaxNodeLike, names: ReadonlySet<string>): SyntaxNodeLike | null => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (names.has(child.name)) return child;
    const inner = firstDescendantIn(child, names);
    if (inner) return inner;
  }
  return null;
};

const pictureValue = (read: (from: number, to: number) => string, from: number, to: number) => {
  const raw = read(from, to);
  const start = raw.length - raw.trimStart().length;
  const end = raw.trimEnd().length;
  let valueFrom = from + start;
  let valueTo = from + end;
  const trimmed = raw.slice(start, end);
  if (trimmed.length >= 2 && (trimmed[0] === '"' || trimmed[0] === "'") && trimmed.endsWith(trimmed[0]!)) {
    valueFrom += 1;
    valueTo -= 1;
  }
  return { text: getPictureName(trimmed), from: valueFrom, to: valueTo };
};

export const readStylePictureProps = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): StylePictureProp[] => {
  if (node.name !== "LuauDefine") {
    const prop = readStylePictureProp(node, read);
    return prop ? [prop] : [];
  }
  if (configDefineKind(node, read) !== "style") return [];
  const text = read(node.from, node.to);
  if (!PICTURE_WORD.test(text)) return [];
  const key = `${text.length}:${hashText(text)}`;
  let relative = recentDefinePictureProps.get(key);
  if (relative) {
    recentDefinePictureProps.delete(key);
  } else {
    relative = readDefinePictureProps(node, read).map((prop) => shiftPictureProp(prop, -node.from));
    if (recentDefinePictureProps.size >= RECENT_DEFINE_PICTURE_PROPS) {
      recentDefinePictureProps.delete(recentDefinePictureProps.keys().next().value!);
    }
  }
  recentDefinePictureProps.set(key, relative);
  return relative.map((prop) => shiftPictureProp(prop, node.from));
};

const RECENT_DEFINE_PICTURE_PROPS = 1024;

const recentDefinePictureProps = new Map<string, StylePictureProp[]>();

const shiftSpan = <Span extends { from: number; to: number }>(span: Span, by: number): Span => ({
  ...span,
  from: span.from + by,
  to: span.to + by,
});

const shiftPictureProp = (prop: StylePictureProp, by: number): StylePictureProp => ({
  ...prop,
  key: shiftSpan(prop.key, by),
  ...(prop.value ? { value: shiftSpan(prop.value, by) } : {}),
  ...(prop.bound ? { bound: shiftSpan(prop.bound, by) } : {}),
});

const readDefinePictureProps = (node: SyntaxNodeLike, read: (from: number, to: number) => string): StylePictureProp[] => {
  const reading = readConfigDefine(node, read);
  if (!reading) return [];
  const header = defineHeader(node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : null;
  const styleName = nameNode ? read(nameNode.from, nameNode.to).trim() : "";
  return configDefineFields(reading.fields, (key) => PICTURE_PROPS.has(getSparklePropertyName(key))).map(({ path, field }) => {
    const expr = field.value.kind === "scalar" ? field.value.expr : null;
    const value =
      field.value.kind === "scalar" && expr instanceof AstExprConstantString
        ? field.value.span
        : null;
    const readings = readSelectorPath(path);
    return {
      property: getSparklePropertyName(field.key) as StylePictureName,
      key: field.keySpan,
      ...(value ? { value: pictureValue(read, value.from, value.to) } : {}),
      inline: false,
      targets: readings && styleName ? subjectsAlong(readings, styleName) : [],
    };
  });
};

export const readStylePictureProp = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): StylePictureProp | undefined => {
  if (node.name === "LuauStructBlockProperty") {
    const keyNode = node.firstChild;
    if (!keyNode || !insideStyle(node)) return undefined;
    const name = getSparklePropertyName(read(keyNode.from, keyNode.to).trim());
    if (!PICTURE_PROPS.has(name)) return undefined;
    const valueNode = childNamed(node, "LuauStructBlockProperty_c3");
    return {
      property: name as StylePictureName,
      key: { from: keyNode.from, to: keyNode.to },
      ...(valueNode && valueNode.to > valueNode.from ? { value: pictureValue(read, valueNode.from, valueNode.to) } : {}),
      inline: false,
    };
  }
  if (node.name === "LuauSparklePropAttribute") {
    const keyNode = firstDescendantIn(node, new Set(["StyleAttributeName"]));
    if (!keyNode) return undefined;
    const name = getSparklePropertyName(read(keyNode.from, keyNode.to).trim().replace(/^#/, ""));
    if (!PICTURE_PROPS.has(name)) return undefined;
    const bound = firstDescendantIn(node, BOUND_VALUES);
    const literal = firstDescendantIn(node, new Set(["InlinePropLiteralValue"]));
    return {
      property: name as StylePictureName,
      key: { from: keyNode.from, to: keyNode.to },
      ...(bound ? { bound: { from: bound.from, to: bound.to } } : {}),
      ...(!bound && literal ? { value: pictureValue(read, literal.from, literal.to) } : {}),
      inline: true,
    };
  }
  return undefined;
};

const ELEMENT_CONTENT = new Set(["LuauElementContentStringPlain", "LuauElementContentStringSingleQuoted"]);

export type ContinuationOwners = Map<number, Map<number, SyntaxNode>>;

export const readImageElementContent = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  owners: ContinuationOwners,
): { text: string; from: number; to: number } | undefined => {
  if (!ELEMENT_CONTENT.has(node.name)) return undefined;
  let owner = node.parent;
  while (owner && owner.name !== "LuauSparkleElement" && owner.name !== "LuauSparkleElementContinuation") {
    owner = owner.parent;
  }
  const element = owner?.name === "LuauSparkleElementContinuation" ? continuedElement(owner, owners) : owner;
  if (!element) return undefined;
  const { name } = sparkleElementKeyParts(element);
  if (!name || read(name.from, name.to).trim() !== "image") return undefined;
  return pictureValue(read, node.from, node.to);
};

const SPARKLE_HOSTS = new Set(["LuauLayout", "LuauComponent", "LuauScreen"]);

const continuedElement = (continuation: SyntaxNode, owners: ContinuationOwners): SyntaxNode | null => {
  let host = continuation.parent;
  while (host && !SPARKLE_HOSTS.has(host.name)) host = host.parent;
  const body = host ? childNamed(host, `${host.name}_content`) : null;
  if (!body) return null;
  let byLine = owners.get(body.from);
  if (!byLine) {
    byLine = continuationOwnersIn(body);
    owners.set(body.from, byLine);
  }
  return byLine.get(continuation.from) ?? null;
};

const continuationOwnersIn = (body: SyntaxNode): Map<number, SyntaxNode> => {
  const { continuations } = joinSparkleContinuations(body);
  const byLine = new Map<number, SyntaxNode>();
  if (continuations.size === 0) return byLine;
  const elements = new Map<number, SyntaxNode>();
  const cursor = body.cursor();
  do {
    if (cursor.name === "LuauSparkleElement" && continuations.has(cursor.from)) elements.set(cursor.from, cursor.node);
  } while (elements.size < continuations.size && cursor.next() && cursor.from < body.to);
  for (const [from, lines] of continuations) {
    const element = elements.get(from);
    if (element) for (const line of lines) byLine.set(line.from, element);
  }
  return byLine;
};

export const stylePictureTargets = (node: SyntaxNodeLike, read: (from: number, to: number) => string): string[] => {
  const keys: string[] = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "LuauStructBlock") {
      const key = structBlockKeyNode(parent);
      if (key) keys.unshift(read(key.from, key.to));
    }
    if (parent.name === "LuauStyle") {
      const name = firstDescendantIn(parent, new Set(["LuauDefineName"]));
      const readings = readSelectorPath(keys);
      return readings && name ? subjectsAlong(readings, read(name.from, name.to).trim()) : [];
    }
  }
  return [];
};

const PICTURE_BASE = /^[\p{L}_][\p{L}\p{N}_~-]*$/u;

const PICTURE_OPTION = /^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)?$/u;

export const isPictureWithOptions = (text: string): boolean => {
  const { base, options } = pictureNameParts(text);
  return text.includes(":") && PICTURE_BASE.test(base) && options.length > 0 && options.every((option) => PICTURE_OPTION.test(option));
};

export const pictureNameParts =(text: string): { base: string; options: string[] } => {
  const [base = "", ...options] = text.split(":").map((part) => part.trim());
  return { base, options: options.filter(Boolean) };
};
