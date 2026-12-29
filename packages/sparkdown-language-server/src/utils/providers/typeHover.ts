import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { ERROR_TYPE } from "@impower/sparkdown/src/compiler/typecheck";
import type { TypeAtResult } from "@impower/sparkdown/src/typecheck/typeQueries";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { MarkupContent, MarkupKind, type Hover, type Position } from "vscode-languageserver";
import { isKindAfterNew } from "./newDefinitions";
import { readableType } from "./typeText";

interface Hovered {
  as: "name" | "kind" | "operator";
  made?: SyntaxNode;
}

const HOVER_TYPE_LENGTH = 600;
const NODE_PART = /(?:_(?:begin|content|end|c\d+))+$/;
const NAME_NODE = /^Luau(?:VariableName|PropertyName|FunctionName|KeywordMethodName|FunctionParameter|SelfKeyword|TypeName|StdLib\w+)$/;
const NEW_NAME_NODE = /^LuauNew(?:Kind|Class)Name$/;
const OPERATOR_NODE = /^Luau(?:(?:SparkdownExplicit)?(?:Arithmetic|Compare|Concat|Length|Logical|TypeCast)Operator|TypeCastMark)$/;
const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;

const hoveredAt = (document: SparkdownDocument, tree: Tree, offset: number): Hovered | undefined => {
  if (!/\S/.test(document.read(offset, offset + 1))) return undefined;
  for (let node: SyntaxNode | null = tree.resolveInner(offset, 1); node; node = node.parent) {
    const name = node.name.replace(NODE_PART, "");
    if (NEW_NAME_NODE.test(name)) return { as: isKindAfterNew(node) ? "kind" : "name", made: node };
    if (NAME_NODE.test(name)) return { as: "name" };
    if (OPERATOR_NODE.test(name)) return { as: "operator" };
    if (name === node.name) return undefined;
  }
  return undefined;
};

const codeBlock = (code: string, language: "sparkdown" | "text"): string => {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map(({ length }) => length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${code}\n${fence}`;
};

const withType = (hover: Hover | null, type: Hover): Hover => {
  if (!hover) return type;
  if (!MarkupContent.is(hover.contents) || !MarkupContent.is(type.contents)) return hover;
  return { ...hover, contents: { kind: MarkupKind.Markdown, value: `${type.contents.value}\n\n---\n\n${hover.contents.value}` } };
};

export const hoverWithType = async (
  others: Promise<Hover | null>,
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  position: Position,
  ask: (maxLength: number) => Promise<TypeAtResult>,
): Promise<Hover | null> => {
  const hovered = document && tree && hoveredAt(document, tree, document.offsetAt(position));
  if (!hovered) return others;
  const [hover, answer] = await Promise.all([others, ask(HOVER_TYPE_LENGTH)]);
  if (answer.status !== "ok" || answer.type === ERROR_TYPE) return hover;
  const { as, made } = hovered;
  const range = made ? { start: document.positionAt(made.from), end: document.positionAt(made.to) } : answer.range;
  const type = readableType(answer.type, answer.truncated);
  const name = document.getText(range);
  const isNamed = as !== "operator" && NAME.test(name);
  const value =
    isNamed && (answer.written || (as === "kind" && type === name))
      ? codeBlock(type === name ? `type ${name}` : `type ${name} = ${type}`, "sparkdown")
      : codeBlock(isNamed ? `${name}: ${type}` : type, "text");
  return withType(hover, { contents: { kind: MarkupKind.Markdown, value }, range });
};
