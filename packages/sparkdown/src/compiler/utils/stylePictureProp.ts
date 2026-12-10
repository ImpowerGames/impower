import type { SyntaxNode } from "@lezer/common";
import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { getPictureName } from "../../../../sparkle-style-transformer/src/utils/transformers";
import { sparkleElementParts } from "../lower/utils/sparkleBlockEntries";
import { structBlockKeyNode } from "./braceBlocks";
import { readSelectorPath, subjectsAlong } from "./styleImageConditions";

export type StylePictureName = "image" | "background-image";

export interface StylePictureProp {
  property: StylePictureName;
  key: { from: number; to: number };
  value?: { text: string; from: number; to: number };
  bound?: { from: number; to: number };
  inline: boolean;
}

const PICTURE_PROPS = new Set<string>(["image", "background-image"]);

const BOUND_VALUES = new Set(["LuauSparklePropClosure", "LuauInterpolatedStringExpression", "LuauFunctionCallShorthand"]);

const ELEMENT_CONTENT = new Set([
  "LuauElementContentStringPlain",
  "LuauElementContentStringInterpolated",
  "LuauElementContentStringSingleQuoted",
]);

const STYLE_HOSTS = new Set(["LuauStyle"]);

const STOP_HOSTS = new Set(["LuauLayout", "LuauScreen", "LuauComponent", "LuauMorph", "LuauAnimation", "LuauTheme"]);

const insideStyle = (node: SyntaxNode): boolean => {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (STYLE_HOSTS.has(parent.name)) return true;
    if (STOP_HOSTS.has(parent.name)) return false;
  }
  return false;
};

const childNamed = (node: SyntaxNode, name: string): SyntaxNode | null => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === name) return child;
  }
  return null;
};

const firstDescendantIn = (node: SyntaxNode, names: ReadonlySet<string>): SyntaxNode | null => {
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

export const readStylePictureProp = (
  node: SyntaxNode,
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
  if (node.name === "LuauSparkleElement") {
    const { name, head } = sparkleElementParts(node);
    if (!name || !head || read(name.from, name.to).trim() !== "image") return undefined;
    const content = firstDescendantIn(head, ELEMENT_CONTENT);
    if (!content || content.name !== "LuauElementContentStringPlain") return undefined;
    return {
      property: "image",
      key: { from: name.from, to: name.to },
      value: pictureValue(read, content.from, content.to),
      inline: true,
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

export const stylePictureTargets = (node: SyntaxNode, read: (from: number, to: number) => string): string[] => {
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
