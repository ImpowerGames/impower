import { isStatementNodeName } from "@impower/sparkdown/src/compiler/lower";
import {
  isExplicitRuleName,
  nodeBefore,
  nodeNameSet,
  nodesBeside,
  reassignmentParts,
  topLevelNodes,
} from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { type SyntaxNode, Tree } from "@lezer/common";
import { WHITESPACE_NODES } from "./nodeReads";
import { parseFragment } from "./parseFragment";

export interface ListSource {
  text: string;
  lists: Map<number, number>;
  blocks: Map<string, IndentedReading>;
}

interface IndentedReading {
  tree: Tree;
  sourceStarts: number[];
  indentedStarts: number[];
  statements: Map<number, SyntaxNode>;
}

const CONTINUATION_OPERATOR_RULES = nodeNameSet([
  "LuauArithmeticOperator",
  "LuauCompareOperator",
  "LuauLogicalOperator",
  "LuauConcatOperator",
  "LuauTypeCastOperator",
  "LuauAccessorOperator",
]);
export function isContinuationLine(
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  lineStart: number,
  source: ListSource,
): boolean {
  for (const node of stack) {
    if (!node) continue;
    if (!CONTINUATION_OPERATOR_RULES.has(node.name)) continue;
    if (node.from >= lineStart) return true;
  }
  return isCommaContinuationLine(stack, source);
}

const COMMA_CONTINUED_CONTENT = new Set<string>([
  "LuauVariableDefinition_content",
  "LuauReassignment_content",
  "LuauReturnStatement_content",
]);

function isCommaContinuationLine(
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  source: ListSource,
): boolean {
  for (let i = 0; i < stack.length; i++) {
    const node = stack[i];
    if (!node) continue;
    if (isExplicitRuleName(node.name, "LuauCommaLineBreak")) return true;
    if (continuesReassignmentList(node, source)) return true;
    if (!COMMA_CONTINUED_CONTENT.has(stack[i + 1]?.name ?? "")) continue;
    for (let prev = node.prevSibling; prev; prev = prev.prevSibling) {
      if (isExplicitRuleName(prev.name, "LuauCommaLineBreak") && spansLineBreak(prev)) {
        return true;
      }
    }
    return false;
  }
  return false;
}

function beginsListEndingStatement(node: SyntaxNode): boolean {
  if (node.name === "LuauFunctionDefinition") return functionHeaderName(node) !== null;
  return node.name !== "LuauReassignment" && isStatementNodeName(node.name);
}

function functionHeaderName(node: SyntaxNode): SyntaxNode | null {
  const content = node.getChild("LuauFunctionDefinition_content");
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === "LuauFunctionParameters") return null;
    if (child.name === "LuauFunctionDeclarationName" || isExplicitRuleName(child.name, "LuauAccessPath")) return child;
  }
  return null;
}

function listEnd(reassignment: SyntaxNode, source: ListSource): number {
  const cached = source.lists.get(reassignment.from);
  if (cached !== undefined) return cached;
  const beside = nodesBeside(reassignment);
  const blockStart = beside[0]!.from;
  const blockEnd = beside.at(-1)!.to;
  const key = `${blockStart}:${blockEnd}`;
  let block = source.blocks.get(key);
  if (!block) {
    block = readIndented(source.text, blockStart, blockEnd);
    source.blocks.set(key, block);
  }
  let reading = block;
  let reassigned = sharedStatement(reassignment, source.text, block);
  if (!reassigned) {
    if (reassignment.from !== blockStart) reading = readIndented(source.text, reassignment.from, blockEnd);
    reassigned = firstNodeNamed(reading, reassignment.name);
  }
  let end = reassignment.to;
  if (reassigned) {
    const { sourceStarts, indentedStarts } = reading;
    let line = indentedStarts.length - 1;
    while (line > 0 && indentedStarts[line]! > reassigned.to) line -= 1;
    end = Math.max(end, sourceStarts[line]! + Math.max(0, reassigned.to - indentedStarts[line]!));
  }
  source.lists.set(reassignment.from, end);
  return end;
}

const LIST_PREFIX = "function __list()\n";

function readIndented(text: string, from: number, to: number): IndentedReading {
  const lines = text.slice(from, to).split("\n");
  const sourceStarts: number[] = [];
  const indentedStarts: number[] = [];
  const lineStarts = new Map<number, number>();
  let sourceAt = from;
  let indented = LIST_PREFIX;
  lines.forEach((line, i) => {
    sourceStarts.push(sourceAt);
    lineStarts.set(indented.length, i);
    const added = i === 0 ? (/^\s/.test(line) ? "" : " ") : line.trim() ? "  " : "";
    indentedStarts.push(indented.length + added.length);
    indented += added + line + "\n";
    sourceAt += line.length + 1;
  });
  indented += "end\n";
  const tree = parseFragment(indented);
  const statements = new Map<number, SyntaxNode>();
  const body = topLevelNodes(tree)
    .find(({ name }) => name === "LuauFunctionDefinition")
    ?.getChild("LuauFunctionDefinition_content")
    ?.getChild("LuauFunctionBody")
    ?.getChild("LuauFunctionBody_content");
  for (let child = body?.firstChild ?? null; child; child = child.nextSibling) {
    const line = lineStarts.get(child.from);
    if (line !== undefined) statements.set(line, child);
  }
  return { tree, sourceStarts, indentedStarts, statements };
}

function sharedStatement(reassignment: SyntaxNode, text: string, block: IndentedReading): SyntaxNode | null {
  const { sourceStarts } = block;
  let line = sourceStarts.length - 1;
  while (line > 0 && sourceStarts[line]! > reassignment.from) line -= 1;
  if (line === 0 && reassignment.from !== sourceStarts[0]) return null;
  if (text.slice(sourceStarts[line]!, reassignment.from).trim()) return null;
  const statement = block.statements.get(line);
  return statement?.name === reassignment.name ? statement : null;
}

function firstNodeNamed(reading: IndentedReading, name: string): SyntaxNode | null {
  let found: SyntaxNode | null = null;
  reading.tree.iterate({
    enter(node) {
      if (found) return false;
      if (node.name === name && node.from >= LIST_PREFIX.length) {
        found = node.node;
        return false;
      }
      return undefined;
    },
  });
  return found;
}

const LIST_STATEMENTS = new Set(["LuauReassignment", "LuauVariableDefinition"]);

function continuesReassignmentList(node: SyntaxNode, source: ListSource): boolean {
  if (beginsListEndingStatement(node)) return false;
  let prev = nodeBefore(node);
  while (prev && !LIST_STATEMENTS.has(prev.name)) {
    if (beginsListEndingStatement(prev)) return false;
    prev = nodeBefore(prev);
  }
  if (!prev) return false;
  const parts = reassignmentParts(prev).filter((part) => !WHITESPACE_NODES.has(part.name));
  const last = parts[parts.length - 1];
  if (!last || !isExplicitRuleName(last.name, "LuauCommaLineBreak") || !spansLineBreak(last)) return false;
  return node.from < listEnd(prev, source);
}

function spansLineBreak(lineBreak: SyntaxNode) {
  const gap = lineBreak
    .getChild("LuauCommaLineBreak_content")
    ?.getChild("LuauCommaLineBreakGap")
    ?.getChild("LuauCommaLineBreakGap_content");
  for (let child = gap?.firstChild; child; child = child.nextSibling) {
    if (child.name === "Newline") return true;
  }
  return false;
}
