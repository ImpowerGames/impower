import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type ConfigField } from "@impower/sparkdown/src/compiler/lower";
import { type ConfigDefineValueAt } from "@impower/sparkdown/src/compiler/lower";
import { MORPH_LITERAL_KEYS, MORPH_LITERAL_LIST_KEYS } from "@impower/sparkdown/src/compiler/morph";
import { type AstExpr } from "@impower/sparkdown/src/compiler/typecheck";
import { ITEM } from "@impower/sparkdown/src/compiler/validators";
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

interface QuotedText {
  open: string;
  from: number;
  to: number;
}

const STRING_OPENER = /^(?:["'`]|\[=*\[)/;

export const quotedTextAt = (node: SyntaxNode, offset: number, read: Read): QuotedText | undefined => {
  const open = STRING_OPENER.exec(read(node.from, node.from + 256))?.[0];
  if (!open || offset < node.from + open.length) return undefined;
  const close = open.replaceAll("[", "]");
  const end = node.getChild(`${node.name}_end`);
  const closed = !!end && read(end.from, end.to).startsWith(close);
  const from = node.from + open.length;
  const to = closed ? end.from : offset + NAME_AFTER.exec(read(offset, offset + 256))![0].length;
  return /[\r\n]/.test(read(from, to)) ? undefined : { open, from, to };
};

export const stringPartAt = (tree: Tree, offset: number) => stringPartNodeAt(tree, offset)?.part;

export const insideString = (tree: Tree, offset: number) => stringPartAt(tree, offset) === "text";

export const holdsCode = (node: SyntaxNode): boolean => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (CODE_IN_STRING_NODES.has(child.name) || holdsCode(child)) return true;
  }
  return false;
};

const POSTFIX_AFTER = new Set([":", "[", "("]);

const nextNonSpaceAfter = (from: number, read: Read): string => {
  for (let at = from; ; at += 64) {
    const chunk = read(at, at + 64);
    if (!chunk) return "";
    const match = /[^ \t]/.exec(chunk);
    if (match) return match[0]!;
  }
};

export const inWholeQuotedText = (tree: Tree, offset: number, from: number, to: number, read: Read) => {
  const at = stringPartNodeAt(tree, offset);
  if (!at) return false;
  const end = Math.max(at.node.to, to);
  return (
    at.part === "text" &&
    QUOTED_STRING_NODES.has(at.node.name) &&
    at.node.from === from &&
    !holdsCode(at.node) &&
    /^[\s,;]*$/.test(read(at.node.to, end)) &&
    !POSTFIX_AFTER.has(nextNonSpaceAfter(end, read))
  );
};

export interface DefineValueReading {
  part: "text" | "code" | undefined;
  value: ConfigDefineValueAt;
}

export const readDefineValue = (tree: Tree, offset: number, value: ConfigDefineValueAt, read: Read): DefineValueReading => {
  if (value.quote && inWholeQuotedText(tree, offset, value.from, value.to, read)) {
    return { part: undefined, value };
  }
  const part = stringPartAt(tree, offset) ?? (value.compound ? "code" : undefined);
  return { part, value: value.quote ? { ...value, quote: null, closed: false, typedFrom: value.from } : value };
};

const readsLiteral = (kind: string, field: ConfigField, containerKey: string) =>
  kind === "morph" && (field.kind === "item" ? MORPH_LITERAL_LIST_KEYS.has(containerKey) : field.kind === "field" && MORPH_LITERAL_KEYS.has(field.key));

export const listEntryValue = ({ from, to }: { from: number; to: number }): ConfigDefineValueAt => ({
  key: ITEM,
  from,
  to,
  quote: null,
  closed: false,
  compound: false,
  typedFrom: from,
  restTo: to,
});

const SETS_KEY = /^[ \t]*=/;

export const listEntryAt = (offset: number, read: Read): ConfigDefineValueAt | null => {
  const from = offset - NAME_BEFORE.exec(read(Math.max(0, offset - 256), offset))![0].length;
  const to = offset + NAME_AFTER.exec(read(offset, offset + 256))![0].length;
  return SETS_KEY.test(read(to, to + 256)) ? null : listEntryValue({ from, to });
};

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
