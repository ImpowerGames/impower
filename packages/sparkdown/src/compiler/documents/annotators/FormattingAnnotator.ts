import { isErrorNode, isTopLevelNode, nodeBefore } from "../../syntax/cstTraversal";
import { isExplicitRuleName, CALL_LIKE_OPENERS, COMMENT, UNREAD_TOKENS } from "../../syntax/ruleNames";
import { namesValue, ALL_INLINE_ALTERNATOR_NAMES, isInOneLineValueSet, isInsideOneLineAlternator, PRESERVE_WHITESPACE_ALTERNATOR_NAMES } from "../../syntax/alternators";
import type { SparkdownNodeName, SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { nodeNameSet } from "../../syntax/ruleNames";
import { braceBodySpacing, endsParenValue, isInDefineParenKey, isSpacedBraceEdge, keepsSpaceBeforeClass, precedesKeywordBraceBody, oneLineTableBraces, tableOuterGaps } from "../../syntax/braceFormatting";
import { startsNextArmPart } from "../../typecheck/bridge/alternatorParts";
import { Range } from "@codemirror/state";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode, SyntaxNodeRef } from "@lezer/common";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { SparkdownAnnotator } from "../SparkdownAnnotator";

const KEYWORDS_REQUIRING_TRAILING_SPACE = nodeNameSet([
  "LuauIfKeyword",
  "LuauElseifKeyword",
  "LuauForKeyword",
  "LuauWhileKeyword",
  "LuauRepeatKeyword",
  "LuauChooseKeyword",
  "LuauThenKeyword",
  "LuauElseKeyword",
  "LuauControlKeyword",
  "LuauReturnKeyword",
  "LuauDoKeyword",
  "LuauNewKeyword",
  "LuauLocalKeyword",
  "LuauConstKeyword",
  "LuauFunctionKeyword",
  "LuauDefineKeyword",
  "LuauAmendKeyword",
  "LuauAsKeyword",
  "LuauInKeyword",
  "LuauUntilKeyword",
  "SceneKeyword",
  "BranchKeyword",
]);

const KEYWORDS_REQUIRING_LEADING_SPACE = nodeNameSet([
  "LuauThenKeyword",
  "LuauElseKeyword",
  "LuauElseifKeyword",
]);

const SPACED_PUNCTUATION_OPERATORS: Partial<
  Record<SparkdownNodeName, { spelling: string; forceAfter: boolean }>
> = {
  LuauConcatOperator: { spelling: "..", forceAfter: true },
  LuauTypeCastOperator: { spelling: "::", forceAfter: false },
  LuauAssignmentOperator: { spelling: "..=", forceAfter: false },
};

function spacedPunctuationOperator(name: string): { spelling: string; forceAfter: boolean } | undefined {
  for (const [original, spacing] of Object.entries(SPACED_PUNCTUATION_OPERATORS)) {
    if (isExplicitRuleName(name, original)) return spacing;
  }
  return undefined;
}

function isInsideInlineAlternator(
  node: SparkdownSyntaxNodeRef,
  read: (from: number, to: number) => string,
): boolean {
  return isInsideOneLineAlternator(
    node.node,
    read,
    PRESERVE_WHITESPACE_ALTERNATOR_NAMES,
  );
}

function isInsideAnyInlineAlternator(
  node: SparkdownSyntaxNodeRef,
  read: (from: number, to: number) => string,
): boolean {
  return isInsideOneLineAlternator(node.node, read, ALL_INLINE_ALTERNATOR_NAMES);
}

function operatorBefore(node: SyntaxNode): SyntaxNode | null {
  const operator = ancestorNamed(node, "LuauArithmeticOperator");
  return operator && node.from > operator.from && !ancestorNamed(node, "LuauBlockComment") ? operator : null;
}

function isBetweenLengthAndOperator(node: SparkdownSyntaxNodeRef): boolean {
  const opNode = ancestorNamed(node.node, "LuauArithmeticOperator");
  if (!opNode || node.from > opNode.from) return false;
  const operation = ancestorNamed(opNode, "LuauArithmeticOperation");
  if (!operation || significantBefore(opNode.prevSibling)) return false;
  return (
    isExplicitRuleName(significantBefore(nodeBefore(operation))?.name, "LuauLengthOperator")
  );
}

const EVENT_VALUE_NAMES = new Set(["LuauSparkleEventHandler", "LuauSparkleEventParenAttribute_content"]);
const EVENT_VALUE_GROUP_NAMES = [
  "LuauSparkleValueParens",
  "LuauParenthetical",
  "LuauFunctionCallParameters",
  "LuauTable",
  "LuauSparkleHandlerClosure",
];

function inEventValueTop(node: SyntaxNode): boolean {
  for (let walker = node.parent; walker; walker = walker.parent) {
    if (EVENT_VALUE_GROUP_NAMES.some((n) => isExplicitRuleName(walker!.name, n))) return false;
    if (EVENT_VALUE_NAMES.has(walker.name)) return true;
  }
  return false;
}

function ancestorNamed(node: SyntaxNode, name: string): SyntaxNode | null {
  for (let walker = node.parent; walker; walker = walker.parent) {
    if (isExplicitRuleName(walker.name, name)) return walker;
  }
  return null;
}

const SPACING_WHITESPACE = nodeNameSet(["ExtraWhitespace", "OptionalWhitespace", "RequiredWhitespace"]);

const WHITESPACE = new Set([...SPACING_WHITESPACE, "Whitespace", "TrailingWhitespace"]);

function isInOverflow(node: SyntaxNode): boolean {
  return (
    ancestorNamed(node, "LuauSparkleValueOverflow") !== null ||
    ancestorNamed(node, "LuauSparklePropParenOverflow") !== null ||
    ancestorNamed(node, "LuauSparklePropRunOverflow") !== null
  );
}

function isInsignificant(n: { name: string }): boolean {
  return n.name === "Newline" || WHITESPACE.has(n.name);
}

const ARM_SEPARATOR = "LuauAlternatorSeparator";

function isSpacedArmSeparator(separator: SyntaxNode, read: (from: number, to: number) => string): boolean {
  return (
    !isInOneLineValueSet(separator, read) ||
    isExplicitRuleName(significantBefore(separator.prevSibling)?.name, "LuauReturnStatement")
  );
}

function spacesArm(
  gap: SyntaxNode,
  next: SyntaxNode,
  read: (from: number, to: number) => string,
): boolean {
  const separator = next.name === ARM_SEPARATOR ? next : ancestorNamed(next, ARM_SEPARATOR);
  return separator !== null && separator.from >= gap.from && isSpacedArmSeparator(separator, read);
}

function isBeforeMidLineTag(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): boolean {
  const begin = node.parent?.parent;
  return (
    (begin?.name === "Tags_begin" ||
      begin?.name === "SparkdownExplicitTags_begin") &&
    read(node.to, node.to + 1) === "#"
  );
}

const opensTag = (node: SyntaxNode, at: number): boolean => ancestorNamed(node, "Tag")?.from === at;

const isUnread = (node: SyntaxNode): boolean => isErrorNode(node) || UNREAD_TOKENS.has(node.name);

function outermostComment(node: SyntaxNode): SyntaxNode | null {
  let comment: SyntaxNode | null = null;
  for (let at: SyntaxNode | null = node; at; at = at.parent) {
    if (COMMENT.test(at.name)) comment = at;
  }
  return comment;
}

function significantBefore(n: SyntaxNode | null): SyntaxNode | null {
  while (n && isInsignificant(n)) n = nodeBefore(n);
  return n;
}

const VALUE_OPENERS = new Set(["(", "[", "{", ",", ";", "|"]);

const NOT_AN_LHS = nodeNameSet([
  "LuauArithmeticOperator",
  "LuauLengthOperator",
  "LuauAssignmentOperator",
  "LuauCompareOperator",
  "LuauConcatOperator",
  "LuauLogicalOperator",
  "LuauCommaSeparator",
  "LuauCommaLineBreak",
  "LuauThenOperator",
  "LuauElseOperator",
  "LuauAlternatorAssignmentOperator",
]);

function followsLeadingGlue(node: SyntaxNode): boolean {
  for (
    let before: SyntaxNode | null = node.resolveInner(node.from, -1);
    before && before.to === node.from;
    before = before.parent
  ) {
    if (before.name === "LeadingGlue") return true;
  }
  return false;
}

function endsCue(node: SyntaxNode): boolean {
  return (
    node.name === "RequiredWhitespace" &&
    (ancestorNamed(node, "ChoiceCue") !== null ||
      ancestorNamed(node, "InlineDialogue_begin") !== null)
  );
}

function precedesLeadingGlue(node: SyntaxNode): boolean {
  for (
    let after: SyntaxNode | null = node.resolveInner(node.to, 1);
    after && after.from === node.to;
    after = after.parent
  ) {
    if (after.name === "LeadingGlue") return true;
  }
  return false;
}

export type FormatType =
  | "separator"
  | "keyword_separator"
  | "extra"
  | "trailing"
  | "newline"
  | "indent"
  | "frontmatter_begin"
  | "frontmatter_end"
  | "scene_begin"
  | "choice_mark"
  | "sol_comment"
  | "eol_divert"
  | "blankline"
  | "frontmatter"
  | "top_level_begin";

const INDENT_REGEX: RegExp = /^[ \t]*/;

export class FormattingAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<FormatType>
> {
  processedLineFrom = -1;

  private walkFrom = 0;

  override begin(iterateFrom: number): void {
    this.processedLineFrom = -1;
    this.walkFrom = iterateFrom;
  }

  private indentedByUnwalkedNewline(lineFrom: number): boolean {
    if (lineFrom >= this.walkFrom) return false;
    let node: SyntaxNode | null = this.tree?.resolveInner(lineFrom, -1) ?? null;
    while (node && node.to === lineFrom && node.name !== "Newline") node = node.parent;
    return node?.to === lineFrom && node.name === "Newline";
  }

  private readonly readText = (from: number, to: number): string => this.read(from, to);

  private mark(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    type: FormatType,
    from: number,
    to: number = from,
  ): void {
    annotations.push(SparkdownAnnotation.mark<FormatType>(type).range(from, to));
  }

  private nodeAt(offset: number): SyntaxNode | null {
    return this.tree && offset >= 0 && offset < this.tree.length ? this.tree.resolveInner(offset, 1) : null;
  }

  private besideUnreadText(gap: { from: number; to: number }): boolean {
    return [gap.from - 1, gap.to].some((at) => {
      const beside = this.nodeAt(at);
      return beside !== null && isUnread(beside);
    });
  }

  private tokenBefore(offset: number): SyntaxNode | null {
    let token = this.nodeAt(offset - 1);
    while (token) {
      const comment = outermostComment(token);
      if (!comment && !isInsignificant(token)) return token;
      token = this.nodeAt((comment ?? token).from - 1);
    }
    return null;
  }

  private isAfterUnaryOperator(node: SyntaxNode): boolean {
    const operator = operatorBefore(node);
    if (!operator) return false;
    const before = this.tokenBefore(operator.from);
    if (before && isUnread(before)) return false;
    if (!before || VALUE_OPENERS.has(this.read(before.to - 1, before.to))) return true;
    for (let at: SyntaxNode | null = before; at && at.to <= operator.from; at = at.parent) {
      if (NOT_AN_LHS.has(at.name) || KEYWORDS_REQUIRING_TRAILING_SPACE.has(at.name)) return true;
    }
    return false;
  }

  private keepsAsWritten(gap: SparkdownSyntaxNodeRef): boolean {
    if (isInsideInlineAlternator(gap, this.readText) || isInDefineParenKey(gap.node) || this.besideUnreadText(gap)) {
      return true;
    }
    if (gap.name === "ExtraWhitespace") return isInOverflow(gap.node);
    if (followsLeadingGlue(gap.node)) return true;
    return gap.name === "OptionalWhitespace" && (inEventValueTop(gap.node) || this.followsWriteMark(gap));
  }

  private followsWriteMark(gap: SparkdownSyntaxNodeRef): boolean {
    return (
      this.read(gap.from - 1, gap.from) === "@" &&
      (ancestorNamed(gap.node, "InlineWrite") !== null || ancestorNamed(gap.node, "BlockWrite") !== null)
    );
  }

  private partsArmValues(gap: SparkdownSyntaxNodeRef, next: SyntaxNode | null): boolean {
    if (gap.from === gap.to || !next || outermostComment(next) || VALUE_OPENERS.has(this.read(gap.from - 1, gap.from))) return false;
    const before = this.nodeAt(gap.from - 1);
    return before !== null && !outermostComment(before) && startsNextArmPart(next);
  }

  private markSpaceAt(annotations: Range<SparkdownAnnotation<FormatType>>[], at: number): void {
    const written = [at - 1, at].some((offset) => {
      const beside = this.nodeAt(offset);
      if (!beside || !WHITESPACE.has(beside.name)) return false;
      return !SPACING_WHITESPACE.has(beside.name) || this.keepsAsWritten(beside as SparkdownSyntaxNodeRef);
    });
    if (!written) this.mark(annotations, "keyword_separator", at);
  }

  private markLineStartIndent(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    if (
      nodeRef.from > this.processedLineFrom &&
      (nodeRef.from === 0 || this.read(nodeRef.from - 1, nodeRef.from) === "\n")
    ) {
      const firstChar = this.read(nodeRef.from, nodeRef.from + 1);
      if (firstChar !== "" && !/\s/.test(firstChar)) {
        this.processedLineFrom = nodeRef.from;
        if (!this.indentedByUnwalkedNewline(nodeRef.from)) this.mark(annotations, "indent", nodeRef.from);
      }
    }
  }

  private handleWhitespaceBoundary(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): boolean {
    if (!WHITESPACE.has(nodeRef.name)) return false;
    const currentLine = this.getLineAt(nodeRef.from);
    if (currentLine.from === nodeRef.from) {
      if (this.processedLineFrom < currentLine.from) {
        this.processedLineFrom = currentLine.from;
        if (this.indentedByUnwalkedNewline(currentLine.from)) return true;
        const currentIndentation = currentLine.text.match(INDENT_REGEX)?.[0] || "";
        this.mark(annotations, "indent", currentLine.from, currentLine.from + currentIndentation.length);
      }
      return true;
    }
    const nextChar = this.read(nodeRef.to, nodeRef.to + 1);
    if (nextChar === "\n" || nextChar === "\r" || nextChar === "") {
      const from = ancestorNamed(nodeRef.node, "ChoiceCue") ? nodeRef.from + 1 : nodeRef.from;
      if (from < nodeRef.to) this.mark(annotations, "trailing", from, nodeRef.to);
      return true;
    }
    return false;
  }

  private markLogicalOperatorSpacing(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    if (!isExplicitRuleName(nodeRef.name, "LuauLogicalOperator")) return;
    let kwStart = nodeRef.from;
    while (kwStart < nodeRef.to && (this.read(kwStart, kwStart + 1) === " " || this.read(kwStart, kwStart + 1) === "\t")) {
      kwStart += 1;
    }
    for (const kw of ["and", "or", "not"]) {
      if (this.read(kwStart, kwStart + kw.length) !== kw) continue;
      const kwEnd = kwStart + kw.length;
      let scan = kwEnd;
      while (this.read(scan, scan + 1) === " " || this.read(scan, scan + 1) === "\t") scan += 1;
      if (CALL_LIKE_OPENERS.has(this.read(scan, scan + 1))) {
        this.markSpaceAt(annotations, kwEnd);
      }
      break;
    }
  }

  private markSpacedPunctuationOperator(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    const spacedOperator = spacedPunctuationOperator(nodeRef.name);
    if (!spacedOperator || inEventValueTop(nodeRef.node)) return;
    let opStart = nodeRef.from;
    while (opStart < nodeRef.to && (this.read(opStart, opStart + 1) === " " || this.read(opStart, opStart + 1) === "\t")) {
      opStart += 1;
    }
    const { spelling, forceAfter } = spacedOperator;
    if (this.read(opStart, opStart + spelling.length) !== spelling) return;
    const opEnd = opStart + spelling.length;
    const isLineBreak = (c: string) => c === "\n" || c === "\r" || c === "";
    let beforeScan = opStart - 1;
    while (beforeScan >= 0 && (this.read(beforeScan, beforeScan + 1) === " " || this.read(beforeScan, beforeScan + 1) === "\t")) {
      beforeScan -= 1;
    }
    const before = beforeScan < 0 ? "" : this.read(beforeScan, beforeScan + 1);
    let afterScan = opEnd;
    while (this.read(afterScan, afterScan + 1) === " " || this.read(afterScan, afterScan + 1) === "\t") {
      afterScan += 1;
    }
    const after = this.read(afterScan, afterScan + 1);
    if (!isLineBreak(before)) this.markSpaceAt(annotations, opStart);
    if (forceAfter && !isLineBreak(after)) this.markSpaceAt(annotations, opEnd);
  }

  private markKeywordSpacing(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    if (KEYWORDS_REQUIRING_TRAILING_SPACE.has(nodeRef.name)) {
      let scanPos = nodeRef.to;
      while (this.read(scanPos, scanPos + 1) === " " || this.read(scanPos, scanPos + 1) === "\t") scanPos += 1;
      if (CALL_LIKE_OPENERS.has(this.read(scanPos, scanPos + 1))) {
        const insideInline =
          nodeRef.name === "LuauControlKeyword" &&
          (namesValue(nodeRef.node) || isInsideAnyInlineAlternator(nodeRef, this.readText));
        if (!insideInline) this.markSpaceAt(annotations, nodeRef.to);
      }
    }
    if (KEYWORDS_REQUIRING_LEADING_SPACE.has(nodeRef.name)) {
      const prevChar = this.read(nodeRef.from - 1, nodeRef.from);
      if (nodeRef.from > this.getLineAt(nodeRef.from).from && prevChar !== " " && prevChar !== "\t") {
        this.markSpaceAt(annotations, nodeRef.from);
      }
      const nextChar = this.read(nodeRef.to, nodeRef.to + 1);
      if (nextChar !== "" && !/\s/.test(nextChar) && !isInsideAnyInlineAlternator(nodeRef, this.readText)) {
        this.mark(annotations, "separator", nodeRef.to);
      }
    }
  }

  private markArmSpacing(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    if (nodeRef.name !== ARM_SEPARATOR || !/^\S\|$/.test(this.read(nodeRef.from - 1, nodeRef.from + 1))) return;
    const before = this.nodeAt(nodeRef.from - 1);
    if (before && isUnread(before)) return;
    if (isInsideInlineAlternator(nodeRef, this.readText) || !isSpacedArmSeparator(nodeRef.node, this.readText)) return;
    this.markSpaceAt(annotations, nodeRef.from);
  }

  private markTableAndBraceSpacing(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    const tableGaps = tableOuterGaps(nodeRef.node, this.readText);
    for (const gap of [tableGaps.before, tableGaps.after]) {
      if (gap != null) this.markSpaceAt(annotations, gap);
    }
    const tableBraces = oneLineTableBraces(nodeRef.node, this.readText);
    if (tableBraces) {
      this.markSpaceAt(annotations, tableBraces.open + 1);
      this.markSpaceAt(annotations, tableBraces.close);
    }
    for (const mark of braceBodySpacing(nodeRef.node, this.readText)) {
      this.mark(annotations, mark.type, mark.from, mark.to);
    }
  }

  private markRequiredOrOptionalWhitespace(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    if (this.keepsAsWritten(nodeRef)) return;
    if (
      (this.read(nodeRef.from - 1, nodeRef.from) === ":" &&
        (precedesLeadingGlue(nodeRef.node) || endsCue(nodeRef.node))) ||
      isBeforeMidLineTag(nodeRef.node, this.readText) ||
      keepsSpaceBeforeClass(nodeRef.node) ||
      endsParenValue(nodeRef.node) ||
      isSpacedBraceEdge(nodeRef.node, this.readText) ||
      precedesKeywordBraceBody(nodeRef.node) ||
      this.partsArmValues(nodeRef, this.nodeAt(nodeRef.to))
    ) {
      this.mark(annotations, "keyword_separator", nodeRef.from, nodeRef.to);
      return;
    }
    const tightInline = isInsideAnyInlineAlternator(nodeRef, this.readText);
    const tightUnary =
      (this.isAfterUnaryOperator(nodeRef.node) && this.read(nodeRef.to, nodeRef.to + 1) !== "-") ||
      isBetweenLengthAndOperator(nodeRef);
    this.mark(annotations, tightInline || tightUnary ? "extra" : "separator", nodeRef.from, nodeRef.to);
  }

  private markExtraWhitespace(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    if (this.keepsAsWritten(nodeRef)) return;
    const next = this.nodeAt(nodeRef.to);
    const spacesNext =
      next !== null && (spacesArm(nodeRef.node, next, this.readText) || opensTag(next, nodeRef.to) || this.partsArmValues(nodeRef, next));
    const kind: FormatType =
      spacesNext || isSpacedBraceEdge(nodeRef.node, this.readText) || precedesKeywordBraceBody(nodeRef.node)
        ? "keyword_separator"
        : "extra";
    this.mark(annotations, kind, nodeRef.from, nodeRef.to);
  }

  private markTopLevelAndStructural(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): boolean {
    if (nodeRef.name === "FrontMatter_begin") {
      this.mark(annotations, "frontmatter_begin", nodeRef.from, nodeRef.to);
      return true;
    }
    if (nodeRef.name === "SceneKeyword") {
      this.mark(annotations, "scene_begin", nodeRef.from, nodeRef.to);
      return true;
    }
    if (
      nodeRef.name === "LuauFunctionDefinition" ||
      nodeRef.name === "LuauFunctionTypeDeclaration" ||
      nodeRef.name === "LuauDefine" ||
      nodeRef.name === "LuauLayout" ||
      nodeRef.name === "LuauComponent"
    ) {
      if (isTopLevelNode(nodeRef.node)) this.mark(annotations, "top_level_begin", nodeRef.from);
      return false;
    }
    return false;
  }

  private markStoryAndWhitespace(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): void {
    if (nodeRef.name === "ChoiceMark") {
      this.mark(annotations, "choice_mark", nodeRef.from, nodeRef.to);
      return;
    }
    if (isExplicitRuleName(nodeRef.name, "Tag") && nodeRef.from === this.getLineAt(nodeRef.from).from) {
      this.mark(annotations, "sol_comment", nodeRef.from, nodeRef.to);
      return;
    }
    if (nodeRef.name === "Divert") {
      if (!getDescendent("TunnelMark", nodeRef.node)) this.mark(annotations, "eol_divert", nodeRef.from, nodeRef.to);
      return;
    }
    if (nodeRef.name === "RequiredWhitespace" || nodeRef.name === "OptionalWhitespace") {
      this.markRequiredOrOptionalWhitespace(annotations, nodeRef);
      return;
    }
    if (nodeRef.name === "ExtraWhitespace") {
      this.markExtraWhitespace(annotations, nodeRef);
      return;
    }
    if (nodeRef.name === "Newline") {
      this.mark(annotations, "newline", nodeRef.from, nodeRef.to);
      const nextLine = this.getLineAt(nodeRef.to);
      if (this.processedLineFrom < nextLine.from) {
        this.processedLineFrom = nextLine.from;
        const currentIndentation = nextLine.text.match(INDENT_REGEX)?.[0] || "";
        this.mark(annotations, "indent", nodeRef.to, nodeRef.to + currentIndentation.length);
      }
    }
  }

  override enter(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<FormatType>>[] {
    this.markLineStartIndent(annotations, nodeRef);
    if (this.handleWhitespaceBoundary(annotations, nodeRef)) return annotations;
    if (this.markTopLevelAndStructural(annotations, nodeRef)) return annotations;
    this.markLogicalOperatorSpacing(annotations, nodeRef);
    this.markSpacedPunctuationOperator(annotations, nodeRef);
    this.markKeywordSpacing(annotations, nodeRef);
    this.markArmSpacing(annotations, nodeRef);
    this.markTableAndBraceSpacing(annotations, nodeRef);
    this.markStoryAndWhitespace(annotations, nodeRef);
    return annotations;
  }

  override leave(
    annotations: Range<SparkdownAnnotation<FormatType>>[],
    nodeRef: SyntaxNodeRef,
  ): Range<SparkdownAnnotation<FormatType>>[] {
    if (nodeRef.name === "FrontMatter") {
      annotations.push(
        SparkdownAnnotation.mark<FormatType>("frontmatter_end").range(
          nodeRef.to,
          nodeRef.to,
        ),
      );
      return annotations;
    }
    return annotations;
  }
}
