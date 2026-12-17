import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { type ConfigField } from "@impower/sparkdown/src/compiler/lower/lowerers/lowerConfigDefine";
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

const INTERPOLATION_NODES = new Set(["LuauStoryTextInterpolation", "LuauBacktickStringInterpolation"]);

const closedBefore = (node: SyntaxNode, offset: number) => {
  const end = node.lastChild;
  return end?.name === `${node.name}_end` && end.from < end.to && end.to <= offset;
};

const holdsCode = (node: SyntaxNode, offset: number) => INTERPOLATION_NODES.has(node.name) && !closedBefore(node, offset);

export const stringPartAt = (tree: Tree, offset: number): "text" | "code" | undefined => {
  const enclosing = getStack<SparkdownNodeName>(tree, offset, -1).find(
    (node) => STRING_NODES.has(node.name) || holdsCode(node, offset),
  );
  return enclosing && (holdsCode(enclosing, offset) ? "code" : "text");
};

export const insideString = (tree: Tree, offset: number) => stringPartAt(tree, offset) === "text";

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
