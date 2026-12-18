import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { type ConfigField } from "@impower/sparkdown/src/compiler/lower/lowerers/lowerConfigDefine";
import { type ConfigDefineValueAt } from "@impower/sparkdown/src/compiler/lower/lowerers/configDefineReading";
import { MORPH_LITERAL_KEYS, MORPH_LITERAL_LIST_KEYS } from "@impower/sparkdown/src/compiler/morph/morphSchema";
import { type AstExpr } from "@impower/sparkdown/src/compiler/typecheck/Ast";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";

const STRING_NODES = new Set([
  "LuauString",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauInterpolatedString",
  "LuauMultilineString",
  "LuauStoryTextLiteral",
]);

export const NAME_BEFORE = /[\p{L}\p{N}_]*$/u;

export const NAME_AFTER = /^[\p{L}\p{N}_]*/u;

const CODE_IN_STRING_NODES = new Set([
  "LuauDoubleQuotedStringInterpolation",
  "LuauDoubleQuotedFunctionCallShorthand",
  "LuauBacktickStringInterpolation",
  "LuauBacktickFunctionCallShorthand",
  "LuauStoryTextInterpolation",
]);

type Read = (from: number, to: number) => string;

const QUOTED_STRING_NODES = new Set(["LuauDoubleQuotedString", "LuauSingleQuotedString"]);

const closedBefore = (node: SyntaxNode, offset: number) => {
  const end = node.lastChild;
  if (end?.name !== `${node.name}_end` || end.from === end.to) return false;
  return CODE_IN_STRING_NODES.has(node.name) ? end.to <= offset : end.from < offset;
};

const openAt = (node: SyntaxNode, offset: number) =>
  (STRING_NODES.has(node.name) || CODE_IN_STRING_NODES.has(node.name)) && !closedBefore(node, offset);

export interface StringPartAt {
  part: "text" | "code";
  node: SyntaxNode;
}

export const stringPartNodeAt = (tree: Tree, offset: number): StringPartAt | undefined => {
  const enclosing = getStack<SparkdownNodeName>(tree, offset, -1).find((node) => openAt(node, offset));
  return enclosing && { part: CODE_IN_STRING_NODES.has(enclosing.name) ? "code" : "text", node: enclosing };
};

export const stringPartAt = (tree: Tree, offset: number) => stringPartNodeAt(tree, offset)?.part;

export const insideString = (tree: Tree, offset: number) => stringPartAt(tree, offset) === "text";

const holdsCode = (node: SyntaxNode): boolean => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (CODE_IN_STRING_NODES.has(child.name) || holdsCode(child)) return true;
  }
  return false;
};

export const inWholeQuotedText = (tree: Tree, offset: number, from: number, rest: (to: number) => string) => {
  const at = stringPartNodeAt(tree, offset);
  return (
    at?.part === "text" &&
    QUOTED_STRING_NODES.has(at.node.name) &&
    at.node.from === from &&
    !holdsCode(at.node) &&
    /^[\s,;]*$/.test(rest(at.node.to))
  );
};

export interface DefineValueReading {
  part: "text" | "code" | undefined;
  value: ConfigDefineValueAt;
}

const POSTFIX_AFTER = /^[ \t]*[:\[(]/;

export const readDefineValue = (tree: Tree, offset: number, value: ConfigDefineValueAt, read: Read): DefineValueReading => {
  if (
    value.quote &&
    inWholeQuotedText(tree, offset, value.from, (to) => read(to, Math.max(to, value.to))) &&
    !POSTFIX_AFTER.test(read(value.to, value.to + 64))
  ) {
    return { part: undefined, value };
  }
  const part = stringPartAt(tree, offset) ?? (value.compound ? "code" : undefined);
  return { part, value: value.quote ? { ...value, quote: null, closed: false, typedFrom: value.from } : value };
};

const readsLiteral = (kind: string, field: ConfigField, containerKey: string) =>
  kind === "morph" && (field.kind === "item" ? MORPH_LITERAL_LIST_KEYS.has(containerKey) : field.kind === "field" && MORPH_LITERAL_KEYS.has(field.key));

export interface DefineScalarAt {
  expr: AstExpr;
  from: number;
  to: number;
  literal: boolean;
}

export const scalarAt = (kind: string, fields: ConfigField[], offset: number, containerKey = ""): DefineScalarAt | null => {
  for (const field of fields) {
    if (field.kind === "pending") continue;
    const value = field.value;
    if (value.kind === "table") {
      const inner = scalarAt(kind, value.fields, offset, field.kind === "field" ? field.key : "");
      if (inner) return inner;
    } else if (value.span.from <= offset && offset <= value.span.to) {
      return { expr: value.expr, from: value.span.from, to: value.span.to, literal: readsLiteral(kind, field, containerKey) };
    }
  }
  return null;
};
