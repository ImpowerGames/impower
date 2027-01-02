import type { SyntaxNode, Tree } from "@lezer/common";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { getPictureName } from "../../../../sparkle-style-transformer/src/utils/transformers";
import {
  parseImageSliceValue,
  parseImageSliceWithVars,
  type ImageSliceWithVarsResult,
} from "../../../../sparkle-style-transformer/src/utils/imageSlice";
import { joinSparkleContinuations } from "../lower/sparkle/sparkleContinuations";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { sparkleAttributeName, sparkleElementKeyParts } from "../syntax/braceBlocks";
import { appliedConfigKind } from "../syntax/amendHeaders";
import type { TreeAndText } from "../syntax/definitionHeaders";
import { defineHeader, defineWrittenKindNode } from "../syntax/defineSyntax";
import { configDefineFields, readConfigDefine } from "../lower/define/configDefineReading";
import { hashText } from "../../morph/hash";
import {
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGlobal,
  AstExprIndexName,
  AstExprSparkdownPicture,
  AstExprUnary,
  UnaryOp,
  type AstExpr,
} from "../typecheck/luau/Ast";
import { PICTURE_KIND, pictureReferenceParts } from "../syntax/luauTreeHelpers";
import { drawsSource, IMAGE_SOURCE_PROP, stylePictureName, type StylePictureName } from "../syntax/pictureReference";
import { readSelectorPath, subjectsAlong } from "../syntax/styleSyntax";

export const STYLE_PICTURE_HOSTS: ReadonlySet<string> = new Set([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauDefine",
]);

export const STYLE_IMAGE_SLICE_HOSTS: ReadonlySet<string> = new Set([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
  "LuauDefine",
]);

export interface StylePictureProp {
  property: StylePictureName;
  key: { from: number; to: number };
  value?: { text: string; from: number; to: number; reference?: true };
  bound?: { from: number; to: number };
  inline: boolean;
  targets?: string[];
}

const PICTURE_WORD = /image|\\/i;

const BOUND_VALUES = new Set(["LuauSparklePropClosure", "LuauInterpolatedStringExpression", "LuauFunctionCallShorthand"]);

const childNamed = <N extends SyntaxNodeLike>(node: N, name: string): NodeOf<N> | null => {
  for (let child = (node as unknown as LinkedNode).firstChild; child; child = child.nextSibling) {
    if (child.name === name) return child as NodeOf<N>;
  }
  return null;
};

const INLINE_REFERENCE = new Set(["LuauSparklePictureReference"]);

const INLINE_LITERAL = new Set(["InlinePropLiteralValue"]);

const INLINE_WORD = new Set(["InlinePropWordValue"]);

const firstDescendantIn = (node: SyntaxNodeLike, names: ReadonlySet<string>): SyntaxNodeLike | null => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (names.has(child.name)) return child;
    const inner = firstDescendantIn(child, names);
    if (inner) return inner;
  }
  return null;
};

const quotedPicture = (read: (from: number, to: number) => string, from: number, to: number) => {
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

const referenceTo = (look: string, from: number): StylePictureProp["value"] => ({
  text: look,
  from,
  to: from + look.length,
  reference: true,
});

const inlinePicture = (read: (from: number, to: number) => string, attribute: SyntaxNodeLike): StylePictureProp["value"] => {
  const picture = pictureReferenceParts(firstDescendantIn(attribute, INLINE_REFERENCE));
  if (picture) return referenceTo(read(picture.name.from, picture.optionsEnd), picture.name.from);
  const literal = firstDescendantIn(attribute, INLINE_LITERAL);
  return literal ? quotedPicture(read, literal.from, literal.to) : undefined;
};

const referencedLook = (expr: AstExpr): string | undefined => {
  if (expr instanceof AstExprSparkdownPicture) return expr.look;
  return expr instanceof AstExprIndexName && expr.expr instanceof AstExprGlobal && expr.expr.name === PICTURE_KIND
    ? expr.index
    : undefined;
};

const definedPicture = (
  read: (from: number, to: number) => string,
  expr: AstExpr,
  { from, to }: { from: number; to: number },
): StylePictureProp["value"] => {
  if (expr instanceof AstExprConstantString) return quotedPicture(read, from, to);
  const look = referencedLook(expr);
  return look === undefined ? undefined : referenceTo(look, from + read(from, to).lastIndexOf(look));
};

export const readStylePictureProps = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): StylePictureProp[] => {
  if (node.name !== "LuauDefine") {
    const prop = readStylePictureProp(node, read);
    return prop ? [prop] : [];
  }
  if (appliedConfigKind(node, read) !== "style") return [];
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
  const nameNode = header && defineWrittenKindNode(node) ? getDescendent("LuauDefineName", header) : null;
  const styleName = nameNode ? read(nameNode.from, nameNode.to).trim() : "";
  return configDefineFields(reading.fields, (key) => stylePictureName(key) !== undefined).map(({ path, field }) => {
    const value = field.value.kind === "scalar" ? definedPicture(read, field.value.expr, field.value.span) : undefined;
    const readings = readSelectorPath(path);
    return {
      property: stylePictureName(field.key)!,
      key: field.keySpan,
      ...(value ? { value } : {}),
      inline: false,
      targets: readings && styleName ? subjectsAlong(readings, styleName) : [],
    };
  });
};

export const readStylePictureProp = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): StylePictureProp | undefined => {
  if (node.name === "LuauSparklePropAttribute" || node.name === "LuauSparklePropClosureAttribute") {
    const keyNode = sparkleAttributeName(node);
    if (!keyNode) return undefined;
    const property = stylePictureName(read(keyNode.from, keyNode.to).trim().replace(/^#/, ""));
    if (!property) return undefined;
    const bound = firstDescendantIn(node, BOUND_VALUES);
    if (bound && read(bound.from, bound.to).includes("\n")) return undefined;
    const value = bound ? undefined : inlinePicture(read, node);
    return {
      property,
      key: { from: keyNode.from, to: keyNode.to },
      ...(bound ? { bound: { from: bound.from, to: bound.to } } : {}),
      ...(value ? { value } : {}),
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
  if (!ELEMENT_CONTENT.has(node.name) || owningElementName(node, read, owners) !== "image") return undefined;
  return quotedPicture(read, node.from, node.to);
};

const owningElementName = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  owners?: ContinuationOwners,
): string | undefined => {
  let owner = node.parent;
  while (owner && owner.name !== "LuauSparkleElement" && owner.name !== "LuauSparkleElementContinuation") {
    owner = owner.parent;
  }
  const element = owner?.name === "LuauSparkleElementContinuation" ? continuedElement(owner, owners) : owner;
  const name = element && sparkleElementKeyParts(element).name;
  return name ? read(name.from, name.to).trim() : undefined;
};

const DOTTED_PICTURE = /^image\.[A-Za-z_][\w@]*(?=\.)/;

export interface ImageSourceMistake {
  kind: "options" | "dot";
  from: number;
  to: number;
}

export const readImageSourceMistake = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): ImageSourceMistake | undefined => {
  const key = node.name === "LuauSparklePropAttribute" ? sparkleAttributeName(node) : null;
  if (!key || read(key.from, key.to).trim() !== IMAGE_SOURCE_PROP) return undefined;
  const picture = pictureReferenceParts(firstDescendantIn(node, INLINE_REFERENCE));
  const word = picture ? null : firstDescendantIn(node, INLINE_WORD);
  const dotted = word && DOTTED_PICTURE.exec(read(word.from, word.to));
  const mistake: ImageSourceMistake | undefined = picture?.options.length
    ? { kind: "options", from: picture.name.from, to: picture.optionsEnd }
    : word && dotted
      ? { kind: "dot", from: word.from + dotted[0].length, to: word.to }
      : undefined;
  return mistake && drawsSource(owningElementName(node, read) ?? "", IMAGE_SOURCE_PROP) ? mistake : undefined;
};

const SPARKLE_HOSTS = new Set(["LuauLayout", "LuauComponent"]);

const sparkleHostBody = (node: SyntaxNode): SyntaxNode | null => {
  let host = node.parent;
  while (host && !SPARKLE_HOSTS.has(host.name)) host = host.parent;
  return host ? childNamed(host, `${host.name}_content`) : null;
};

export const elementLines = (element: SyntaxNode): SyntaxNode[] => {
  const body = sparkleHostBody(element);
  const continuations = body ? joinSparkleContinuations(body).continuations.get(element.from) : undefined;
  return [element, ...(continuations ?? [])];
};

export const continuedElement = (
  continuation: SyntaxNode,
  owners: ContinuationOwners = new Map(),
): SyntaxNode | null => {
  const body = sparkleHostBody(continuation);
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

interface ContinuedRun {
  readonly name: string | null;
  readonly to: number;
}

const SPARKLE_LINES = new Set(["LuauSparkleElement", "LuauSparkleElementContinuation"]);

const sparkleLineAt = (tree: Tree, pos: number): SyntaxNode | null => {
  let node: SyntaxNode | null = tree.resolveInner(pos, 1);
  while (node && !SPARKLE_LINES.has(node.name)) node = node.parent;
  return node;
};

const continuationAfter = (tree: Tree, body: SyntaxNode, pos: number): SyntaxNode | null => {
  const holder = sparkleLineAt(tree, pos);
  if (holder?.name === "LuauSparkleElementContinuation") return holder;
  if (holder?.from === pos) return null;
  const cursor = tree.cursorAt(pos, 1);
  do {
    if (cursor.from >= pos && SPARKLE_LINES.has(cursor.name)) {
      return cursor.name === "LuauSparkleElementContinuation" ? cursor.node : null;
    }
  } while (cursor.next() && cursor.from < body.to);
  return null;
};

const continuedRunAt = ({ tree, text }: TreeAndText, pos: number): ContinuedRun | null => {
  const body = sparkleHostBody(tree.resolveInner(pos, 1));
  const first = body && continuationAfter(tree, body, pos);
  if (!first) return null;
  for (const [from, lines] of joinSparkleContinuations(body).continuations) {
    if (!lines.some((line) => line.from === first.from)) continue;
    const element = sparkleLineAt(tree, from);
    const name = element && sparkleElementKeyParts(element).name;
    return { name: name ? text.sliceString(name.from, name.to).trim() : null, to: lines.at(-1)!.to };
  }
  return null;
};

export const changedContinuationsEnd = (before: TreeAndText, after: TreeAndText, to: number): number => {
  const shift = after.text.length - before.text.length;
  const now = continuedRunAt(after, to);
  const was = continuedRunAt(before, to - shift);
  if (now?.name === was?.name) return to;
  return Math.min(Math.max(now?.to ?? to, was ? was.to + shift : to), after.text.length);
};

const PICTURE_BASE = /^[\p{L}_][\p{L}\p{N}_~@-]*$/u;

const PICTURE_OPTION = /^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)?$/u;

export const isPictureWithOptions = ({ text, reference }: NonNullable<StylePictureProp["value"]>): boolean => {
  if (reference) return text.includes(":");
  const { base, options } = pictureNameParts(text);
  return text.includes(":") && PICTURE_BASE.test(base) && options.length > 0 && options.every((option) => PICTURE_OPTION.test(option));
};

export const pictureNameParts =(text: string): { base: string; options: string[] } => {
  const [base = "", ...options] = text.split(":").map((part) => part.trim());
  return { base, options: options.filter(Boolean) };
};

export interface StyleImageSliceProp {
  key: { from: number; to: number };
  value: { from: number; to: number };
  result: ImageSliceWithVarsResult;
  inline: boolean;
}

const SLICE_WORD = /image[_-]slice|\\/i;

const INLINE_SLICE_QUOTED = new Set(["InlinePropQuotedValue"]);
const INLINE_SLICE_LITERAL = new Set([
  "InlinePropLiteralValue",
  "InlinePropNumericValue",
  "InlinePropBooleanValue",
  "InlinePropWordValue",
  "LuauSparklePropWord",
]);
const TRAILING_INLINE_SLICE_TOKENS =
  /^[ \t]+(?:[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:%|[a-z]+)?(?:[ \t]+[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:%|[a-z]+)?)*)(?=$|[ \t{}(#),;])/i;

const readDefineImageSliceProps = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): StyleImageSliceProp[] => {
  if (appliedConfigKind(node, read) !== "style") return [];
  if (!SLICE_WORD.test(read(node.from, node.to))) return [];
  const reading = readConfigDefine(node, read);
  if (!reading) return [];
  const out: StyleImageSliceProp[] = [];
  for (const { field } of configDefineFields(
    reading.fields,
    (key) => getSparklePropertyName(key) === "image-slice",
  )) {
    if (field.value.kind !== "scalar") {
      out.push({ key: field.keySpan, value: field.value.span, result: { kind: "invalid", reason: "token" }, inline: false });
      continue;
    }
    const expr = field.value.expr;
    if (expr instanceof AstExprConstantString) {
      out.push({ key: field.keySpan, value: field.value.span, result: parseImageSliceWithVars(expr.value), inline: false });
    } else if (expr instanceof AstExprConstantNumber) {
      out.push({ key: field.keySpan, value: field.value.span, result: parseImageSliceValue(expr.value), inline: false });
    } else if (expr instanceof AstExprUnary && expr.op === UnaryOp.Minus) {
      const raw = read(field.value.span.from, field.value.span.to).trim();
      out.push({ key: field.keySpan, value: field.value.span, result: { kind: "invalid", reason: "negative", token: raw }, inline: false });
    } else if (expr instanceof AstExprConstantBool || expr instanceof AstExprConstantNil) {
      const raw = read(field.value.span.from, field.value.span.to).trim();
      out.push({ key: field.keySpan, value: field.value.span, result: { kind: "invalid", reason: "token", token: raw }, inline: false });
    }
  }
  return out;
};

const readInlineImageSliceProps = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): StyleImageSliceProp[] => {
  const keyNode = sparkleAttributeName(node);
  if (!keyNode) return [];
  const name = getSparklePropertyName(read(keyNode.from, keyNode.to).trim().replace(/^#/, ""));
  if (name !== "image-slice" || firstDescendantIn(node, BOUND_VALUES)) return [];
  const quoted = firstDescendantIn(node, INLINE_SLICE_QUOTED);
  const literal = quoted ?? firstDescendantIn(node, INLINE_SLICE_LITERAL);
  if (!literal) {
    return [{ key: { from: keyNode.from, to: keyNode.to }, value: { from: keyNode.from, to: keyNode.to }, result: { kind: "invalid", reason: "empty" }, inline: true }];
  }
  const raw = read(literal.from, literal.to);
  if (!quoted) {
    let root: SyntaxNodeLike = node;
    while (root.parent) root = root.parent;
    const sameLine = read(literal.to, Math.min(root.to, literal.to + 200)).split(/\r?\n/, 1)[0] ?? "";
    const trailing = TRAILING_INLINE_SLICE_TOKENS.exec(sameLine);
    if (trailing) {
      return [
        {
          key: { from: keyNode.from, to: keyNode.to },
          value: { from: literal.from, to: literal.to + trailing[0].length },
          result: { kind: "invalid", reason: "unquoted", token: `${raw}${trailing[0]}`.trim() },
          inline: true,
        },
      ];
    }
  }
  return [{ key: { from: keyNode.from, to: keyNode.to }, value: { from: literal.from, to: literal.to }, result: parseImageSliceWithVars(raw), inline: true }];
};

export const readStyleImageSliceProps = (
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): StyleImageSliceProp[] => {
  if (node.name === "LuauDefine") return readDefineImageSliceProps(node, read);
  if (
    node.name === "LuauSparklePropAttribute" ||
    node.name === "LuauSparklePropClosureAttribute" ||
    node.name === "LuauSparklePropParenAttribute"
  ) {
    return readInlineImageSliceProps(node, read);
  }
  return [];
};
