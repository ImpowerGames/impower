import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import {
  ALTERNATOR_CANDIDATES,
  armLevelsUnder,
  flowBlockHolding,
  flowBlocksAround,
  isExplicitRuleName,
  isStatement,
  nodeAfter,
  nodeBefore,
  nodeNameSet,
  opensAlternator,
  optionBodyEnd,
  optionLabelLine,
} from "@impower/sparkdown/src/compiler/syntax";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { type SyntaxNode } from "@lezer/common";
import { isContinuationLine, type ListSource } from "./continuedLists";
import { elseIfInside } from "./elseIfInside";
import { DISPLAY_BLOCKS, PLAYED_BLANK_REGEX } from "./playedText";

export const INDENT_REGEX: RegExp = /^[ \t]*/;

const INDENTING_BLOCKS = nodeNameSet([
  "BlockTitle",
  "BlockHeading",
  "BlockTransitional",
  "BlockWrite",
  "BlockDialogue",
  "BlockAction",
  "LuauFunctionDefinition",
  "LuauFunctionTypeDeclaration",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownDoBlock",
  "LuauSparkdownIfBlock",
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauRepeatLoop",
  "LuauDoBlock",
  "LuauIfBlock",
  "LuauElseifBlock",
  "LuauElseBlock",
  "LuauSparkdownChooseBlock",
  "LuauSparkdownChooseThenClause",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSequentialAlternatorBlock",
  "LuauConditionalAlternatorBlock",
  "LuauSequentialAlternatorLineStart",
  "LuauConditionalAlternatorLineStart",
  "LuauSparkleBlockIf",
  "LuauSparkleBlockElseif",
  "LuauSparkleBlockElse",
  "LuauSparkleBlockFor",
  "LuauSparkleBlockMatch",
  "LuauSparkleBlockCase",
  "LuauDefine",
  "LuauDefineBody",
  "LuauDefineBlock",
  "LuauMethodDefinition",
  "LuauTable",
  "LuauParenthetical",
  "LuauFunctionCallParameters",
  "LuauFunctionParameters",
] as SparkdownNodeName[]);

const SIBLING_CLAUSES: Partial<Record<SparkdownNodeName, SparkdownNodeName[]>> = {
  LuauSparkdownIfBlock: [
    "LuauSparkdownElseifBlock",
    "LuauSparkdownElseBlock",
  ],
  LuauIfBlock: ["LuauElseifBlock", "LuauElseBlock"],
  LuauSparkleBlockIf: ["LuauSparkleBlockElseif", "LuauSparkleBlockElse"],
  LuauSparkleBlockFor: ["LuauSparkleBlockElse"],
  LuauSparkdownChooseBlock: ["LuauSparkdownChooseThenClause"],
};

const FLOW_BLOCKS = nodeNameSet(["Scene", "Branch"]);

const DECLARATIONS = nodeNameSet([
  "LuauFunctionDefinition",
  "LuauFunctionTypeDeclaration",
  "LuauDefine",
  "FrontMatter",
]);

const endsChoiceScope = (node: SyntaxNode): boolean =>
  FLOW_BLOCKS.has(node.name) || (DECLARATIONS.has(node.name) && isStatement(node) && flowBlockHolding(node) === null);

function isUnderLabel(choice: SyntaxNode, lineStart: number): boolean {
  const label = optionLabelLine(choice);
  return label !== null && label.from < lineStart;
}

export function countChoiceBodies(
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  bodyEnds: Map<number, number>,
  lineStart: number,
): number {
  const bodyEndOf = (choice: SyntaxNode): number => {
    const end = bodyEnds.get(choice.from) ?? optionBodyEnd(choice);
    bodyEnds.set(choice.from, end);
    return end;
  };
  let count = 0;
  for (const node of stack) {
    if (!node || !node.node) continue;
    if (endsChoiceScope(node.node)) break;
    if (node.name === "Choice" && isUnderLabel(node.node, lineStart)) count += 1;

    let sibling = nodeBefore(node.node);
    while (sibling) {
      if (endsChoiceScope(sibling)) break;
      if (sibling.name === "Choice") {
        if (node.from < bodyEndOf(sibling)) count += 1;
        break;
      }
      sibling = nodeBefore(sibling);
    }
  }
  return count;
}

function isHeaderOpenerLine(
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  block: GrammarSyntaxNode<SparkdownNodeName>,
): boolean {
  const leaf = stack[0];
  if (!leaf) return false;
  if (
    leaf.name === "LuauThenKeyword" &&
    (block.name === "LuauSparkdownIfBlock" ||
      block.name === "LuauIfBlock" ||
      block.name === "LuauSparkdownElseifBlock" ||
      block.name === "LuauElseifBlock")
  ) {
    return true;
  }
  return false;
}

const ALTERNATORS = nodeNameSet([
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSequentialAlternatorBlock",
  "LuauConditionalAlternatorBlock",
  "LuauSequentialAlternatorLineStart",
  "LuauConditionalAlternatorLineStart",
] as SparkdownNodeName[]);

const ALTERNATOR_ARMS = nodeNameSet([
  "LuauAlternatorArms",
  "LuauAlternatorArms_content",
  "LuauSparkdownAlternatorArmLines",
  "LuauSparkdownAlternatorArmLines_content",
] as SparkdownNodeName[]);

interface ArmLine {
  separator: SyntaxNode;
  line: SyntaxNode;
}

function armLineOf(
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  contentIndex: number,
): ArmLine | undefined {
  let i = contentIndex - 1;
  while (i >= 0 && ALTERNATOR_ARMS.has(stack[i]!.name)) i -= 1;
  const line = stack[i];
  if (!line || line.name === "LuauAlternatorSeparator") return undefined;
  for (let before = nodeBefore(line.node); before; before = nodeBefore(before)) {
    if (before.name === "LuauAlternatorSeparator") return { separator: before, line: line.node };
  }
  return undefined;
}

const MID_LINE_BLOCK_COMMENTS = nodeNameSet([
  "MidLineBlockCommentLines",
  "MidLineBlockCommentText",
] as SparkdownNodeName[]);

function onlyCommentsFrom(document: SparkdownDocument, first: SyntaxNode | null | undefined): boolean {
  for (let node = first; node; node = nodeAfter(node)) {
    if (node.name === "BlockLineBlank" && PLAYED_BLANK_REGEX.test(document.read(node.from, node.to))) return false;
    if (COMMENTS_AND_BLANKS.has(node.name)) continue;
    if (!MID_LINE_BLOCK_COMMENTS.has(node.name)) return false;
    if (!onlyCommentsFrom(document, node.getChild(`${node.name}_content`)?.firstChild)) return false;
  }
  return true;
}

function hasNoLines(document: SparkdownDocument, block: SyntaxNode): boolean {
  const body = block.getChild(`${block.name}_content`)?.getChild("MidLineBlockBody");
  return !!body && onlyCommentsFrom(document, body.getChild("MidLineBlockBody_content")?.firstChild);
}

function emptyBlockAbove(
  document: SparkdownDocument,
  line: SyntaxNode,
  opened: SyntaxNode | null,
): SyntaxNode | undefined {
  for (let child = opened; child && child.from < line.from; child = nodeAfter(child)) {
    if (child.name === "Newline") return undefined;
    if (DISPLAY_BLOCKS.has(child.name)) return hasNoLines(document, child) ? child : undefined;
  }
  return undefined;
}

const COMMENTS_AND_BLANKS = nodeNameSet([
  "SparkdownBlockComment",
  "SparkdownLineComment",
  "SparkdownInlineComment",
  "TrailingWhitespace",
  "Newline",
  "BlockLineBlank",
] as SparkdownNodeName[]);

const MID_LINE_BLOCK_LINES = nodeNameSet(["MidLineBlockLines", "MidLineBlockCommentLines"] as SparkdownNodeName[]);

export function outsideEndedBlock(
  document: SparkdownDocument,
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  indentation: string,
): GrammarSyntaxNode<SparkdownNodeName>[] {
  const lines = stack.findIndex((node) => MID_LINE_BLOCK_LINES.has(node?.name));
  if (lines < 2) return stack;
  const firstLine = document.getLineText(document.positionAt(stack[lines]!.from).line);
  if (indentation.startsWith(INDENT_REGEX.exec(firstLine)![0])) return stack;
  const text = stack[lines - 2]!;
  if (text.name === "MidLineBlockCommentText") {
    if (lines < 4 || !onlyCommentsFrom(document, stack[lines - 4]!.node) || !onlyCommentsFrom(document, nodeAfter(text.node))) return stack;
  } else if (!onlyCommentsFrom(document, text.node)) {
    return stack;
  }
  return stack.slice(stack.findIndex((node, i) => i > lines && INDENTING_BLOCKS.has(node.name)));
}

export function computeBlockIndent(
  document: SparkdownDocument,
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
): number {
  let level = 0;
  let emptyBlockLine = Infinity;
  for (let i = 0; i < stack.length; i++) {
    const node = stack[i];
    if (!node) continue;
    if (!INDENTING_BLOCKS.has(node.name)) continue;

    const innerChild = stack[i - 1];
    if (!innerChild) continue;
    if (innerChild.name !== `${node.name}_content`) continue;

    const siblings = SIBLING_CLAUSES[node.name];
    if (siblings) {
      const directChild = stack[i - 2];
      if (directChild && siblings.includes(directChild.name)) continue;
    }

    if (elseIfInside(node.name, innerChild.node)) continue;

    if (ALTERNATOR_CANDIDATES.has(node.name) && !opensAlternator(node)) continue;

    const arms = stack[i - 2];
    if (arms && isExplicitRuleName(arms.name, "LuauAlternatorArms") && stack[i - 3]?.name === `${arms.name}_end`) continue;

    if (isHeaderOpenerLine(stack, node)) continue;

    if (node.name === "LuauDefine" && stack[i - 2]?.name === "LuauDefineBody") continue;

    const arm = ALTERNATORS.has(node.name) ? armLineOf(stack, i - 1) : undefined;
    const line = arm ? arm.line : stack[i - 2]?.node;
    const emptyBlock = line && emptyBlockAbove(document, line, arm ? nodeAfter(arm.separator) : innerChild.node.firstChild);
    if (emptyBlock) {
      emptyBlockLine = document.offsetAt({ line: document.positionAt(emptyBlock.from).line, character: 0 });
    }

    if (innerChild.from < emptyBlockLine) level += 1;
    if (arm && arm.separator.from < emptyBlockLine) level += armLevelsUnder(arm.separator);
  }
  return level;
}

const BRACE_INDENTERS = nodeNameSet([
  "LuauSparkleElementBlock",
  "LuauSparkleSlotList",
  "LuauSparkleBraceBody",
  "LuauSparkleHandlerClosure",
  "LuauSparklePropClosure",
  "LuauSparkleElementContinuation",
]);

export function braceDepth(
  document: SparkdownDocument,
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  braceLineIndex: number,
  lineStart: number,
  source: ListSource,
): number {
  const inner = stack.slice(0, braceLineIndex);
  let depth = 0;
  for (let i = 1; i < inner.length; i++) {
    const node = inner[i];
    if (!node || !BRACE_INDENTERS.has(node.name)) continue;
    if (inner[i - 1]?.name !== `${node.name}_content`) continue;
    depth += 1;
  }
  depth += computeBlockIndent(document, inner);
  if (isContinuationLine(inner, lineStart, source)) depth += 1;
  return depth;
}

export const flowDepth = (leaf: SyntaxNode | undefined, lineStart: number, bodyEndedAt: number): number => {
  if (!leaf) return 0;
  const closed = leaf.name === "LuauEndKeyword" && isStatement(leaf) ? flowBlockHolding(leaf) : null;
  return flowBlocksAround(leaf).filter(
    ({ from }) => from < lineStart && from >= bodyEndedAt && from !== closed?.from,
  ).length;
};
