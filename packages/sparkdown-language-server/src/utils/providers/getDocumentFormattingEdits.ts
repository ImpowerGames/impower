import { optionBodyEnd, optionLabelLine } from "@impower/sparkdown/src/compiler/syntax";
import { isExplicitRuleName } from "@impower/sparkdown/src/compiler/syntax";
import { ALTERNATOR_CANDIDATES, armLevelsUnder, opensAlternator, STORY_ALTERNATORS } from "@impower/sparkdown/src/compiler/syntax";
import { KEYWORD_BRACE_BODY_NAMES } from "@impower/sparkdown/src/compiler/syntax";
import { CALL_LIKE_OPENERS } from "@impower/sparkdown/src/compiler/syntax";
import { endKeywordOf, flowBlockHolding, flowBlocksAround } from "@impower/sparkdown/src/compiler/syntax";
import { isDefineMethodCall } from "@impower/sparkdown/src/compiler/syntax";
import { isNameChar, JOINING_PAIRS } from "@impower/sparkdown/src/compiler/syntax";
import { isStatement, nodeAfter, nodeBefore, nodesBeside, topLevelNodes } from "@impower/sparkdown/src/compiler/syntax";
import { blockCommentOpener, startsComment } from "@impower/sparkdown/src/compiler/syntax";
import { nodeNameSet } from "@impower/sparkdown/src/compiler/syntax";
import { closingBrace, oneLineTableBraces } from "@impower/sparkdown/src/compiler/syntax";
import { reassignmentParts } from "@impower/sparkdown/src/compiler/syntax";
import { isStatementNodeName } from "@impower/sparkdown/src/compiler/lower";
import { createSparkdownParser, sharedSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { type TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { FormatType } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownAnnotations } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownCombinedAnnotator } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { ChangeSet, Text } from "@codemirror/state";
import { type SyntaxNode, Tree } from "@lezer/common";
import {
  type FormattingOptions,
  type Position,
  type TextEdit,
} from "vscode-languageserver";
import { type Range, TextDocument } from "vscode-languageserver-textdocument";
import { hasLinesToMove, withBlockLines } from "./blockLineBreaks";

const WHITESPACE_REGEX = /\s*/;
const INDENT_REGEX: RegExp = /^[ \t]*/;

const NO_SPACE_BEFORE = new Set([")", "]", "}", ",", ";", ":", "."]);
const NO_SPACE_AFTER = new Set(["(", "[", "{", "."]);
const VALUE_CLOSERS = new Set([")", "]", '"', "'", "`"]);
const VALUE_OPENERS = new Set([...CALL_LIKE_OPENERS, '"', "'", "`"]);

function isWordChar(c: string): boolean {
  return /[a-zA-Z0-9_]/.test(c);
}

const DOT_LED_VALUE_REGEX = /^\.(?:\.\.|[0-9])/;

const FORMATTER_ONLY_JOINING_PAIRS = new Set([".="]);

const NUMBER_NODE_REGEX = /^(?:LuauNumeric[A-Za-z]*|NumberLiteral|NumberValue)(?:_|$)/;

const VERBATIM_LINES_NODE_REGEX = /String$|^SparkdownBlockComment$/;
const LITERAL_NODE_REGEX = /(?:String|Comment)$/;
const COMMENT_NODE_REGEX = /Comment$/;
const STRING_NODE_REGEX = /String$/;
const DIVERT_NODE_REGEX = /^(?:Divert|Tunnel)$/;

function insideNode(tree: Tree, pos: number, regex: RegExp): boolean {
  for (let n: SyntaxNode | null = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (n.from < pos && regex.test(n.name)) return true;
  }
  return false;
}

function endsNumberAt(tree: Tree | undefined, offset: number): boolean {
  const node = tree?.resolveInner(offset, -1);
  return Boolean(
    node &&
      (NUMBER_NODE_REGEX.test(node.name) ||
        (node.parent != null && NUMBER_NODE_REGEX.test(node.parent.name))),
  );
}

function closesStoryAlternator(endKeyword: SyntaxNode): boolean {
  let end = endKeyword.parent;
  while (end && /_end_c\d+$/.test(end.name)) end = end.parent;
  return STORY_ALTERNATORS.has(end?.parent?.name ?? "");
}

function keepsSpaceAfterEnd(tree: Tree, from: number, nextChar: string): boolean {
  const before = tree.resolveInner(from, -1);
  if (before.name !== "LuauEndKeyword") return false;
  return VALUE_OPENERS.has(nextChar) || closesStoryAlternator(before);
}

function commentStartsBetween(tree: Tree, from: number, to: number): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(to, 1); node && node.from >= from; node = node.parent) {
    if (COMMENT_NODE_REGEX.test(node.name)) return true;
  }
  return false;
}

function mustKeepSpaceBetween(
  prevChar: string,
  nextChar: string,
  afterNumber: boolean,
): boolean {
  const nextIsName = isNameChar(nextChar);
  if (nextIsName && (isNameChar(prevChar) || VALUE_CLOSERS.has(prevChar))) {
    return true;
  }
  if (afterNumber && (nextIsName || nextChar === ".")) return true;
  return (
    JOINING_PAIRS.has(prevChar + nextChar) ||
    FORMATTER_ONLY_JOINING_PAIRS.has(prevChar + nextChar)
  );
}

function shouldInsertSpaceBetween(
  prevChar: string,
  nextChar: string,
): boolean {
  if (/[^\S\r\n\uFEFF]/.test(prevChar + nextChar)) return false;
  if (prevChar === "|" && nextChar === ":") return true;
  if (NO_SPACE_BEFORE.has(nextChar)) return false;
  if (NO_SPACE_AFTER.has(prevChar)) return false;
  if (CALL_LIKE_OPENERS.has(nextChar) && isWordChar(prevChar)) return false;
  return true;
}

const ACTION_OPENINGS = nodeNameSet(["BlockAction_begin", "InlineAction_begin"] as SparkdownNodeName[]);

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

function countChoiceBodies(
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

const MERGEABLE_ELSE_BLOCKS = nodeNameSet([
  "LuauSparkdownElseBlock",
  "LuauElseBlock",
]);

const MATCHING_IF_BLOCK: Partial<Record<SparkdownNodeName, SparkdownNodeName>> = {
  LuauSparkdownElseBlock: "LuauSparkdownIfBlock",
  LuauElseBlock: "LuauIfBlock",
};

function isElseBlockMergeableIntoIf(
  node: GrammarSyntaxNode<SparkdownNodeName>,
  contentNode: GrammarSyntaxNode<SparkdownNodeName> | undefined,
): boolean {
  if (!MERGEABLE_ELSE_BLOCKS.has(node.name)) return false;
  if (!contentNode) return false;
  const expectedIfName = MATCHING_IF_BLOCK[node.name];
  if (!expectedIfName) return false;
  let ifBlockChild: GrammarSyntaxNode<SparkdownNodeName> | undefined;
  let child = contentNode.node.firstChild;
  while (child) {
    const isInsignificant =
      child.name === "Newline" ||
      child.name === "Whitespace" ||
      child.name === "ExtraWhitespace" ||
      child.name === "OptionalWhitespace" ||
      child.name === "RequiredWhitespace" ||
      child.name === "TrailingWhitespace";
    if (!isInsignificant) {
      if (child.name === expectedIfName && !ifBlockChild) {
        ifBlockChild = child.node as GrammarSyntaxNode<SparkdownNodeName>;
      } else {
        return false;
      }
    }
    child = child.nextSibling;
  }
  return !!ifBlockChild;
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

const CONTINUATION_OPERATOR_RULES = nodeNameSet([
  "LuauArithmeticOperator",
  "LuauCompareOperator",
  "LuauLogicalOperator",
  "LuauConcatOperator",
  "LuauTypeCastOperator",
  "LuauAccessorOperator",
]);
function isContinuationLine(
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
const LINE_TRIVIA = new Set(["Newline", "ExtraWhitespace", "Whitespace", "OptionalWhitespace"]);
interface ListSource {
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

let fragmentParser: TextmateGrammarParser | undefined;

function parseFragment(text: string): Tree {
  fragmentParser ??= createSparkdownParser();
  return fragmentParser.parse(text);
}

const HEADER_CLOSERS = { while: "do", for: "do", if: "then" };

function formatHeaderOnOneLine(
  keyword: keyof typeof HEADER_CLOSERS,
  header: string,
  options: FormattingOptions,
): string | undefined {
  const before = `function f()\n  ${keyword}`;
  const after = ` ${HEADER_CLOSERS[keyword]}\n  end\nend\n`;
  const text = `${before} ${header}${after}`;
  const tree = parseFragment(text);
  const document = new SparkdownDocument("fragment://header.sd", "sparkdown", 1, text);
  const annotator = new SparkdownCombinedAnnotator();
  annotator.create(tree, Text.of(text.split("\n")));
  const edits = getDocumentFormattingEdits(document, tree, annotator.get(), {
    ...options,
    tabSize: 2,
    insertSpaces: true,
    insertFinalNewline: false,
  });
  const formatted = TextDocument.applyEdits(document, edits ?? []);
  if (!formatted.startsWith(before) || !formatted.endsWith(after)) return undefined;
  return formatted.slice(before.length, -after.length);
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
  const parts = reassignmentParts(prev).filter((part) => !LINE_TRIVIA.has(part.name));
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

const DISPLAY_BLOCKS = nodeNameSet([
  "BlockTitle",
  "BlockHeading",
  "BlockTransitional",
  "BlockWrite",
  "BlockDialogue",
  "BlockAction",
] as SparkdownNodeName[]);

const MID_LINE_BLOCK_COMMENTS = nodeNameSet([
  "MidLineBlockCommentLines",
  "MidLineBlockCommentText",
] as SparkdownNodeName[]);

const PLAYED_BLANK_REGEX = /[^\S \t\r\n]/;

const SPACING_MARKS = new Set<FormatType>(["separator", "keyword_separator", "extra"]);

const DISPLAY_TEXT = nodeNameSet([
  "BlockTitle_content",
  "BlockHeading_content",
  "BlockTransitional_content",
  "BlockWrite_content",
  "BlockDialogue_content",
  "BlockAction_content",
  "InlineTitle_content",
  "InlineHeading_content",
  "InlineTransitional_content",
  "InlineWrite_content",
  "InlineDialogue_content",
  "InlineAction_content",
  "ImplicitAction_content",
  "Choice_content",
  "ChoiceSuppression_content",
] as SparkdownNodeName[]);

const TEXTLESS_NODE_REGEX =
  /^Luau|^Divert_content$|Command_(?:begin|content)$|^(?:Block|Inline)[A-Z][a-z]+_begin$|Comment$/;

function isDisplayText(document: SparkdownDocument, tree: Tree, pos: number): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(pos, 1); node; node = node.parent) {
    if (COMMENT_NODE_REGEX.test(node.name) && !document.read(node.from, pos).trim()) continue;
    if (DISPLAY_TEXT.has(node.name)) return true;
    if (TEXTLESS_NODE_REGEX.test(node.name)) return false;
  }
  return false;
}

function followsDisplayText(tree: Tree, pos: number): boolean {
  let node: SyntaxNode | null = tree.resolveInner(pos, 1);
  while (node && node.from >= pos) node = node.parent;
  for (; node; node = node.parent) {
    if (DISPLAY_TEXT.has(node.name)) return true;
    if (DIVERT_NODE_REGEX.test(node.name) || TEXTLESS_NODE_REGEX.test(node.name)) return false;
  }
  return false;
}

function dividesSilentOptionFromDivert(document: SparkdownDocument, tree: Tree, from: number, to: number): boolean {
  if (document.read(to, to + 2) !== "->") return false;
  let bracket: SyntaxNode | null = tree.resolveInner(from, -1);
  while (bracket && bracket.to === from && bracket.name !== "ChoiceInnerText_begin") bracket = bracket.parent;
  if (bracket?.name !== "ChoiceInnerText_begin" || bracket.to !== from) return false;
  let suppression: SyntaxNode | null = bracket;
  while (suppression && suppression.name !== "ChoiceSuppression") suppression = suppression.parent;
  return !!suppression && nodeBefore(suppression)?.name !== "ChoiceStartText";
}

function displayBlockOf(inner: SyntaxNode | null | undefined): SyntaxNode | undefined {
  for (let node = inner; node; node = node.parent) {
    if (DISPLAY_BLOCKS.has(node.name)) return node;
    if (TEXTLESS_NODE_REGEX.test(node.name)) return undefined;
  }
  return undefined;
}

function displayBlockAround(tree: Tree, pos: number): SyntaxNode | undefined {
  return displayBlockOf(tree.resolveInner(pos, 1));
}

function lastLineEnd(document: SparkdownDocument, block: SyntaxNode): number {
  const text = document.read(block.from, block.to);
  let end = text.length;
  while (" \t\r\n".includes(text[end - 1]!)) end -= 1;
  return block.from + end;
}

function commentEndingAt(tree: Tree, pos: number): SyntaxNode | undefined {
  let comment: SyntaxNode | undefined;
  for (let node: SyntaxNode | null = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (COMMENT_NODE_REGEX.test(node.name)) comment = node;
  }
  return comment;
}

function followsOnlyComments(document: SparkdownDocument, tree: Tree, pos: number): boolean {
  let start = pos;
  for (;;) {
    const lineStart = document.offsetAt({ line: document.positionAt(start).line, character: 0 });
    const before = document.read(lineStart, start);
    if (!before.trim()) return start < pos && !PLAYED_BLANK_REGEX.test(before);
    const comment = commentEndingAt(tree, lineStart + before.trimEnd().length);
    if (!comment) return false;
    start = comment.from;
  }
}

function endsBlockAfterComment(document: SparkdownDocument, tree: Tree, line: number): boolean {
  if (line === 0 || displayBlockAround(tree, document.offsetAt({ line, character: 0 }))) return false;
  const textBefore = document.getLineText(line - 1).trimEnd();
  const end = document.offsetAt({ line: line - 1, character: textBefore.length });
  return !!displayBlockOf(commentEndingAt(tree, end)?.parent) && followsOnlyComments(document, tree, end);
}

function playedBlanksEnd(document: SparkdownDocument, tree: Tree, from: number, to: number): number {
  const blanks = document.read(from, to);
  if (!PLAYED_BLANK_REGEX.test(blanks) || !isDisplayText(document, tree, from) || followsOnlyComments(document, tree, from)) {
    return from;
  }
  return from + blanks.search(/[ \t\r\n]*$/);
}

function lineTextStart(document: SparkdownDocument, tree: Tree | undefined, line: number): number {
  const text = document.getLineText(line);
  const start = text.search(/[^ \t\r\n]/);
  if (tree && start >= 0 && PLAYED_BLANK_REGEX.test(text[start]!)) {
    const lineStart = document.offsetAt({ line, character: 0 });
    const opensWithGlue = insideNode(tree, lineStart + text.search(/\S|$/) + 1, /^LeadingGlue$/);
    if (opensWithGlue || isDisplayText(document, tree, lineStart + start)) return start;
  }
  return text.search(/[\S\uFEFF]/);
}

function isPlayedText(document: SparkdownDocument, tree: Tree | undefined, from: number, to: number): boolean {
  return !!tree && PLAYED_BLANK_REGEX.test(document.read(from, to)) && isDisplayText(document, tree, from);
}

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

function outsideEndedBlock(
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

function computeBlockIndent(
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

    if (isElseBlockMergeableIntoIf(node, stack[i - 1])) continue;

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

function braceDepth(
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

function continuationAfterComments(
  document: SparkdownDocument,
  tree: Tree,
  line: number,
): { end: number; continues: boolean } {
  for (let l = line + 1; l < document.lineCount; l++) {
    const text = document.getLineText(l);
    const first = text.search(/\S/);
    if (first < 0) continue;
    const rest = text.slice(first);
    if (startsComment(rest) || rest.startsWith("//")) continue;
    const lineStart = document.offsetAt({ line: l, character: 0 });
    const pos = lineStart + first;
    const continues = getStack<SparkdownNodeName>(tree, pos, 1).some(
      (n) =>
        n?.name === "LuauSparkleElementContinuation" && n.from >= lineStart,
    );
    return { end: l, continues };
  }
  return { end: document.lineCount, continues: false };
}

const outermostFlowAt = (tree: Tree | undefined, pos: number): SyntaxNode | undefined =>
  tree && flowBlocksAround(tree.resolveInner(pos, 1)).at(-1);

const flowDepth = (leaf: SyntaxNode | undefined, lineStart: number, bodyEndedAt: number): number => {
  if (!leaf) return 0;
  const closed = leaf.name === "LuauEndKeyword" && isStatement(leaf) ? flowBlockHolding(leaf) : null;
  return flowBlocksAround(leaf).filter(
    ({ from }) => from < lineStart && from >= bodyEndedAt && from !== closed?.from,
  ).length;
};

interface Span {
  from: number;
  to: number;
}

function endBeforeComments(tree: Tree, document: SparkdownDocument, from: number, to: number): number {
  let end = to;
  for (;;) {
    end = from + document.read(from, end).trimEnd().length;
    let comment: SyntaxNode | undefined;
    for (let node: SyntaxNode | null = tree.resolveInner(end, -1); node && node.from >= from; node = node.parent) {
      if (COMMENT_NODE_REGEX.test(node.name)) comment = node;
    }
    if (!comment) return end;
    end = comment.from;
  }
}

function deletionsOfEnds(document: SparkdownDocument, ends: Span[]): Span[] {
  const runs: Span[] = [];
  for (const { from, to } of [...ends].sort((a, b) => a.from - b.from)) {
    const run = runs.at(-1);
    if (run && !document.read(run.to, from).trim()) run.to = to;
    else runs.push({ from, to });
  }
  return runs.map(({ from, to }) => {
    const line = document.positionAt(from).line;
    let nextLine = document.positionAt(to).line + 1;
    const lineStart = document.offsetAt({ line, character: 0 });
    const before = document.read(lineStart, from).trimEnd();
    const after = document.read(to, document.offsetAt({ line: nextLine, character: 0 }));
    if (before) return { from: lineStart + before.length, to };
    if (after.trim()) return { from, to: to + after.length - after.trimStart().length };
    if (line > 0 && !document.getLineText(line - 1).trim()) nextLine = lineWithText(document, nextLine);
    return { from: lineStart, to: document.offsetAt({ line: nextLine, character: 0 }) };
  });
}

function lineWithText(document: SparkdownDocument, from: number): number {
  let line = from;
  while (line < document.lineCount && !document.getLineText(line).trim()) line += 1;
  return line;
}

function reachOfDeletedEnd(document: SparkdownDocument, end: Span): number {
  const { line } = document.positionAt(end.to);
  const nextLineStart = document.offsetAt({ line: line + 1, character: 0 });
  const after = document.read(end.to, nextLineStart);
  if (after.trim()) return end.to + after.length - after.trimStart().length;
  return document.offsetAt({ line: lineWithText(document, line + 1), character: 0 });
}

const isInRange = (
  document: SparkdownDocument,
  innerRange: Range,
  outerRange: Range | Position,
) => {
  if ("start" in outerRange) {
    return (
      document.offsetAt(innerRange.start) >=
        document.offsetAt(outerRange.start) &&
      document.offsetAt(innerRange.end) <= document.offsetAt(outerRange.end)
    );
  }
  return document.offsetAt(innerRange.start) >= document.offsetAt(outerRange);
};

export const getFormatting = (
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations,
  options: FormattingOptions,
  formattingRange?: Range | Position,
  formattingOnType?: Position,
  incrementalDirtyRange?: { from: number; to: number },
) => {
  let edits: (TextEdit & {
    lineNumber: number;
    oldText: string;
    type: string;
  })[] = [];

  if (!document) {
    return {};
  }

  const lines: { range: Range; blank: boolean }[] = [];
  const isBlankLine = (line: number) => lineTextStart(document, tree, line) < 0;

  let flowBodyEndedAt = 0;
  const endsFlowBody = (pos: number) => {
    const flow = outermostFlowAt(tree, pos);
    return !flow || !endKeywordOf(flow);
  };

  let sparkleContentFrom: number | undefined = undefined;
  let lastElementLevel: number | undefined = undefined;
  let commentRun: { start: number; end: number; continues: boolean } | null =
    null;

  let tempIndentLevel: number | undefined = undefined;
  let matchNextIndentLevel: { from: number; to: number } | undefined =
    undefined;
  let indentsToProcessLater: { from: number; to: number }[] = [];

  const pushIfInRange = (
    edit: TextEdit & { lineNumber: number; oldText: string; type: string },
  ) => {
    if (
      formattingOnType ||
      !formattingRange ||
      isInRange(document, edit.range, formattingRange)
    ) {
      edits.push(edit);
    }
  };

  const dropEditsInside = (spans: Span[]) => {
    if (spans.length === 0) return;
    edits = edits.filter((edit) => {
      const from = document.offsetAt(edit.range.start);
      const to = document.offsetAt(edit.range.end);
      return !spans.some(
        (span) =>
          span.from <= from &&
          to <= span.to &&
          !(edit.type === "opener_join" && span.from === from && span.to === to),
      );
    });
  };

  const ensureBlankLineBefore = (pos: number) => {
    const line = document.positionAt(pos).line;
    if (line <= 0) return;
    if (isBlankLine(line - 1)) return;
    if (startsComment(document.getLineText(line - 1).trim())) return;
    const insertPos: Position = { line, character: 0 };
    pushIfInRange({
      lineNumber: line + 1,
      range: { start: insertPos, end: insertPos },
      oldText: "",
      newText: "\n",
      type: "blankline_insert",
    });
  };

  const choiceBodyEnds = new Map<number, number>();
  const listSource: ListSource = { text: document.getText(), lists: new Map(), blocks: new Map() };

  const trimTrailingBlanks = (from: number, to: number) => {
    if (!options.trimTrailingWhitespace || from === to) return;
    const range = document.range(from, to);
    pushIfInRange({
      lineNumber: range.start.line + 1,
      range,
      oldText: document.getText(range),
      newText: "",
      type: "trailing",
    });
  };

  const lastLineEnds = new Map<number, number>();
  const isPlayedLine = (pos: number) => {
    const block = tree && displayBlockAround(tree, pos);
    if (!block) return false;
    let end = lastLineEnds.get(block.from);
    if (end === undefined) {
      end = lastLineEnd(document, block);
      lastLineEnds.set(block.from, end);
    }
    return pos < end;
  };

  const processIndent = (from: number, to: number) => {
    if (from === to && from >= document.length) {
      return;
    }
    const range = document.range(from, to);
    const text = document.read(from, to);
    const firstNonWs = lineTextStart(document, tree, range.start.line);
    const textStart = firstNonWs < 0 ? document.getLineText(range.start.line).search(/[\r\n]|$/) : firstNonWs;
    const blanksBeforeText = document.getLineText(range.start.line).slice(0, textStart);
    const currentIndentation =
      tree && PLAYED_BLANK_REGEX.test(blanksBeforeText) && !insideNode(tree, from + textStart, /^FrontMatter$/)
        ? blanksBeforeText
        : INDENT_REGEX.exec(text)![0];
    const indentRange = {
      start: { line: range.start.line, character: range.start.character },
      end: {
        line: range.start.line,
        character: currentIndentation.length,
      },
    };

    let newIndentLevel = tempIndentLevel ?? 0;
    tempIndentLevel = undefined;

    if (tree) {
      const lineStart = document.offsetAt({
        line: range.start.line,
        character: 0,
      });
      const lineEnd = document.offsetAt({
        line: range.start.line + 1,
        character: 0,
      });
      if (insideNode(tree, lineStart, VERBATIM_LINES_NODE_REGEX)) return;
      if (firstNonWs < 0 && endsBlockAfterComment(document, tree, range.start.line)) return;
      const lineText = document.read(lineStart, lineEnd);
      const stackPos = firstNonWs >= 0 ? lineStart + firstNonWs : from;
      const stack = outsideEndedBlock(
        document,
        getStack<SparkdownNodeName>(tree, stackPos, 1),
        currentIndentation,
      );

      const flowLevel = flowDepth(stack[0], lineStart, flowBodyEndedAt);

      const sparkleContentNode =
        firstNonWs >= 0
          ? stack.find(
              (n) =>
                n &&
                (n.name === "LuauLayout_content" ||
                  n.name === "LuauComponent_content"),
            )
          : undefined;
      if (sparkleContentNode) {
        const emitLevel = (level: number) => {
          const expectedIndentation = options.insertSpaces
            ? " ".repeat(level * options.tabSize)
            : "\t".repeat(level);
          if (currentIndentation !== expectedIndentation) {
            pushIfInRange({
              lineNumber: indentRange.start.line + 1,
              range: indentRange,
              oldText: document.getText(indentRange),
              newText: expectedIndentation,
              type: "indent",
            });
          }
        };
        const bodyLevel = computeBlockIndent(document, stack) + 1 + flowLevel;
        if (sparkleContentFrom !== sparkleContentNode.from) {
          sparkleContentFrom = sparkleContentNode.from;
          lastElementLevel = undefined;
        }
        const trimmedLine = lineText.trimStart();
        const isCommentLine =
          startsComment(trimmedLine) || trimmedLine.startsWith("//");
        let commentsContinuation = false;
        if (isCommentLine) {
          const line = range.start.line;
          if (!commentRun || line < commentRun.start || line >= commentRun.end) {
            commentRun = {
              start: line,
              ...continuationAfterComments(document, tree, line),
            };
          }
          commentsContinuation = commentRun.continues;
        }
        const keywordBodyIndex = stack.findIndex(
          (n) => !!n && KEYWORD_BRACE_BODY_NAMES.has(n.name),
        );
        if (keywordBodyIndex >= 0) {
          const headerLevel =
            computeBlockIndent(document, stack.slice(keywordBodyIndex)) + flowLevel;
          emitLevel(
            headerLevel +
              braceDepth(document, stack, keywordBodyIndex + 1, lineStart, listSource) +
              (commentsContinuation ? 1 : 0),
          );
          return;
        }
        if (commentsContinuation && lastElementLevel != null) {
          emitLevel(lastElementLevel + 1);
          return;
        }
        if (!isCommentLine) lastElementLevel = bodyLevel;
        emitLevel(bodyLevel);
        return;
      }

      newIndentLevel = computeBlockIndent(document, stack);
      if (isContinuationLine(stack, lineStart, listSource)) {
        newIndentLevel += 1;
      }

      if (firstNonWs < 0) {
        const expectedIndentation = "";
        if (currentIndentation !== expectedIndentation) {
          pushIfInRange({
            lineNumber: indentRange.start.line + 1,
            range: indentRange,
            oldText: document.getText(indentRange),
            newText: expectedIndentation,
            type: "indent",
          });
        }
        return;
      }

      if (!/[\S\uFEFF]/.test(lineText)) {
        const textFrom = lineStart + firstNonWs;
        const textTo = lineStart + document.getLineText(range.start.line).length;
        trimTrailingBlanks(playedBlanksEnd(document, tree, textFrom, textTo), textTo);
      }

      newIndentLevel += flowLevel;
      newIndentLevel += countChoiceBodies(stack, choiceBodyEnds, lineStart);

      const frontMatterNode = stack.find(
        (n) => n && n.name === "FrontMatter",
      );
      if (frontMatterNode) {
        const unknownNode = stack.find((n) => n && n.name === "Unknown");
        const frontMatterFieldContentNode = stack.find(
          (n) => n && n.name === "FrontMatterField_content",
        );
        if (unknownNode) {
          newIndentLevel = currentIndentation.includes("\t")
            ? Math.max(0, currentIndentation.split("\t").length - 1)
            : Math.round(currentIndentation.length / options.tabSize);
        } else {
          newIndentLevel = frontMatterFieldContentNode ? 1 : 0;
        }
      }
    }

    const validIndentLevel = Math.max(0, newIndentLevel);
    const expectedIndentation = options.insertSpaces
      ? " ".repeat(validIndentLevel * options.tabSize)
      : "\t".repeat(validIndentLevel);
    if (currentIndentation !== expectedIndentation) {
      pushIfInRange({
        lineNumber: indentRange.start.line + 1,
        range: indentRange,
        oldText: document.getText(indentRange),
        newText: expectedIndentation,
        type: "indent",
      });
    }
  };

  let iterStart = 0;
  let reachesDocEnd = true;
  let treeIterFrom: number | undefined;
  let treeIterTo: number | undefined;
  if (
    incrementalDirtyRange &&
    document.length > 0 &&
    !formattingRange &&
    !formattingOnType
  ) {
    const boundaries: number[] = [];
    const b = annotations.formatting.iter();
    while (b.value) {
      if (
        b.value.type === "scene_begin" ||
        (b.value.type === "top_level_begin" &&
          !outermostFlowAt(tree, b.from) &&
          document.positionAt(b.from).character === 0 &&
          !/\s/.test(document.read(b.from, b.from + 1)))
      ) {
        boundaries.push(b.from);
      }
      b.next();
    }
    let from = 0;
    for (const off of boundaries) {
      if (off <= incrementalDirtyRange.from) {
        from = off;
      } else {
        break;
      }
    }
    let to = document.length;
    for (const off of boundaries) {
      if (off > incrementalDirtyRange.to) {
        to = off;
        break;
      }
    }
    iterStart = from;
    reachesDocEnd = to >= document.length;
    treeIterFrom = from;
    treeIterTo = to;
    formattingRange = {
      start: document.positionAt(from),
      end: document.positionAt(to),
    };
  }

  const formattingTo = formattingRange
    ? "end" in formattingRange
      ? document.offsetAt(formattingRange.end)
      : document.length
    : undefined;

  const insertsSpaceAt = new Set<number>();
  const separatorAt = new Set<number>();
  const insertCur = annotations.formatting.iter(iterStart);
  while (insertCur.value) {
    if (formattingTo != null && insertCur.from > formattingTo) break;
    if (insertCur.from === insertCur.to) {
      if (insertCur.value.type === "keyword_separator") {
        insertsSpaceAt.add(insertCur.from);
      } else if (insertCur.value.type === "separator") {
        separatorAt.add(insertCur.from);
      }
    }
    insertCur.next();
  }
  const charBefore = (from: number) => {
    const char =
      Array.from(document.read(Math.max(0, from - 2), from)).pop() ?? "";
    return char === "." && document.read(from - 3, from) === "..." ? "_" : char;
  };
  const charAfter = (to: number) => {
    const char = Array.from(document.read(to, to + 2))[0] ?? "";
    return DOT_LED_VALUE_REGEX.test(document.read(to, to + 3)) ? "_" : char;
  };
  const opensAction = (at: number) =>
    !!tree && getStack<SparkdownNodeName>(tree, at, 1).some((node) => node && ACTION_OPENINGS.has(node.name));
  const splitsArrow = (from: number, to: number) =>
    from === to && charBefore(from) === "=" && charAfter(to) === ">";
  const insertsSeparatorSpace = (from: number, to: number) =>
    (!splitsArrow(from, to) && shouldInsertSpaceBetween(charBefore(from), charAfter(to))) ||
    (charAfter(to) === ":" && charBefore(from).trim() !== "" && opensAction(to));
  const separatorKeepsSpace = (from: number, to: number) =>
    from !== to &&
    (separatorAt.has(from) || separatorAt.has(to)) &&
    insertsSeparatorSpace(from, to);
  const keepsJoiningSpace = (from: number, to: number) => {
    if (from === to || insertsSpaceAt.has(from) || insertsSpaceAt.has(to)) {
      return false;
    }
    const nextChar = charAfter(to);
    const prevChar = charBefore(from);
    if (tree && (keepsSpaceAfterEnd(tree, from, nextChar) || commentStartsBetween(tree, from, to))) {
      return true;
    }
    return mustKeepSpaceBetween(
      prevChar,
      nextChar,
      (isNameChar(nextChar) || nextChar === ".") &&
        endsNumberAt(tree, from),
    );
  };

  const cur = annotations.formatting.iter(iterStart);
  const aheadCur = annotations.formatting.iter(iterStart);
  aheadCur.next();

  while (cur.value) {
    if (formattingTo != null && cur.from > formattingTo) {
      break;
    }
    while (aheadCur.value) {
      if (aheadCur.value.type === "sol_comment") {
        if (!matchNextIndentLevel) {
          matchNextIndentLevel = { from: aheadCur.from, to: aheadCur.to };
        }
        let line = document.range(aheadCur.from, aheadCur.to).end.line;
        if (isBlankLine(line + 1)) {
          line += 1;
          while (line < document.lineCount && isBlankLine(line)) {
            line += 1;
          }
          matchNextIndentLevel.to = document.offsetAt(
            document.getLineRange(line - 1).end,
          );
        }
      } else if (
        aheadCur.value.type === "top_level_begin" &&
        endsFlowBody(aheadCur.from)
      ) {
        flowBodyEndedAt = aheadCur.from;
      }
      break;
    }

    const range = document.range(cur.from, cur.to);
    if (SPACING_MARKS.has(cur.value.type) && isPlayedText(document, tree, cur.from, cur.to)) {
      cur.next();
      aheadCur.next();
      continue;
    }
    if (SPACING_MARKS.has(cur.value.type) && tree && followsDisplayText(tree, cur.from) && !dividesSilentOptionFromDivert(document, tree, cur.from, cur.to)) {
      const oldText = document.getText(range);
      if (oldText !== "" && oldText !== " ") {
        pushIfInRange({
          lineNumber: range.start.line + 1,
          range,
          oldText,
          newText: " ",
          type: cur.value.type,
        });
      }
    } else if (cur.value.type === "indent") {
      if (!matchNextIndentLevel || cur.from >= matchNextIndentLevel.to) {
        for (const indent of indentsToProcessLater) {
          processIndent(indent.from, indent.to);
        }
        processIndent(cur.from, cur.to);
        matchNextIndentLevel = undefined;
        indentsToProcessLater.length = 0;
      } else if (matchNextIndentLevel) {
        indentsToProcessLater.push({ from: cur.from, to: cur.to });
      }
    } else if (cur.value.type === "separator") {
      const atLineStart =
        range.start.character === 0 && cur.from === cur.to;
      let expectedText: string;
      if (atLineStart) {
        expectedText = "";
      } else {
        expectedText =
          insertsSeparatorSpace(cur.from, cur.to) ||
          keepsJoiningSpace(cur.from, cur.to)
            ? " "
            : "";
      }
      if (cur.from === cur.to && expectedText === "") {
      } else {
        const text = document.getText(range);
        if (text !== expectedText) {
          pushIfInRange({
            lineNumber: range.start.line + 1,
            range,
            oldText: document.getText(range),
            newText: expectedText,
            type: cur.value.type,
          });
        }
      }
    } else if (cur.value.type === "keyword_separator") {
      const text = document.getText(range);
      const expectedText = " ";
      if (text !== expectedText) {
        pushIfInRange({
          lineNumber: range.start.line + 1,
          range,
          oldText: document.getText(range),
          newText: expectedText,
          type: cur.value.type,
        });
      }
    } else if (cur.value.type === "extra") {
      const text = document.getText(range);
      const expectedText =
        keepsJoiningSpace(cur.from, cur.to) ||
        separatorKeepsSpace(cur.from, cur.to)
          ? " "
          : "";
      if (text !== expectedText) {
        pushIfInRange({
          lineNumber: range.start.line + 1,
          range,
          oldText: document.getText(range),
          newText: expectedText,
          type: cur.value.type,
        });
      }
    } else if (cur.value.type === "trailing") {
      trimTrailingBlanks(tree ? playedBlanksEnd(document, tree, cur.from, cur.to) : cur.from, cur.to);
    } else if (cur.value.type === "choice_mark") {
      const text = document.getText(range);
      const marks = text.split(WHITESPACE_REGEX).filter((m) => Boolean(m));
      const expectedText = marks.join(" ") + " ";
      if (text !== expectedText) {
        const editRange = {
          start: {
            line: range.start.line,
            character: range.start.character + 1,
          },
          end: range.end,
        };
        pushIfInRange({
          lineNumber: editRange.start.line + 1,
          range: editRange,
          oldText: document.getText(editRange),
          newText: expectedText.slice(1),
          type: cur.value.type,
        });
      }
    } else if (cur.value.type === "eol_divert") {
      if (isBlankLine(document.range(cur.from, cur.to).start.line + 1)) {
        tempIndentLevel = 0;
      }
    } else if (cur.value.type === "scene_begin") {
      ensureBlankLineBefore(cur.from);
    } else if (cur.value.type === "top_level_begin") {
      if (endsFlowBody(cur.from)) ensureBlankLineBefore(cur.from);
    } else if (cur.value.type === "newline") {
      const range = document.range(cur.from, cur.to);
      const lineRange = document.getLineRange(range.start.line);
      const blank = isBlankLine(range.start.line);
      const prevLine = lines.at(-1);
      if (blank) {
        if (formattingOnType?.line !== range.start.line) {
          if (prevLine?.blank && !isPlayedLine(document.offsetAt(lineRange.start))) {
            const deleteRange: Range = {
              start: lineRange.start,
              end: { line: lineRange.start.line + 1, character: 0 },
            };
            pushIfInRange({
              lineNumber: lineRange.start.line + 1,
              range: deleteRange,
              oldText: document.getText(deleteRange),
              newText: "",
              type: "blankline",
            });
          }
        }
      }
      lines.push({ blank, range: lineRange });
    }
    cur.next();
    aheadCur.next();
  }

  if (!cur.value) {
    for (const indent of indentsToProcessLater) {
      processIndent(indent.from, indent.to);
    }
  }

  const pushSpan = ({ from, to }: Span, newText: string, type: string) => {
    const range = document.range(from, to);
    pushIfInRange({
      lineNumber: range.start.line + 1,
      range,
      oldText: document.getText(range),
      newText,
      type,
    });
  };
  const inFormattingRange = ({ from, to }: Span) =>
    !!formattingOnType || !formattingRange || isInRange(document, document.range(from, to), formattingRange);

  const lastLine = document.positionAt(document.length).line;
  if (reachesDocEnd && formattingOnType?.line !== lastLine) {
    if (options.insertFinalNewline && !isBlankLine(lastLine)) {
      pushSpan({ from: document.length, to: document.length }, "\n", "final_newline");
    }
    if (options.trimFinalNewlines) {
      const lineStart = (line: number) => document.offsetAt({ line, character: 0 });
      const endsText = (line: number) =>
        !isBlankLine(line) || (!!tree && insideNode(tree, lineStart(line), STRING_NODE_REGEX));
      let line = lastLine;
      while (line >= 0 && !endsText(line)) line -= 1;
      const blanks: Span = { from: line < lastLine ? lineStart(line + 1) : document.length, to: document.length };
      const typesInBlanks = formattingOnType && formattingOnType.line > line;
      if (blanks.from < blanks.to && !typesInBlanks && inFormattingRange(blanks)) {
        edits = edits.filter((edit) => document.offsetAt(edit.range.start) < blanks.from);
        pushSpan(blanks, "", "newline");
      }
    }
  }

  if (tree) {
    const droppedEnds: Span[] = [];
    tree.iterate({
      from: treeIterFrom,
      to: treeIterTo,
      enter: (nodeRef) => {
        if (!MERGEABLE_ELSE_BLOCKS.has(nodeRef.name as SparkdownNodeName))
          return;
        const elseNode = nodeRef.node;
        let beginNode, contentNode, endNode;
        let child = elseNode.firstChild;
        while (child) {
          if (child.name.endsWith("_begin")) beginNode = child;
          else if (child.name.endsWith("_content")) contentNode = child;
          else if (child.name.endsWith("_end")) endNode = child;
          child = child.nextSibling;
        }
        if (!beginNode || !contentNode) return;
        void endNode;
        const expectedIfName =
          MATCHING_IF_BLOCK[nodeRef.name as SparkdownNodeName] ?? "";
        let innerIfNode;
        let c = contentNode.firstChild;
        while (c) {
          const insignificant =
            c.name === "Newline" ||
            c.name === "Whitespace" ||
            c.name === "ExtraWhitespace" ||
            c.name === "OptionalWhitespace" ||
            c.name === "RequiredWhitespace" ||
            c.name === "TrailingWhitespace";
          if (!insignificant) {
            if (c.name === expectedIfName && !innerIfNode) {
              innerIfNode = c;
            } else {
              return;
            }
          }
          c = c.nextSibling;
        }
        if (!innerIfNode) return;
        let elseKeyword: Span | undefined;
        let innerIfKeyword: Span | undefined;
        let innerEndKeyword: Span | undefined;
        beginNode.cursor().iterate((inner) => {
          if (inner.name === "LuauElseKeyword") {
            elseKeyword = { from: inner.from, to: inner.to };
            return false;
          }
          return true;
        });
        let innerEndChild;
        let ec = innerIfNode.firstChild;
        while (ec) {
          if (ec.name.endsWith("_end")) {
            innerEndChild = ec;
            break;
          }
          ec = ec.nextSibling;
        }
        if (!innerEndChild) return;
        innerIfNode.cursor().iterate((inner) => {
          if (innerIfKeyword) return false;
          if (inner.name === "LuauIfKeyword") {
            innerIfKeyword = { from: inner.from, to: inner.to };
            return false;
          }
          return true;
        });
        innerEndChild.cursor().iterate((inner) => {
          if (inner.name === "LuauEndKeyword") {
            innerEndKeyword = { from: inner.from, to: inner.to };
            return false;
          }
          return true;
        });
        if (!elseKeyword || !innerIfKeyword || !innerEndKeyword) return;
        const join: Span = { from: elseKeyword.to, to: innerIfKeyword.from };
        if (!inFormattingRange({ from: join.from, to: reachOfDeletedEnd(document, innerEndKeyword) })) return;
        pushSpan(join, "", "elseif_join");
        droppedEnds.push(innerEndKeyword);
      },
    });
    for (const span of deletionsOfEnds(document, droppedEnds)) {
      pushSpan(span, "", "elseif_drop_end");
    }
    const EMPTY_COMPACTABLE_BLOCKS = nodeNameSet([
      "LuauFunctionDefinition",
      "LuauDefine",
      "LuauMethodDefinition",
    ]);
    tree.iterate({
      from: treeIterFrom,
      to: treeIterTo,
      enter: (nodeRef) => {
        if (!EMPTY_COMPACTABLE_BLOCKS.has(nodeRef.name)) return;
        const node = nodeRef.node;
        if (isDefineMethodCall(node, (pos) => document.positionAt(pos).line)) return;
        let beginNode, contentNode, endNode;
        let child = node.firstChild;
        while (child) {
          if (child.name === `${nodeRef.name}_begin`) beginNode = child;
          else if (child.name === `${nodeRef.name}_content`) contentNode = child;
          else if (child.name === `${nodeRef.name}_end`) endNode = child;
          child = child.nextSibling;
        }
        if (!contentNode || !endNode) return;
        if (endNode.from === endNode.to) return;
        const SIGNATURE_NAMES = nodeNameSet([
          "LuauFunctionParameters",
          "LuauFunctionReturnType",
          "LuauFunctionDeclarationName",
        ]);
        let signatureEnd: number | undefined =
          nodeRef.name === "LuauDefine" && beginNode
            ? beginNode.from +
              document.read(beginNode.from, beginNode.to).trimEnd().length
            : undefined;
        let bodyHasContent = false;
        const isInsignificant = (name: string): boolean =>
          name === "Newline" ||
          name === "Whitespace" ||
          name === "ExtraWhitespace" ||
          name === "OptionalWhitespace" ||
          name === "RequiredWhitespace" ||
          name === "TrailingWhitespace";
        let cc = contentNode.firstChild;
        while (cc) {
          if (SIGNATURE_NAMES.has(cc.name)) {
            signatureEnd =
              cc.from + document.read(cc.from, cc.to).trimEnd().length;
          } else if (cc.name === "LuauFunctionBody") {
            let bb = cc.firstChild;
            while (bb) {
              if (bb.name === "LuauFunctionBody_content") {
                let bc = bb.firstChild;
                while (bc) {
                  if (!isInsignificant(bc.name) && signatureEnd != null) {
                    bodyHasContent = true;
                    break;
                  }
                  bc = bc.nextSibling;
                }
              }
              if (bodyHasContent) break;
              bb = bb.nextSibling;
            }
            if (bodyHasContent) break;
          } else if (cc.name === "LuauFunctionHeaderLineBreak") {
            if (document.read(cc.from, cc.to).trim()) {
              bodyHasContent = true;
              break;
            }
          } else if (!isInsignificant(cc.name) && signatureEnd != null) {
            bodyHasContent = true;
            break;
          }
          cc = cc.nextSibling;
        }
        if (bodyHasContent) return;
        if (signatureEnd == null) signatureEnd = contentNode.from;
        const replaceFrom = signatureEnd;
        const endText = document.read(endNode.from, endNode.to);
        const replaceTo = endNode.from + endText.length - endText.trimStart().length;
        if (replaceFrom >= replaceTo) return;
        const text = document.read(replaceFrom, replaceTo);
        if (text === " ") return;
        if (text.trim() !== "") return;
        const range: Range = {
          start: document.positionAt(replaceFrom),
          end: document.positionAt(replaceTo),
        };
        pushIfInRange({
          lineNumber: range.start.line + 1,
          range,
          oldText: document.getText(range),
          newText: " ",
          type: "empty_block_compact",
        });
      },
    });
    const EMPTY_BRACE_BODIES = nodeNameSet(["LuauDefineBody", "LuauDefineBlock"]);
    tree.iterate({
      from: treeIterFrom,
      to: treeIterTo,
      enter: (nodeRef) => {
        if (!EMPTY_BRACE_BODIES.has(nodeRef.name)) return;
        const begin = nodeRef.node.getChild(`${nodeRef.name}_begin`);
        const end = nodeRef.node.getChild(`${nodeRef.name}_end`);
        if (!begin || !end || end.to === end.from) return;
        const inner = document.read(begin.to, end.from);
        if (!inner.includes("\n") || inner.trim() !== "") return;
        const range: Range = {
          start: document.positionAt(begin.to),
          end: document.positionAt(end.from),
        };
        pushIfInRange({
          lineNumber: range.start.line + 1,
          range,
          oldText: inner,
          newText: "",
          type: "empty_block_compact",
        });
      },
    });
    const BLOCK_OPENER_KEYWORDS = nodeNameSet(["LuauDoKeyword", "LuauThenKeyword"]);
    const afterLineComment = (pos: number) => {
      for (let n: SyntaxNode | null = tree.resolveInner(pos, -1); n; n = n.parent) {
        if (/Comment$/.test(n.name)) {
          return !blockCommentOpener(document.read(n.from, n.to));
        }
      }
      return false;
    };
    const joinedHeaders: (Span & { oneLine: boolean })[] = [];
    const readJoined = (from: number, to: number) => {
      let text = document.read(from, to);
      for (const header of joinedHeaders) {
        if (!header.oneLine || header.from < from || header.to > to) continue;
        const start = header.from - from;
        const end = header.to - from;
        text = text.slice(0, start) + text.slice(start, end).replace(/[\r\n]/g, " ") + text.slice(end);
      }
      return text;
    };
    const LOOP_CONTENT_NAMES = nodeNameSet([
      "LuauSparkdownForLoop_content",
      "LuauSparkdownWhileLoop_content",
      "LuauSparkdownRepeatLoop_content",
      "LuauForLoop_content",
      "LuauWhileLoop_content",
      "LuauRepeatLoop_content",
    ]);
    tree.iterate({
      from: treeIterFrom,
      to: treeIterTo,
      enter: (nodeRef) => {
        if (!BLOCK_OPENER_KEYWORDS.has(nodeRef.name)) return;
        if (nodeRef.name === "LuauThenKeyword") {
          let walker = nodeRef.node.parent;
          let isChooseThen = false;
          while (walker) {
            if (walker.name === "LuauSparkdownChooseThenClause") {
              isChooseThen = true;
              break;
            }
            if (
              walker.name === "LuauSparkdownIfBlock" ||
              walker.name === "LuauIfBlock" ||
              walker.name === "LuauSparkdownElseifBlock" ||
              walker.name === "LuauElseifBlock"
            ) {
              break;
            }
            walker = walker.parent;
          }
          if (isChooseThen) return;
        }
        const kwFrom = nodeRef.from;
        let keyword: keyof typeof HEADER_CLOSERS = "if";
        let headerStart: number | undefined;
        if (nodeRef.name === "LuauThenKeyword") {
          let walker = nodeRef.node.parent;
          while (walker) {
            if (isExplicitRuleName(walker.name, "LuauTernaryExpression")) {
              return;
            }
            if (
              walker.name === "LuauSparkdownIfBlock" ||
              walker.name === "LuauSparkdownElseifBlock"
            ) {
              return;
            }
            if (
              walker.name === "LuauIfBlock" ||
              walker.name === "LuauElseifBlock"
            ) {
              let c = walker.firstChild;
              while (c) {
                if (c.name.endsWith("_begin")) {
                  headerStart = c.to;
                  break;
                }
                c = c.nextSibling;
              }
              break;
            }
            walker = walker.parent;
          }
        } else {
          let block = nodeRef.node.parent;
          while (block && block.name !== "LuauDoBlock") {
            if (!block.name.startsWith("LuauDoBlock_")) return;
            block = block.parent;
          }
          const content = block?.parent;
          const loop = content?.parent;
          const header =
            loop?.name === "LuauWhileLoop"
              ? {
                  content: "LuauWhileLoop_content",
                  condition: "LuauWhileCondition",
                  begin: "LuauWhileLoop_begin",
                }
              : loop?.name === "LuauForLoop"
                ? {
                    content: "LuauForLoop_content",
                    condition: "LuauForCondition",
                    begin: "LuauForLoop_begin",
                  }
                : undefined;
          if (
            !loop ||
            !header ||
            content?.name !== header.content ||
            block?.prevSibling?.name !== header.condition
          ) {
            return;
          }
          keyword = loop.name === "LuauForLoop" ? "for" : "while";
          headerStart = loop.getChild(header.begin)?.to;
        }
        if (headerStart == null) return;
        if (headerStart >= kwFrom) return;

        const between = document.read(headerStart, kwFrom);
        if (!between.includes("\n")) return;

        let header = "";
        let readTo = headerStart;
        for (const run of between.matchAll(/\s+/g)) {
          if (!run[0].includes("\n")) continue;
          const from = headerStart + run.index;
          const to = from + run[0].length;
          if (insideNode(tree, from, LITERAL_NODE_REGEX)) continue;
          if (afterLineComment(from)) return;
          header += document.read(readTo, from) + " ";
          readTo = to;
        }
        if (readTo === headerStart) return;
        header += document.read(readTo, kwFrom);

        const HEADER_LINE_BUDGET = 100;
        const headerKwLine = document.positionAt(headerStart).line;
        const headerLineStart = document.offsetAt({
          line: headerKwLine,
          character: 0,
        });
        const openerEnd = nodeRef.to;
        const wouldBe = document
          .read(headerLineStart, openerEnd)
          .replace(/\s+/g, " ");
        if (wouldBe.length > HEADER_LINE_BUDGET) return;

        const span = {
          from: headerStart - (/\s*$/.exec(document.read(headerLineStart, headerStart))?.[0].length ?? 0),
          to: kwFrom,
        };
        if (!inFormattingRange(span)) return;
        const formatted = formatHeaderOnOneLine(keyword, header.trim(), options);
        if (formatted == null) return;
        joinedHeaders.push({ ...span, oneLine: !formatted.includes("\n") });
        pushSpan(span, formatted + " ", "opener_join");
      },
    });
    tree.iterate({
      from: treeIterFrom,
      to: treeIterTo,
      enter: (nodeRef) => {
        if (nodeRef.name !== "LuauSingleQuotedString") return;
        const node = nodeRef.node;
        let beginNode, contentNode, endNode;
        let child = node.firstChild;
        while (child) {
          if (child.name.endsWith("_begin")) beginNode = child;
          else if (child.name.endsWith("_content")) contentNode = child;
          else if (child.name.endsWith("_end")) endNode = child;
          child = child.nextSibling;
        }
        if (!beginNode || !contentNode || !endNode) return;
        const contentText = document.read(contentNode.from, contentNode.to);
        if (contentText.includes('"') || contentText.includes("{")) return;
        const newContent = contentText.split("\\'").join("'");
        if (document.read(endNode.from, endNode.from + 1) !== "'") return;
        const range: Range = {
          start: document.positionAt(node.from),
          end: document.positionAt(endNode.from + 1),
        };
        pushIfInRange({
          lineNumber: range.start.line + 1,
          range,
          oldText: document.getText(range),
          newText: `"${newContent}"`,
          type: "quote_normalize",
        });
      },
    });
    tree.iterate({
      from: treeIterFrom,
      to: treeIterTo,
      enter: (nodeRef) => {
        if (!isExplicitRuleName(nodeRef.name, "LuauTable")) return;
        const tableNode = nodeRef.node;
        if (document.read(tableNode.from, tableNode.from + 1) !== "{") return;
        const contentFrom = tableNode.from + 1;
        const contentTo = closingBrace(tableNode, (from, to) => document.read(from, to));
        if (contentTo == null) return;
        const contentText = document.read(contentFrom, contentTo);
        if (!contentText.trim()) return;
        const isMultiline = contentText.includes("\n");
        const joinedBraces = isMultiline ? oneLineTableBraces(tableNode, readJoined) : null;
        if (joinedBraces) {
          pushSpan({ from: contentFrom, to: contentFrom + contentText.search(/\S/) }, " ", "table_join");
          pushSpan({ from: contentFrom + contentText.replace(/\s*,?\s*$/, "").length, to: contentTo }, " ", "table_join");
          return;
        }
        const lastNonWs = contentText.trimEnd().length - 1;
        const hasTrailingComma = contentText[lastNonWs] === ",";
        if (isMultiline) {
          const from = endBeforeComments(tree, document, contentFrom, contentTo);
          if (from === contentFrom) return;
          if (/[,;]/.test(document.read(from - 1, from))) return;
          const to = from + document.read(from, contentTo).search(/\S|[\r\n]|$/);
          const commentFollows = to < contentTo && /\S/.test(document.read(to, to + 1));
          pushSpan({ from, to }, commentFollows ? ", " : ",", "trailing_comma_insert");
        } else if (hasTrailingComma) {
          const range: Range = {
            start: document.positionAt(contentFrom + contentText.slice(0, lastNonWs).trimEnd().length),
            end: document.positionAt(contentTo),
          };
          const spaced = oneLineTableBraces(tableNode, (from, to) => document.read(from, to)) != null;
          pushIfInRange({
            lineNumber: range.start.line + 1,
            range,
            oldText: document.getText(range),
            newText: spaced ? " " : "",
            type: "trailing_comma_delete",
          });
        }
      },
    });
    dropEditsInside(joinedHeaders);
  }

  edits.sort(
    (a, b) =>
      document.offsetAt(a.range.start) - document.offsetAt(b.range.start),
  );

  return {
    edits,
    lines,
    indentStack: [] as { type: FormatType; level: number }[],
    indentLevel: 0,
  };
};

const PRECEDENCE: Record<string, number> = {
  trailing_comma_insert: 100,
  trailing_comma_delete: 100,
  quote_normalize: 100,
  crlf_normalize: 100,
  empty_block_compact: 100,
  opener_join: 110,
  table_join: 110,
  elseif_join: 110,
  elseif_drop_end: 110,
  choice_mark: 100,
  blankline_insert: 100,
  blankline: 90,
  newline: 90,
  indent: 80,
  keyword_separator: 70,
  separator: 60,
  extra: 50,
  trailing: 40,
};

const FOLD_EDITS = new Set(["elseif_join", "elseif_drop_end"]);

const precedence = (type: string) => PRECEDENCE[type] ?? 0;

const MERGEABLE: Set<string> = new Set([
  "separator|separator",
  "extra|extra",
  "keyword_separator|separator",
  "keyword_separator|keyword_separator",
  "separator|extra",
  "keyword_separator|extra",
]);

const isMergeable = (a: string, b: string) =>
  MERGEABLE.has(`${a}|${b}`) || MERGEABLE.has(`${b}|${a}`);

const foldQuoteRewrites = (
  resolved: (TextEdit & { type: string })[],
  quotes: (TextEdit & { type: string })[],
  start: (e: TextEdit) => number,
  end: (e: TextEdit) => number,
): TextEdit[] => {
  const result: (TextEdit & { type: string })[] = [];
  let i = 0;
  for (const quote of quotes) {
    const q = structuredClone(quote);
    const from = start(q);
    const to = end(q);
    while (i < resolved.length && end(resolved[i]!) <= from) {
      result.push(resolved[i]!);
      i++;
    }
    const last = result.at(-1);
    if (last && end(last) === from) {
      result.pop();
      q.newText = last.newText + q.newText;
      q.range.start = last.range.start;
    }
    while (i < resolved.length && start(resolved[i]!) <= to) {
      const other = resolved[i]!;
      if (start(other) === to) {
        q.newText += other.newText;
        q.range.end = other.range.end;
      }
      i++;
    }
    result.push(q);
  }
  result.push(...resolved.slice(i));
  return result;
};

export const resolveFormattingConflicts = (
  edits: (TextEdit & { type: string })[] | undefined,
  document: SparkdownDocument,
  formattingOnType?: Position,
): TextEdit[] => {
  const result: (TextEdit & { type: string })[] = [];
  if (!edits) return result;

  const start = (e: TextEdit) => document.offsetAt(e.range.start);
  const end = (e: TextEdit) => document.offsetAt(e.range.end);

  const finalNewline = edits.find((e) => e.type === "final_newline");
  if (finalNewline) {
    const rest = resolveFormattingConflicts(
      edits.filter((e) => e !== finalNewline),
      document,
      formattingOnType,
    );
    const last = rest.at(-1);
    if (last && end(last) === start(finalNewline)) last.newText += finalNewline.newText;
    else rest.push(finalNewline);
    return rest;
  }

  if (edits.some((e) => e.type === "quote_normalize")) {
    const rest = resolveFormattingConflicts(
      edits.filter((e) => e.type !== "quote_normalize"),
      document,
      formattingOnType,
    ) as (TextEdit & { type: string })[];
    const quotes = edits.filter((e) => e.type === "quote_normalize");
    return foldQuoteRewrites(rest, quotes, start, end);
  }

  const folds = edits.filter((e) => FOLD_EDITS.has(e.type));
  if (folds.length > 0) {
    let next = 0;
    edits = edits.filter((e) => {
      while (next < folds.length && start(folds[next]!) <= start(e)) next += 1;
      const fold = folds[next - 1];
      return !fold || FOLD_EDITS.has(e.type) || start(e) >= end(fold) || end(e) > end(fold);
    });
  }

  const unionInto = (
    keep: TextEdit & { type: string },
    other: TextEdit & { type: string },
  ) => {
    if (start(other) < start(keep)) keep.range.start = other.range.start;
    if (end(other) > end(keep)) keep.range.end = other.range.end;
  };

  for (let i = 0; i < edits.length; i++) {
    const curr = structuredClone(edits[i])!;
    const prev = result.at(-1);
    const touchesFold =
      !!prev && end(prev) === start(curr) && (FOLD_EDITS.has(prev.type) || FOLD_EDITS.has(curr.type));
    if (!prev || end(prev) < start(curr) || touchesFold) {
      result.push(curr);
      continue;
    }

    const blanklineIndentMerge =
      (prev.type === "blankline" && curr.type === "indent") ||
      (prev.type === "indent" && curr.type === "blankline");
    if (blanklineIndentMerge) {
      const blankline = prev.type === "blankline" ? prev : curr;
      const indent = prev.type === "indent" ? prev : curr;
      const indentLineHasContent =
        /[^ \t\r\n]/.test(document.getLineText(indent.range.start.line));
      const shouldConcat = indentLineHasContent || formattingOnType;
      unionInto(prev, curr);
      if (shouldConcat) {
        if (prev.type === "blankline") prev.newText += indent.newText;
        else prev.newText = blankline.newText + prev.newText;
      } else {
        if (prev.type === "indent") prev.newText = blankline.newText;
      }
      prev.type = "blankline";
      continue;
    }

    const blanklineInsertIndent =
      (prev.type === "blankline_insert" && curr.type === "indent") ||
      (prev.type === "indent" && curr.type === "blankline_insert");
    if (blanklineInsertIndent) {
      const insert = prev.type === "blankline_insert" ? prev : curr;
      const indent = prev.type === "indent" ? prev : curr;
      if (start(insert) === start(indent) && end(insert) === start(insert)) {
        prev.range = indent.range;
        prev.newText = insert.newText + indent.newText;
        prev.type = "blankline_insert";
        continue;
      }
    }

    if (isMergeable(prev.type, curr.type)) {
      if (precedence(curr.type) > precedence(prev.type)) {
        unionInto(curr, prev);
        result.pop();
        result.push(curr);
      } else {
        unionInto(prev, curr);
      }
      continue;
    }

    if (precedence(curr.type) > precedence(prev.type)) {
      result.pop();
      result.push(curr);
      continue;
    }
    if (precedence(curr.type) < precedence(prev.type)) {
      continue;
    }

    if (curr.newText === "" && prev.newText === "") {
      prev.range.end = curr.range.end;
      continue;
    }
    if (end(prev) === start(curr)) {
      prev.newText += curr.newText;
      prev.range.end = curr.range.end;
      continue;
    }
    console.error(
      "ERROR:",
      JSON.stringify({
        line: prev.range.start.line + 1,
        offset: start(prev),
        oldText: document.getText(prev.range),
        newText: prev.newText,
        type: prev.type,
      }),
      " overlaps with ",
      JSON.stringify({
        line: curr.range.start.line + 1,
        offset: start(curr),
        oldText: document.getText(curr.range),
        newText: curr.newText,
        type: curr.type,
      }),
    );
  }

  return result;
};

const mappedRange = (
  document: SparkdownDocument,
  laidOut: SparkdownDocument,
  changes: ChangeSet,
  range: Range | Position,
): Range | Position => {
  const mapped = (position: Position, side: -1 | 1) => laidOut.positionAt(changes.mapPos(document.offsetAt(position), side));
  return "start" in range ? { start: mapped(range.start, -1), end: mapped(range.end, 1) } : mapped(range, -1);
};

const changesOf = (document: SparkdownDocument, edits: readonly TextEdit[]): ChangeSet =>
  ChangeSet.of(
    edits.map(({ range, newText }) => ({ from: document.offsetAt(range.start), to: document.offsetAt(range.end), insert: newText })),
    document.length,
  );

const withText = (document: SparkdownDocument, text: string): SparkdownDocument =>
  new SparkdownDocument(document.uri, document.languageId, document.version, text);

const isWanted =
  (document: SparkdownDocument, range: Range | Position | undefined) =>
  ({ from, to }: Span): boolean =>
    !range || isInRange(document, document.range(from, to), range);

const editsWithBlockLines = (
  document: SparkdownDocument,
  spaced: readonly TextEdit[],
  options: FormattingOptions,
  formattingRange?: Range | Position,
): TextEdit[] | undefined => {
  const spacing = changesOf(document, spaced);
  const spacedDocument = withText(document, TextDocument.applyEdits(document, [...spaced]));
  const spacedRange = formattingRange && mappedRange(document, spacedDocument, spacing, formattingRange);
  const tree = sharedSparkdownParser(document.uri).parse(spacedDocument.getText());
  const laidOut = withBlockLines(spacedDocument, tree, isWanted(spacedDocument, spacedRange));
  if (!laidOut) return undefined;
  const final = withText(document, laidOut.text);
  const annotator = new SparkdownCombinedAnnotator();
  annotator.create(laidOut.tree, Text.of(laidOut.text.split("\n")), new Set(["formatting"]), document.uri);
  const range = spacedRange && mappedRange(spacedDocument, final, laidOut.changes, spacedRange);
  const edits = formattingEdits(final, laidOut.tree, annotator.get(), options, range);
  const composed: TextEdit[] = [];
  spacing
    .compose(laidOut.changes)
    .compose(changesOf(final, edits))
    .iterChanges((from, to, _from, _to, inserted) => {
      composed.push({ range: document.range(from, to), newText: inserted.toString() });
    });
  return composed;
};

const formattingEdits = (
  document: SparkdownDocument,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations,
  options: FormattingOptions,
  formattingRange?: Range | Position,
  formattingOnType?: Position,
  incrementalDirtyRange?: { from: number; to: number },
): TextEdit[] => {
  const { edits } = getFormatting(document, tree, annotations, options, formattingRange, formattingOnType, incrementalDirtyRange);
  return resolveFormattingConflicts(edits, document, formattingOnType);
};

export const getDocumentFormattingEdits = (
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations | undefined,
  options: FormattingOptions,
  formattingRange?: Range | Position,
  formattingOnType?: Position,
  incrementalDirtyRange?: { from: number; to: number },
): TextEdit[] | undefined => {
  if (!document || !annotations) {
    return undefined;
  }

  const edits = formattingEdits(document, tree, annotations, options, formattingRange, formattingOnType, incrementalDirtyRange);
  if (!tree || formattingOnType || !hasLinesToMove(document, tree, incrementalDirtyRange, isWanted(document, formattingRange))) return edits;
  return editsWithBlockLines(document, edits, options, formattingRange) ?? edits;
};
