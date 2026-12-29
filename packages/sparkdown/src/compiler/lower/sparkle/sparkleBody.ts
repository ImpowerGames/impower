import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import type { Reported } from "../../types/diagnosticTypes";
import { ErrorType } from "../../types/Error";
import { firstDescendant } from "../../syntax/cstTraversal";
import { isSyntaxTrivia, lineBreakValues } from "../../syntax/luauTreeHelpers";
import { recordDroppedEntries, type DroppedEntry } from "../../syntax/layoutStreams";
import { isBuiltInLineKind, TEMPLATE_TAG } from "../../syntax/contentKinds";
import { isTemplated, TEMPLATED_TAGS } from "../../syntax/layoutTree";
import { isSparkleClosureAttribute, sparkleAttributeName, sparkleClosureAttributeEnd } from "../../syntax/braceBlocks";
import { isExplicitRuleName, nodeNameSet } from "../../syntax/ruleNames";
import { locateProp } from "../../syntax/styleSyntax";
import { misplacedSwap, SWAP } from "../../syntax/swapProp";
import type {
  Binding,
  BodyNode,
  ElementNode,
  ForNode,
  IfNode,
  MatchNode,
} from "../../types/sparkleTypes";
import type { LowerContext } from "../context";
import { makeSource } from "../weave/debugMetadata";
import {
  sparkleBlockContent,
  sparkleBlockEntries,
  sparkleElementParts,
  sparklePartNodes,
} from "./sparkleBlockEntries";
import { readSlotList } from "./slotList";
import { joinSparkleContinuations } from "./sparkleContinuations";
import {
  bindingSpan,
  childrenByName,
  lowerBinding,
  lowerBindingFromNodes,
  partClasses,
  partClassNodes,
  readComponentArgs,
  readParts,
} from "./sparkleExpressions";

function buildBodyEntries(content: SyntaxNode | null, ctx: LowerContext): BodyNode[] {
  if (!content) return [];
  const children: BodyNode[] = [];
  const walk = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauSparkleBraceBody") children.push(...buildBracedEntries(child, ctx));
      else walk(child);
    }
  };
  walk(content);
  return children;
}

function isContinuation(entry: SyntaxNode, ctx: LowerContext): boolean {
  return (
    entry.name === "LuauSparkleElementContinuation" ||
    !!ctx.sparkleJoins?.joined.has(entry.from)
  );
}

function continuationPartNodes(key: number, ctx: LowerContext): SyntaxNode[] {
  return (ctx.sparkleJoins?.continuations.get(key) ?? []).flatMap((line) =>
    sparklePartNodes(line),
  );
}

function buildBracedEntries(container: SyntaxNode, ctx: LowerContext): BodyNode[] {
  const children: BodyNode[] = [];
  const owner = ctx.sparkleTemplateOwner;
  for (const entry of sparkleBlockEntries(container)) {
    if (isContinuation(entry, ctx)) continue;
    if (entry.name === "LuauSparkleElement") {
      const element = buildBracedElement(entry, ctx);
      const name = sparkleElementParts(entry).name;
      if (element.kind === "element" && element.tag === TEMPLATE_TAG && name) {
        if (!owner) {
          warnAt(name.from, name.to, TEMPLATE_OUTSIDE, ctx);
          continue;
        }
        locateProp(element, bindingSpan(name.from, name.to, ctx));
        const parts = [...sparklePartNodes(entry), ...continuationPartNodes(entry.from, ctx)];
        const kinds = partClassNodes(parts).filter((word) => isBuiltInLineKind(ctx.read(word.from, word.to)));
        if (kinds.length > 0) {
          locateProp(element.classes, bindingSpan(kinds[0]!.from, kinds.at(-1)!.to, ctx));
        }
      }
      children.push(element);
    } else if (entry.name !== "LuauSparkleElementBlock") {
      children.push(buildControl(entry, ctx));
    }
  }
  return children;
}

function buildBracedElement(node: SyntaxNode, ctx: LowerContext): BodyNode {
  const { name, slotName, args, block, list } = sparkleElementParts(node);
  const tag = name ? ctx.read(name.from, name.to).trim() : "";
  const parts = [...sparklePartNodes(node), ...continuationPartNodes(node.from, ctx)];
  const written = block ?? ctx.sparkleJoins?.blocks.get(node.from);
  const blockContent = written ? sparkleBlockContent(written) : null;
  const buildBlockEntries = () => {
    const owner = ctx.sparkleTemplateOwner;
    ctx.sparkleTemplateOwner = TEMPLATED_TAGS.has(tag) ? tag : undefined;
    try {
      return blockContent ? buildBracedEntries(blockContent, ctx) : [];
    } finally {
      ctx.sparkleTemplateOwner = owner;
    }
  };
  const named = slotName ? { name: ctx.read(slotName.from, slotName.to) } : {};
  if (tag === "slot") {
    const takes = ctx.sparkleSlots?.kind === "layout" ? LAYOUT_SLOT_TAKES : SLOT_HEAD_TAKES.slot;
    reportSlotHeadParts("slot", takes, args, parts, ctx);
    if (written) warnAt(written.from, written.to, `${takes}, so this block is ignored.`, ctx);
    return { kind: "slot", ...named, ...readSlotList({ word: name!, name: slotName, list }, ctx) };
  }
  if (tag === "fill") {
    reportSlotHeadParts("fill", SLOT_HEAD_TAKES.fill, args, parts, ctx);
    return { kind: "fill", ...named, children: buildBlockEntries() };
  }
  const read = readParts(parts, ctx);
  if (TEMPLATED_TAGS.has(tag)) {
    const sub = buildBlockEntries();
    if (read.content && name) {
      warnAt(name.from, name.to, TEXT_IGNORED[tag]!, ctx);
    }
    for (const word of blockContent ? streamIgnoredEntries(blockContent, ctx) : []) {
      warnAt(word.from, word.to, entryIgnored(tag, word.text), ctx);
    }
    for (const prop of blockContent && tag === "stream" ? streamClearProps(blockContent, ctx) : []) {
      warnAt(prop.from, sparkleClosureAttributeEnd(prop), STREAM_CLEAR_IGNORED, ctx);
    }
    return recordDroppedEntries(
      {
        kind: "element",
        tag,
        classes: read.classes,
        props: read.props,
        events: read.events,
        children: [],
        templates: sub.filter(
          (child): child is ElementNode =>
            child.kind === "element" && child.tag === TEMPLATE_TAG && !isTemplated(child),
        ),
      },
      blockContent ? nonTemplateEntries(blockContent, ctx) : [],
    );
  }
  const element: ElementNode = {
    kind: "element",
    tag,
    classes: read.classes,
    ...(read.content ? { content: read.content } : {}),
    props: read.props,
    events: read.events,
    ...(args ? { params: readComponentArgs(args, ctx) } : {}),
    children: [],
  };
  element.children = buildBlockEntries();
  if (name && isBuiltInLineKind(tag)) {
    locateProp(element, bindingSpan(name.from, name.to, ctx));
  }
  return element;
}

const SLOT_HEAD_TAKES = {
  slot: "A `slot` takes a name and nothing else, as in `slot footer`",
  fill: "A `fill` takes a name and its `{ … }` block and nothing else, as in `fill footer { … }`",
};

const LAYOUT_SLOT_TAKES = "A `slot` in a layout takes its list and nothing else, as in `slot { home | settings }`";

const HEAD_PART_LABELS: Readonly<Record<string, string>> = {
  LuauSparkleElementClass: "class",
  LuauSparklePropAttribute: "prop",
  LuauSparklePropClosureAttribute: "prop",
  LuauSparklePropParenAttribute: "prop",
  LuauSparkleEventAttribute: "event",
  LuauSparkleEventClosureAttribute: "event",
  LuauSparkleEventParenAttribute: "event",
  LuauElementContentStringInterpolated: "text",
  LuauElementContentStringPlain: "text",
  LuauElementContentStringSingleQuoted: "text",
};

function reportSlotHeadParts(
  tag: "slot" | "fill",
  takes: string,
  args: SyntaxNode | null,
  parts: SyntaxNode[],
  ctx: LowerContext,
): void {
  const report = (part: SyntaxNode, label: string) => {
    const to = sparkleClosureAttributeEnd(part);
    const written = ctx.read(part.from, to);
    const from = part.from + written.length - written.trimStart().length;
    const name = label === "prop" ? sparkleAttributeName(part) : null;
    const swaps = tag === "slot" && !!name && ctx.read(name.from, name.to).trim() === SWAP;
    const end = from + written.trim().length;
    if (swaps) ctx.diagnostics?.push({ report: misplacedSwap(), source: makeSource(from, end, ctx) });
    else warnAt(from, end, `${takes}, so this ${label} is ignored.`, ctx);
  };
  const walk = (part: SyntaxNode) => {
    const label = HEAD_PART_LABELS[part.name];
    if (label) {
      report(part, label);
      return;
    }
    for (let child = part.firstChild; child; child = child.nextSibling) walk(child);
  };
  if (args) report(args, "list of values");
  parts.forEach(walk);
}

const TEXT_IGNORED: Readonly<Record<string, string>> = {
  stream: "A stream shows the lines that go to it, so text written on the stream itself is ignored.",
  cast: "A cast shows the pictures and names that go to it, so text written on the cast itself is ignored.",
};

const entryIgnored = (tag: string, word: string) =>
  `A ${tag} makes its entries from the \`template\` elements written directly inside it, so this \`${word}\` is ignored.`;

const TEMPLATE_OUTSIDE =
  "A `template` makes entries only when it is written directly inside a `stream` or a `cast`, so this one is ignored.";

const STREAM_CLEAR_IGNORED =
  "A stream entry keeps its content for as long as the entry stays, so `#clear` has no effect inside a stream.";

const STREAM_CLEAR_PROP = nodeNameSet([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
]);

function streamClearProps(container: SyntaxNode, ctx: LowerContext): SyntaxNode[] {
  const found: SyntaxNode[] = [];
  const walk = (n: SyntaxNode) => {
    if (STREAM_CLEAR_PROP.has(n.name)) {
      const name = sparkleAttributeName(n);
      if (name && ctx.read(name.from, name.to) === "clear") found.push(n);
      if (!isSparkleClosureAttribute(n.name)) return;
    }
    if (n.name === "LuauSparkleElement") {
      const name = sparkleElementParts(n).name;
      if (name && TEMPLATED_TAGS.has(ctx.read(name.from, name.to).trim())) return;
    }
    for (let c = n.firstChild; c; c = c.nextSibling) walk(c);
  };
  walk(container);
  return found;
}

function nonTemplateEntries(container: SyntaxNode, ctx: LowerContext): DroppedEntry[] {
  const found: DroppedEntry[] = [];
  for (const entry of sparkleBlockEntries(container)) {
    if (isContinuation(entry, ctx) || entry.name !== "LuauSparkleElement") continue;
    const name = sparkleElementParts(entry).name;
    const tag = name ? ctx.read(name.from, name.to).trim() : "";
    if (!name || !tag || tag === TEMPLATE_TAG || tag === "slot" || tag === "fill" || TEMPLATED_TAGS.has(tag)) {
      continue;
    }
    const head = [tag, ...partClasses(sparklePartNodes(entry), ctx)].join(".");
    found.push(locateProp({ tag, head }, bindingSpan(name.from, name.to, ctx)));
  }
  return found;
}

const STREAM_KEPT_ENTRIES = nodeNameSet(["LuauSparkleElementBlock"]);

function streamIgnoredEntries(
  container: SyntaxNode,
  ctx: LowerContext,
): { from: number; to: number; text: string }[] {
  const ignored: { from: number; to: number; text: string }[] = [];
  for (const entry of sparkleBlockEntries(container)) {
    if (isContinuation(entry, ctx) || STREAM_KEPT_ENTRIES.has(entry.name)) continue;
    if (entry.name === "LuauSparkleElement") {
      const name = sparkleElementParts(entry).name;
      const tag = name ? ctx.read(name.from, name.to).trim() : "";
      if (name && (tag === "slot" || tag === "fill" || TEMPLATED_TAGS.has(tag))) {
        ignored.push({ from: name.from, to: name.to, text: tag });
      }
      continue;
    }
    let keyword = entry.firstChild;
    while (keyword?.firstChild) keyword = keyword.firstChild;
    const at = keyword ?? entry;
    ignored.push({ from: at.from, to: at.to, text: ctx.read(at.from, at.to).trim() });
  }
  return ignored;
}

export function warnAt(from: number, to: number, worded: Reported | string, ctx: LowerContext): void {
  const source = makeSource(from, to, ctx);
  ctx.diagnostics?.push(
    typeof worded === "string" ? { message: worded, severity: ErrorType.Warning, source } : { report: worded, source },
  );
}

const IF_CONTENT = nodeNameSet(["LuauSparkleBlockIf_content"]);
const ELSEIF_CLAUSE = nodeNameSet(["LuauSparkleBlockElseif"]);
const ELSEIF_CONTENT = nodeNameSet(["LuauSparkleBlockElseif_content"]);
const ELSE_CLAUSE = nodeNameSet(["LuauSparkleBlockElse"]);
const ELSE_CONTENT = nodeNameSet(["LuauSparkleBlockElse_content"]);
const FOR_CONTENT = nodeNameSet(["LuauSparkleBlockFor_content"]);
const MATCH_CONTENT = nodeNameSet(["LuauSparkleBlockMatch_content"]);
const CASE_CLAUSE = nodeNameSet(["LuauSparkleBlockCase"]);
const CASE_CONTENT = nodeNameSet(["LuauSparkleBlockCase_content"]);

function buildBranchChildren(content: SyntaxNode | null, ctx: LowerContext): BodyNode[] {
  return content ? buildBracedEntries(content, ctx) : [];
}

const IF_CONDITION = nodeNameSet(["LuauIfBlockCondition"]);
const IF_CONDITION_CONTENT = nodeNameSet(["LuauIfBlockCondition_content"]);
const ELSEIF_CONDITION_CONTENT = nodeNameSet(["LuauElseifBlockCondition_content"]);

function lowerCondition(
  conditionNode: SyntaxNode,
  contentNames: Set<string>,
  ctx: LowerContext,
): Binding {
  return lowerBinding(firstDescendant(conditionNode, contentNames) ?? conditionNode, ctx);
}

function buildControl(node: SyntaxNode, ctx: LowerContext): BodyNode {
  if (node.name === "LuauSparkleBlockFor") return buildForNode(node, ctx);
  if (node.name === "LuauSparkleBlockMatch") return buildMatchNode(node, ctx);
  return buildIfNode(node, ctx);
}

const MATCH_CONDITION_CONTENT = nodeNameSet(["LuauSparkleMatchCondition_content"]);
const CASE_VALUE_CONTENT = nodeNameSet(["LuauSparkleCaseValue_content"]);

function buildMatchNode(matchBlock: SyntaxNode, ctx: LowerContext): MatchNode {
  const content = firstDescendant(matchBlock, MATCH_CONTENT);
  const cases: MatchNode["cases"] = [];
  let elseChildren: BodyNode[] | undefined;
  let exprBinding: Binding | undefined;
  if (content) {
    const condNode = firstDescendant(content, nodeNameSet(["LuauSparkleMatchCondition"]));
    if (condNode) {
      exprBinding = lowerCondition(condNode, MATCH_CONDITION_CONTENT, ctx);
    }
    for (const clause of childrenByName(content, CASE_CLAUSE)) {
      const valueNode = firstDescendant(clause, nodeNameSet(["LuauSparkleCaseValue"]));
      const clauseContent = firstDescendant(clause, CASE_CONTENT);
      if (valueNode) {
        cases.push({
          value: lowerCondition(valueNode, CASE_VALUE_CONTENT, ctx),
          children: buildBranchChildren(clauseContent, ctx),
        });
      }
    }
    const elseBlock = childrenByName(content, ELSE_CLAUSE)[0];
    if (elseBlock) {
      const elseContent = firstDescendant(elseBlock, ELSE_CONTENT);
      elseChildren = buildBranchChildren(elseContent, ctx);
    }
  }
  const node: MatchNode = {
    kind: "match",
    expr: exprBinding ?? { exprId: "", source: "", span: { line: 0, from: 0, to: 0 } },
    cases,
  };
  if (elseChildren) node.else = elseChildren;
  return node;
}

const WS_NODE_NAMES = nodeNameSet([
  "ExtraWhitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "LuauLoopHeaderLineBreakWhitespace",
  "Newline",
]);

function buildForNode(forBlock: SyntaxNode, ctx: LowerContext): ForNode {
  const content = firstDescendant(forBlock, FOR_CONTENT);
  const condContent = content
    ? firstDescendant(content, nodeNameSet(["LuauForCondition_content"]))
    : null;
  let bindings: string[] = [];
  let each: Binding | undefined;
  let numeric: ForNode["numeric"] | undefined;
  if (condContent) {
    const inKw = firstDescendant(condContent, nodeNameSet(["LuauInKeyword"]));
    if (inKw) {
      bindings = collectForLoopTargetNames(condContent, ctx);
      const iterableNodes: SyntaxNode[] = [];
      let c = condContent.firstChild;
      while (c) {
        if (c.from >= inKw.to && !WS_NODE_NAMES.has(c.name)) iterableNodes.push(c);
        c = c.nextSibling;
      }
      if (iterableNodes.length > 0) each = lowerBindingFromNodes(iterableNodes, ctx);
    } else {
      const parsed = parseNumericForHeader(condContent, ctx);
      if (parsed) {
        bindings = [parsed.loopVar];
        numeric = parsed.numeric;
      }
    }
  }
  const elseBlock = content ? childrenByName(content, ELSE_CLAUSE)[0] : undefined;
  ctx.sparkleLoopVars ??= [];
  const restoreLen = ctx.sparkleLoopVars.length;
  ctx.sparkleLoopVars.push(...bindings);
  const children = buildBranchChildren(content, ctx);
  ctx.sparkleLoopVars.length = restoreLen;
  const forNode: ForNode = {
    kind: "for",
    bindings,
    ...(each ? { each } : {}),
    ...(numeric ? { numeric } : {}),
    children,
  };
  if (elseBlock) {
    const elseContent = firstDescendant(elseBlock, ELSE_CONTENT);
    forNode.else = buildBranchChildren(elseContent, ctx);
  }
  return forNode;
}

function parseNumericForHeader(
  condContent: SyntaxNode,
  ctx: LowerContext,
): { loopVar: string; numeric: NonNullable<ForNode["numeric"]> } | null {
  const asn = firstDescendant(condContent, nodeNameSet(["LuauAssignmentOperation"]));
  if (!asn) return null;
  const loopVar = collectForLoopTargetNames(condContent, ctx)[0];
  if (!loopVar) return null;
  const asnContent = firstDescendant(asn, nodeNameSet(["LuauAssignmentOperation_content"]));
  const fromNodes: SyntaxNode[] = [];
  let cc = asnContent?.firstChild ?? null;
  while (cc) {
    if (cc.name === "LuauAssignmentLineBreak") {
      fromNodes.push(...lineBreakValues(cc).filter((value) => !isSyntaxTrivia(value)));
    } else if (cc.name !== "LuauAssignmentOperator" && !WS_NODE_NAMES.has(cc.name)) {
      fromNodes.push(cc);
    }
    cc = cc.nextSibling;
  }
  const groups: SyntaxNode[][] = [];
  let cur: SyntaxNode[] = [];
  let c = condContent.firstChild;
  while (c) {
    if (c.from >= asn.to && !WS_NODE_NAMES.has(c.name)) {
      if (c.name === "LuauCommaSeparator") {
        groups.push(cur);
        cur = [];
      } else {
        cur.push(c);
      }
    }
    c = c.nextSibling;
  }
  groups.push(cur);
  fromNodes.push(...groups[0]!);
  const toNodes = groups[1];
  const stepNodes = groups[2];
  if (fromNodes.length === 0 || !toNodes || toNodes.length === 0) return null;
  return {
    loopVar,
    numeric: {
      from: lowerBindingFromNodes(fromNodes, ctx),
      to: lowerBindingFromNodes(toNodes, ctx),
      ...(stepNodes && stepNodes.length > 0
        ? { step: lowerBindingFromNodes(stepNodes, ctx) }
        : {}),
    },
  };
}

function buildIfNode(ifBlock: SyntaxNode, ctx: LowerContext): IfNode {
  const ifContent = firstDescendant(ifBlock, IF_CONTENT);
  const branches: IfNode["branches"] = [];
  if (ifContent) {
    const ifCond = firstDescendant(ifContent, IF_CONDITION);
    if (ifCond) {
      branches.push({
        condition: lowerCondition(ifCond, IF_CONDITION_CONTENT, ctx),
        children: buildBranchChildren(ifContent, ctx),
      });
    }
    for (const elseif of childrenByName(ifContent, ELSEIF_CLAUSE)) {
      const elseifContent = firstDescendant(elseif, ELSEIF_CONTENT);
      const cond = firstDescendant(elseif, nodeNameSet(["LuauElseifBlockCondition"]));
      if (cond) {
        branches.push({
          condition: lowerCondition(cond, ELSEIF_CONDITION_CONTENT, ctx),
          children: buildBranchChildren(elseifContent, ctx),
        });
      }
    }
    const elseBlock = childrenByName(ifContent, ELSE_CLAUSE)[0];
    if (elseBlock) {
      const elseContent = firstDescendant(elseBlock, ELSE_CONTENT);
      return { kind: "if", branches, else: buildBranchChildren(elseContent, ctx) };
    }
  }
  return { kind: "if", branches };
}

export function buildSparkleBody(
  contentNode: SyntaxNode | null,
  ctx: LowerContext,
): BodyNode[] {
  const prevJoins = ctx.sparkleJoins;
  ctx.sparkleJoins = joinSparkleContinuations(contentNode);
  const prevStamp = ctx.stampExpressionSpans;
  ctx.stampExpressionSpans = true;
  try {
    return buildBodyEntries(contentNode, ctx);
  } finally {
    ctx.stampExpressionSpans = prevStamp;
    ctx.sparkleJoins = prevJoins;
  }
}

function collectForLoopTargetNames(condContent: SyntaxNode, ctx: LowerContext): string[] {
  const names: string[] = [];
  for (let child = condContent.firstChild; child; child = child.nextSibling) {
    if (
      isExplicitRuleName(child.name, "LuauAssignmentOperation") ||
      child.name === "LuauInKeyword"
    ) {
      break;
    }
    if (isExplicitRuleName(child.name, "LuauAccessPath")) {
      const nameNode = getDescendent("LuauVariableName", child);
      if (nameNode) names.push(ctx.read(nameNode.from, nameNode.to));
    }
  }
  return names;
}
