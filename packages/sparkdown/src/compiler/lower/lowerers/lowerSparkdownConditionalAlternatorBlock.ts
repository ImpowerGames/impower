import type { SyntaxNode } from "@lezer/common";
import { nodeNameSet } from "../../syntax/ruleNames";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { Conditional } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/Conditional";
import { ConditionalSingleBranch } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Conditional/ConditionalSingleBranch";
import { NullExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NullExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import type { CompiledBlock, InkDiagnostic } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { LowerContext } from "../context";
import { containerValueNodes } from "../../syntax/luauTreeHelpers";
import { lowerExpressionFromNodes } from "../expression/lowerExpression";
import {
  lowerAlternatorPartValue,
  lowerReadArms,
  lowerStoryArms,
  oneLineValueNeedsBrackets,
  readDisplayAlternator,
  reportAlternatorHead,
  tokenAfter,
  type AlternatorArm,
  type ReadAlternator,
} from "../display/alternators";
import { AstExprSparkdownConditionalAlternator } from "../../typecheck/luau/Ast";
import type { AlternatorValue } from "../../typecheck/bridge/readLuauAst";
import { isOneLineStorySet, STORY_CONDITIONAL_HEAD, STORY_SETS, storyArmsContent } from "../../syntax/alternators";
import { findChildByName } from "../../syntax/cstTraversal";
import { isTrivia } from "../../syntax/luauTreeHelpers";
import { recordAlternatorSource } from "../memo/statementShape";
import { statementSource } from "../weave/debugMetadata";
import { wrapInWeave } from "../weave/blockWrappers";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import messages from "./lowerSparkdownConditionalAlternatorBlock.diagnostics.ts";

const NOT_A_LINE = nodeNameSet([
  "LuauConditionalAlternatorCondition",
  "Newline",
  "Whitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "ExtraWhitespace",
  "TrailingWhitespace",
  "SparkdownLineComment",
  "SparkdownInlineComment",
  "SparkdownBlockComment",
  "LuauComment",
  "LuauLineComment",
  "LuauDocLineComment",
  "LuauBlockComment",
]);

function headValueNodes(node: SyntaxNode): SyntaxNode[] {
  const content = findChildByName(node, `${node.name}_content`);
  const head = content ? findChildByName(content, STORY_CONDITIONAL_HEAD) : null;
  const headContent = head ? findChildByName(head, `${STORY_CONDITIONAL_HEAD}_content`) : null;
  const nodes: SyntaxNode[] = [];
  for (let child = headContent?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === "LuauConditionalAlternatorCondition") nodes.push(...containerValueNodes(child));
    else if (!isTrivia(child)) nodes.push(child);
  }
  return nodes;
}

function firstLineEnd(node: SyntaxNode, arm: AlternatorArm, ctx: LowerContext): number {
  const cursor = node.cursor();
  cursor.moveTo(arm.from, 1);
  let end = arm.from;
  do {
    if (cursor.from >= arm.to || (cursor.name === "Newline" && cursor.from >= arm.from)) break;
    if (!cursor.node.firstChild && !isTrivia(cursor.node)) end = Math.max(end, cursor.to);
  } while (cursor.next());
  return arm.from + ctx.read(arm.from, end).trimEnd().length;
}

function collectAlternatorDiagnostics(
  node: SyntaxNode,
  content: SyntaxNode | null,
  keywordNode: SyntaxNode | null,
  condNode: SyntaxNode | null,
  condNodes: readonly SyntaxNode[],
  arms: readonly AlternatorArm[],
  opts: { name: string; hasValue: boolean; valued: boolean; ctx: LowerContext },
): InkDiagnostic[] {
  const { name, hasValue, valued, ctx } = opts;
  const diagnostics: InkDiagnostic[] = [];
  if (!hasValue && arms.length > 0) {
    diagnostics.push({
      report: report(messages["alternator-without-value"], { alternator: name }),
      source: statementSource(keywordNode ?? node, ctx),
    });
  }
  if (node.name === "LuauSparkdownConditionalAlternatorBlock") {
    for (
      let child = content?.firstChild ?? null;
      child && child.name !== "LuauAlternatorSeparator";
      child = child.nextSibling
    ) {
      if (NOT_A_LINE.has(child.name)) continue;
      diagnostics.push({
        report: report(messages["line-outside-arms"], { alternator: name }),
        source: statementSource(child, ctx),
      });
    }
  }
  if (name === "match") {
    for (const arm of arms) {
      if (arm.key !== null) continue;
      diagnostics.push({
        report: report(messages["unnamed-match-option"]),
        source: statementSource({ from: arm.from, to: firstLineEnd(node, arm, ctx) }, ctx),
      });
    }
  }
  if (arms.length === 0 && diagnostics.length === 0) {
    diagnostics.push({
      report: report(messages["alternator-without-options"], { alternator: name }),
      source: statementSource(keywordNode ?? node, ctx),
    });
  }
  if (!valued && condNode && isOneLineStorySet(node) && oneLineValueNeedsBrackets(condNodes)) {
    diagnostics.push({
      report: report(messages["unbracketed-alternator-value"], { alternator: name }),
      source: statementSource(condNode, ctx),
    });
  }
  return diagnostics;
}

function buildAlternatorBranches(
  arms: readonly Pick<AlternatorArm, "key" | "body">[],
  keyword: string,
  valued: boolean,
): ConditionalSingleBranch[] {
  const normalized =
    keyword === "plural" &&
    arms.length === 2 &&
    arms.every((a) => a.key === null)
      ? [
          { key: { word: "one" }, body: arms[0]!.body },
          { key: null, body: arms[1]!.body },
        ]
      : arms;

  const branches = normalized.map((arm) => {
    const branch = new ConditionalSingleBranch(
      arm.body.length > 0 ? arm.body : null,
    );
    if (arm.key !== null) {
      if (keyword === "match" && "word" in arm.key && arm.key.word === "other") {
        branch.isElse = true;
      } else {
        branch.ownExpression =
          "word" in arm.key ? new StringExpression([new Text(arm.key.word)]) : arm.key.lowerValue();
        branch.isUnread = branch.ownExpression === null;
      }
    } else if (keyword === "plural") {
      branch.isElse = true;
    }
    branch.matchingEquality = true;
    branch.isInline = true;
    return branch;
  });

  if (valued && !branches.some((branch) => branch.isElse)) {
    const nil = new ConditionalSingleBranch([new NullExpression()]);
    nil.isElse = true;
    nil.matchingEquality = true;
    nil.isInline = true;
    branches.push(nil);
  }
  return branches;
}

function conditionOf({ expr }: ReadAlternator): AlternatorValue | undefined {
  return expr instanceof AstExprSparkdownConditionalAlternator ? expr.condition : undefined;
}

export function lowerSparkdownConditionalAlternatorBlock(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
  read: ReadAlternator | undefined = readDisplayAlternator(nodeRef.node, ctx),
): CompiledBlock {
  const prefix = nodeRef.node.name;
  const begin = findChildByName(nodeRef.node, `${prefix}_begin`);
  const keywordNode = begin ? getDescendent("LuauControlKeyword", begin) : null;
  const keyword = keywordNode
    ? ctx.read(keywordNode.from, keywordNode.to).trim()
    : "";

  const condNode = getDescendent("LuauConditionalAlternatorCondition", nodeRef.node);
  const valued = !!read?.valued;
  if (read && !valued) reportAlternatorHead(read.expr, ctx);
  const condNodes =
    prefix === "LuauSparkdownConditionalAlternatorBlock"
      ? headValueNodes(nodeRef.node)
      : condNode
        ? containerValueNodes(condNode)
        : [];
  const condition = read && conditionOf(read);
  let condExpr = read
    ? condition
      ? lowerAlternatorPartValue(condition, ctx)
      : null
    : condNodes.length > 0
      ? lowerExpressionFromNodes(condNodes, ctx, "expression", tokenAfter(condNodes, ctx))
      : null;

  const content = STORY_SETS.has(prefix)
    ? storyArmsContent(nodeRef.node)
    : findChildByName(nodeRef.node, `${prefix}_content`);
  const arms = read ? lowerReadArms(read, ctx, keyword === "match") : lowerStoryArms(content, ctx, keyword === "match");
  if (keyword === "plural" && condExpr) {
    const counts = arms.flatMap(({ key }) => {
      const count = key && "lowerValue" in key && key.isNumber ? key.lowerValue() : null;
      return count ? [count] : [];
    });
    condExpr = new FunctionCall(new Identifier("plural.category"), [condExpr, ...counts]);
  }
  const diagnostics = collectAlternatorDiagnostics(
    nodeRef.node,
    content,
    keywordNode ?? null,
    condNode ?? null,
    condNodes,
    arms,
    { name: keyword || "match", hasValue: read ? !!condition : condNodes.length > 0, valued, ctx },
  );
  const branches = buildAlternatorBranches(arms, keyword, valued);
  const conditional = new Conditional(condExpr ?? new NullExpression(), branches);
  recordAlternatorSource(ctx, conditional, nodeRef.node);
  const block = wrapInWeave([conditional]);
  if (diagnostics.length > 0) {
    block.diagnostics = [...(block.diagnostics ?? []), ...diagnostics];
  }
  return block;
}
