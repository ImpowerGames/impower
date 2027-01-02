import { Tree, TreeBuffer, type NodeSet, type SyntaxNode } from "@lezer/common";
import {
  AstExpr,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexName,
  AstExprSparkdownCallShorthand,
  AstExprTable,
  AstExprTypeAssertion,
  AstStatBlock,
  AstStatLocalFunction,
  AstTypeTable,
  TableItemKind,
  visitAst,
  type AstNode,
} from "../typecheck/luau/Ast";
import type { Location } from "../typecheck/luau/Location";
import { FLOW_HEADERS, NEUTRAL, OPTION_HOLDERS, RESERVED, isFunctionValue, isSparkdownExpression, SPARKDOWN_ONLY } from "../typecheck/bridge/LuauUnitNodes";
import { ERROR_NAME, LineIndex } from "../typecheck/bridge/luauReadTypes";
import { armParts, LuauDocumentCache, readLuauExpression, readLuauMethod, readLuauStatements, type LuauAstUnit, type LuauAstUnits, type ReadOptions, type StoryArm } from "../typecheck/bridge/readLuauAst";
import type { DisplayedReading } from "../typecheck/bridge/luauDocumentCache";
import { chooseOptions, optionBodyEnd } from "../syntax/alternators";
import { endKeywordOf, flowBlockHolding, nodesBeside, topLevelNodes } from "../syntax/cstTraversal";
import { definePropertyNodes, isDefineLineStart, isDefineMember, isDefineMemberContent, isDefineMethodCall, propertyExpressions, readsDefineStatement } from "../syntax/defineSyntax";
import { isLineContinuation, isSyntaxTrivia, isTrivia, lastSignificantLeaf } from "../syntax/luauTreeHelpers";
import { unvaluedTypes } from "../syntax/definitionAnnotations";
import { isExplicitRuleName, isLuauName, nodeNameSet } from "../syntax/ruleNames";
import type { UnreadLines } from "../syntax/unreadLines";
import { readShownParts, shownRange, type ShownRange } from "./shownAlternators";
import { readStoryArms } from "./storyArms";
import { JUMP_NODES, readStoryJumps, type StoryJumps } from "./storyJumps";
import { type UnreadLinesReader, noUnreadLines, readsAfterFieldKey } from "./unreadLines";
import { collectNameFacts, type LuauNameFacts, type NameRange, type NameRoot } from "./luauNames";
import { Offsets, readToEnd, type TopLevelMemberDefinition } from "./luauLintSupport";

const LINTED_NODES = nodeNameSet([
  "LuauLogicalOperator",
  "LuauCompareOperator",
  "LuauTernaryExpression",
  "LuauFunctionDefinition",
  "LuauMethodDefinition",
  "LuauIfBlock",
  "LuauForLoop",
  "LuauSparkdownExplicitIfBlock",
  "LuauSparkdownExplicitLoop",
  "LuauAccessPath",
  "LuauPictureReference",
  "LuauChainedFunctionCall",
  "LuauChainedPropertyAccess",
  "LuauNumericDecimal",
  "LuauNumericHex",
  "LuauNumericBinary",
  "LuauSparkleHandlerClosure",
  "LuauSparkleValueCallee",
]);

const lintNodeTypes = new WeakMap<NodeSet, Uint8Array>();
const CHOOSE_CONTENT = "LuauSparkdownChooseBlock_content";
const DISPLAYED = "LuauInterpolatedStringExpression";
const OPERATION = /^Luau\w*Operation(_content)?$/;
const BEGIN_OR_END = /_(begin|end)(_c\d+)*$/;

export interface OutsideReading {
  expr: AstExpr;
  errors: readonly { location: Location }[];
  statements: boolean;
  method?: boolean;
  shorthandCall?: boolean;
  ignored?: boolean;
}

type ReadStatements = Pick<LuauAstUnit, "statements" | "errors" | "lines">;

export interface DisplayedExpression extends ShownRange {
  expr: AstExpr;
  writtenLater: ReadonlySet<string>;
  line: number;
}

export interface UnfinishedDisplay extends NameRange {
  unfinished: AstExpr;
  members: readonly AstExprIndexName[];
  line: number;
}

export interface DocumentLintFacts {
  arms: StoryArm[];
  outside: OutsideReading[];
  displayed: DisplayedExpression[];
  unfinished: UnfinishedDisplay[];
  defines: SyntaxNode[];
  defineValues: AstExpr[];
  narrativeIfs: Set<number>;
  choices: NameRange[];
  jumps: StoryJumps;
  names: LuauNameFacts;
  roots: NameRoot[];
  uncertainGlobalUses: Set<number>;
  outermostLocals: Set<string>;
  misreadStatements: NameRange[];
  errorLines: NameRange[];
  mentionsUnplaced: (name: string) => boolean;
  mentionsUnplacedVariable: (name: string) => boolean;
  topLevelMembers: TopLevelMemberDefinition[];
  parameterStarts: Set<number>;
}

const documentFactsCache = new WeakMap<Tree, DocumentLintFacts>();

function lintSyntaxNodes(tree: Tree, text: string): SyntaxNode[] {
  const found: { name: string; from: number; to: number }[] = [];
  const flags = (name: string) =>
    (LINTED_NODES.has(name) || name === "LuauIfKeyword" || name === "LuauDefine" || name === CHOOSE_CONTENT || name === DISPLAYED || OPTION_HOLDERS.has(name) || JUMP_NODES.has(name) ? 1 : 0) |
    (name.startsWith("Luau") && name.endsWith("Keyword") ? 2 : 0);
  const eligible = (bits: number, from: number, to: number) => {
    if (bits & 1) return true;
    if (!(bits & 2)) return false;
    const name = text.slice(from, to);
    return isLuauName(name) && !RESERVED.has(name);
  };
  const scan = (part: Tree | TreeBuffer, offset: number): void => {
    if (part instanceof TreeBuffer) {
      const buffer = part.buffer;
      let types = lintNodeTypes.get(part.set);
      if (!types || types.length !== part.set.types.length) {
        types = Uint8Array.from(part.set.types, (type) => flags(type.name));
        lintNodeTypes.set(part.set, types);
      }
      for (let i = 0; i < buffer.length; i += 4) {
        const bits = types[buffer[i]!]!;
        if (!bits) continue;
        const from = offset + buffer[i + 1]!;
        const to = offset + buffer[i + 2]!;
        if (eligible(bits, from, to)) found.push({ name: part.set.types[buffer[i]!]!.name, from, to });
      }
    } else {
      if (eligible(flags(part.type.name), offset, offset + part.length)) found.push({ name: part.type.name, from: offset, to: offset + part.length });
      for (let i = 0; i < part.children.length; i++) scan(part.children[i]!, offset + part.positions[i]!);
    }
  };
  scan(tree, 0);
  return found.map(({ name, from, to }) => {
    let node = tree.resolveInner(from, 1);
    while (node.parent && (node.name !== name || node.from !== from || node.to !== to)) node = node.parent;
    if (node.name !== name || node.from !== from || node.to !== to) throw new Error(`Cannot resolve lint node ${name} at ${from}:${to}`);
    return node;
  });
}

function uncertainNames(nodes: SyntaxNode[], text: string, facts: LuauNameFacts): LuauNameFacts["uncertainNames"] {
  const key = (range: { from: number; to: number }) => `${range.from}:${range.to}`;
  const represented = new Set([...facts.declarations, ...facts.references, ...facts.globals, ...facts.functions].map(key));
  const found: LuauNameFacts["uncertainNames"] = [];
  for (const node of nodes) {
    if (!node.name.startsWith("Luau") || !node.name.endsWith("Keyword") || represented.has(key(node))) continue;
    const name = text.slice(node.from, node.to);
    if (!isLuauName(name) || RESERVED.has(name)) continue;
    found.push({ name, from: node.from, to: node.to, reason: "grammar-keyword" });
    represented.add(key(node));
  }
  return found.sort((a, b) => a.from - b.from || a.to - b.to);
}

function unplacedMention(tree: Tree, text: string, placed: ReadonlySet<number>, definitions: ReadonlySet<number>, misread: boolean, name: string): boolean {
  const word = new RegExp(`(?<![A-Za-z0-9_]|[A-Za-z0-9_]@)${name}(?![A-Za-z0-9_]|@[A-Za-z0-9_])`, "g");
  for (const match of text.matchAll(word)) {
    if (definitions.has(match.index) || (!misread && placed.has(match.index))) continue;
    const node = tree.resolveInner(match.index, 1);
    if (node.name.includes("Comment")) continue;
    if (misread || node.name.startsWith("Luau") || node.name.startsWith("Divert")) return true;
    if (node.name === "Word" && node.parent?.name.startsWith("Luau") && node.parent.name.includes("String")) return true;
  }
  return false;
}

function fieldNames(roots: NameRoot[]): Set<number> {
  const found = new Set<number>();
  for (const { root, offsets } of roots) {
    visitAst(root, {
      visit(node) {
        if (node instanceof AstExprIndexName) {
          let receiver = node.expr;
          while (receiver instanceof AstExprGroup || receiver instanceof AstExprTypeAssertion) receiver = receiver.expr;
          if (!(receiver instanceof AstExprGlobal && receiver.name === "_G")) found.add(offsets.range(node.indexLocation).from); // not a node name
        } else if (node instanceof AstExprTable) {
          for (const item of node.items) if (item.kind === TableItemKind.Record && item.key) found.add(offsets.range(item.key.location).from);
        } else if (node instanceof AstTypeTable) {
          for (const prop of node.props) found.add(offsets.range(prop.location).from);
        }
        return true;
      },
    });
  }
  return found;
}

function isOpaque(node: SyntaxNode): boolean {
  if (SPARKDOWN_ONLY.has(node.name) || isSparkdownExpression(node)) return true;
  return !node.name.startsWith("Luau") && !NEUTRAL.test(node.name);
}

function endsExpression(node: SyntaxNode, text: string): boolean {
  if (isSparkdownExpression(node)) return false;
  if (isOpaque(node) || BEGIN_OR_END.test(node.name)) return true;
  if (/Keyword$|Separator$/.test(node.name) || node.name === "LuauAssignmentOperator") return true;
  return node.name.startsWith("Punctuation") && /[,;]/.test(text.slice(node.from, node.to));
}

function armPartAround(children: readonly SyntaxNode[], node: SyntaxNode): SyntaxNode[] {
  const holds = ({ from, to }: SyntaxNode) => from <= node.from && node.to <= to;
  const at = children.findIndex(holds);
  const isBar = ({ name }: SyntaxNode) => name === "LuauAlternatorSeparator";
  const next = children.findIndex((child, i) => i > at && isBar(child));
  const arm = children.slice(children.findLastIndex((child, i) => i < at && isBar(child)) + 1, next < 0 ? undefined : next);
  const part = armParts(arm.filter((child) => !isTrivia(child)), true).find(({ nodes }) => nodes.some(holds));
  return part && !part.statement ? part.nodes : [node];
}

type LineOf = (pos: number) => number;

function startsDefineLine(node: SyntaxNode, text: string, lineOf: LineOf): boolean {
  if (!isDefineLineStart(node) || isSyntaxTrivia(node)) return false;
  if (isDefineMember(node)) return true;
  let before = node.prevSibling;
  while (before && isSyntaxTrivia(before)) before = before.prevSibling;
  if (before && lineOf((lastSignificantLeaf(before) ?? before).to) === lineOf(node.from)) return false;
  return !isLineContinuation(node) && readsDefineStatement(node, (from, to) => text.slice(from, to));
}

function expressionAround(node: SyntaxNode, text: string, lineOf: LineOf): SyntaxNode[] {
  for (let parent = node.parent; parent && !isOpaque(parent); parent = parent.parent) {
    if (isExplicitRuleName(parent.name, "LuauTable")) {
      node = parent;
      break;
    }
  }
  let part = node;
  let list = node.parent;
  while (list && OPERATION.test(list.name) && !/^Luau(?:SparkdownExplicit)?AssignmentOperation/.test(list.name)) {
    part = list;
    list = list.parent;
  }
  if (!list) return [part];
  const children = nodesBeside(part);
  if (isExplicitRuleName(list.name, "LuauAlternatorArms_content")) return armPartAround(children, part);
  const at = children.findIndex((child) => child.from === part.from && child.to === part.to && child.name === part.name);
  let first = at;
  let last = at;
  while (first > 0 && !startsDefineLine(children[first]!, text, lineOf) && !endsExpression(children[first - 1]!, text)) first--;
  while (last < children.length - 1 && !endsExpression(children[last + 1]!, text) && !startsDefineLine(children[last + 1]!, text, lineOf)) last++;
  while (first < at && NEUTRAL.test(children[first]!.name)) first++;
  while (last > at && NEUTRAL.test(children[last]!.name)) last--;
  return children.slice(first, last + 1);
}

function isExpandedExpressionNode(name: string): boolean {
  return (
    isExplicitRuleName(name, "LuauLogicalOperator") ||
    isExplicitRuleName(name, "LuauCompareOperator") ||
    isExplicitRuleName(name, "LuauAccessPath") ||
    isExplicitRuleName(name, "LuauChainedFunctionCall") ||
    isExplicitRuleName(name, "LuauChainedPropertyAccess") ||
    name === "LuauPictureReference" ||
    name === "LuauSparkleValueCallee" ||
    name.startsWith("LuauNumeric")
  );
}

const OUTSIDE_STATEMENT_NODES = new Set([
  "LuauIfBlock",
  "LuauForLoop",
  "LuauSparkdownExplicitIfBlock",
  "LuauSparkdownExplicitLoop",
]);

function isShorthandCallee([first, ...rest]: SyntaxNode[]): boolean {
  return rest.length === 0 && !!first?.parent && isExplicitRuleName(first.parent.name.replace(/_content$/, ""), "LuauFunctionCallShorthand");
}

const IN_FUNCTIONS = { arms: "besideInFunctions" } as const;
const EVERYWHERE = { arms: "beside" } as const;

function expressionsOutsideUnits(nodes: SyntaxNode[], text: string, units: readonly ReadStatements[], cache: LuauDocumentCache, lineOf: LineOf): OutsideReading[] {
  const key = (node: { name: string; from: number; to: number }) => `${node.from}:${node.to}:${node.name}`;
  const statementNodes = new Set(units.flatMap((unit) => unit.statements.flatMap((source) => source.nodes.map(key))));
  const opaqueAbove = (node: SyntaxNode): SyntaxNode | null | undefined => {
    for (let at = node.parent; at; at = at.parent) {
      if (statementNodes.has(key(at))) return null;
      if (isOpaque(at)) return at;
    }
    return undefined;
  };
  interface Reading {
    from: number;
    to: number;
    context: number;
    read: () => OutsideReading;
  }
  const readings: Reading[] = [];
  for (const node of nodes) {
    if (!LINTED_NODES.has(node.name) || statementNodes.has(key(node))) continue;
    const above = opaqueAbove(node);
    if (above === null) continue;
    const context = above ? above.from : -1;
    const method = isDefineMemberContent(node.parent);
    if (node.name === "LuauMethodDefinition" || (method && node.name === "LuauFunctionDefinition" && !isFunctionValue(node))) {
      if (isDefineMethodCall(node, lineOf)) continue;
      readings.push({ from: node.from, to: node.to, context, read: () => ({ ...readLuauMethod(node, text, cache, IN_FUNCTIONS), statements: false, method }) });
    } else if (node.name === "LuauSparkleHandlerClosure") {
      const content = node.getChild("LuauSparkleHandlerClosure_content");
      if (content) readings.push({ from: node.from, to: node.to, context, read: () => ({ ...readLuauStatements([content], text, cache, IN_FUNCTIONS), statements: true }) });
    } else if (OUTSIDE_STATEMENT_NODES.has(node.name) || (above && isSparkdownExpression(above) && node.name === "LuauFunctionDefinition" && !isFunctionValue(node))) {
      readings.push({ from: node.from, to: node.to, context, read: () => ({ ...readLuauStatements([node], text, cache, IN_FUNCTIONS), statements: true }) });
    } else {
      const parts = isExpandedExpressionNode(node.name) ? expressionAround(node, text, lineOf) : [node];
      readings.push({
        from: parts[0]!.from,
        to: parts[parts.length - 1]!.to,
        context,
        read: () => ({ ...readLuauExpression(parts, text, cache, method ? EVERYWHERE : IN_FUNCTIONS), statements: false, method, shorthandCall: isShorthandCallee(parts) }),
      });
    }
  }
  readings.sort((a, b) => a.from - b.from || b.to - a.to);
  const kept: Reading[] = [];
  for (const reading of readings) {
    const inside = kept.some((outer) => outer.from <= reading.from && reading.to <= outer.to && reading.context <= outer.from);
    if (!inside) kept.push(reading);
  }
  return kept.map((reading) => reading.read());
}

function definesWithLooseCode(nodes: SyntaxNode[], lineOf: LineOf): SyntaxNode[] {
  const found = new Map<number, SyntaxNode>();
  for (const node of nodes) {
    if (!LINTED_NODES.has(node.name)) continue;
    let loose = false;
    for (let at: SyntaxNode | null = node; at; at = at.parent) {
      if (at.name === "LuauDefine") {
        if (loose) found.set(at.from, at);
        loose = false;
      }
      loose ||= isDefineLineStart(at) && at.name !== "LuauDefineBody" && (!isDefineMember(at) || isDefineMethodCall(at, lineOf));
    }
  }
  return [...found.values()];
}

function placeUnreadLines(readings: OutsideReading[], { keys, ignored }: UnreadLines, offsets: Offsets): OutsideReading[] {
  if (keys.length === 0 && ignored.length === 0) return readings;
  const unassigned = new Set(keys);
  return readings.flatMap((reading) => {
    const from = offsets.of(reading.expr.location.begin);
    if (ignored.some((line) => line.from <= from && from < line.to)) return [{ ...reading, ignored: true }];
    return unassigned.has(from) ? readsAfterFieldKey(reading.expr).map((expr) => ({ ...reading, expr })) : [reading];
  });
}

const FUNCTION_NODES = nodeNameSet(["LuauFunctionDefinition", "LuauMethodDefinition", "LuauSparkleHandlerClosure"]);

function isIn(node: SyntaxNode, names: ReadonlySet<string>): boolean {
  for (let at = node.parent; at; at = at.parent) if (names.has(at.name)) return true;
  return false;
}

const isStoryText = (node: SyntaxNode): boolean => node.name === DISPLAYED && !isIn(node, FUNCTION_NODES);

function readDisplayed(content: SyntaxNode, text: string, cache: LuauDocumentCache, starts: number[]): DisplayedReading {
  const parts: SyntaxNode[] = [];
  for (let child = content.firstChild; child; child = child.nextSibling) parts.push(child);
  if (parts.length === 0) return {};
  const read = (options: Pick<ReadOptions, "arms">) => readLuauExpression(parts, text, cache, options, new LineIndex(text, starts));
  const { expr, errors } = read({});
  if (errors.length === 0) return { expr, parts: readShownParts(expr, () => read(EVERYWHERE).expr) };
  const members: AstExprIndexName[] = [];
  visitAst(expr, {
    visit(node) {
      if (node instanceof AstExprFunction) return false;
      if (node instanceof AstExprIndexName && (node.index === ERROR_NAME || (members.length === 0 && node.indexLocation.begin.line > node.opPosition.line))) members.push(node);
      return true;
    },
  });
  return members.length > 0 ? { unfinished: expr, members } : {};
}

function displayedExpressions(nodes: SyntaxNode[], text: string, cache: LuauDocumentCache): Pick<DocumentLintFacts, "displayed" | "unfinished"> {
  const lines = cache.lineIndex(text);
  const kept = new Map<string, DisplayedReading[]>();
  const displayed: DisplayedExpression[] = [];
  const unfinished: UnfinishedDisplay[] = [];
  for (const node of nodes) {
    const content = isStoryText(node) ? node.getChild(`${DISPLAYED}_content`) : null;
    if (!content) continue;
    const line = lines.lineAt(content.from);
    const starts = lines.starts.slice(line, lines.lineAt(content.to) + 1);
    const key = `${content.from - starts[0]!} ${text.slice(content.from, content.to)}`;
    let same = kept.get(key);
    if (!same) kept.set(key, (same = []));
    const reading = cache.displayed.get(key)?.[same.length] ?? readDisplayed(content, text, cache, starts);
    same.push(reading);
    const offsets = new Offsets(starts, undefined);
    if (reading.expr) displayed.push({ expr: reading.expr, line, writtenLater: reading.parts?.writtenLater ?? new Set(), ...shownRange(reading.expr, reading.parts, offsets) });
    if (reading.unfinished) unfinished.push({ unfinished: reading.unfinished, members: reading.members, line, ...offsets.range(reading.unfinished.location) });
  }
  cache.displayed = kept;
  return { displayed, unfinished };
}

function definePropertyValues(nodes: SyntaxNode[], text: string, cache: LuauDocumentCache): AstExpr[] {
  return nodes
    .filter((node) => node.name === "LuauDefine" && isIn(node, FUNCTION_NODES))
    .flatMap(definePropertyNodes)
    .flatMap(propertyExpressions)
    .map((parts) => readLuauExpression(parts, text, cache, EVERYWHERE).expr);
}

function unvaluedPropertyLines(nodes: SyntaxNode[], text: string): NameRange[] {
  return nodes
    .filter((node) => node.name === "LuauDefine")
    .flatMap((define) => unvaluedTypes(define, (from, to) => text.slice(from, to)))
    .map(({ from, to }) => {
      const end = text.indexOf("\n", to);
      return { from: text.lastIndexOf("\n", from) + 1, to: end < 0 ? text.length : end + 1 };
    });
}

function narrativeIfStarts(nodes: SyntaxNode[]): Set<number> {
  const starts = new Set<number>();
  for (const node of nodes) {
    if (node.name !== "LuauIfKeyword") continue;
    let parent = node.parent;
    while (parent?.name.startsWith("LuauSparkdownIfBlock_begin")) parent = parent.parent;
    if (parent?.name === "LuauSparkdownIfBlock") starts.add(node.from);
  }
  return starts;
}

function choiceRanges(nodes: SyntaxNode[]): NameRange[] {
  const choices = new Map<number, NameRange>();
  for (const node of nodes) {
    if (node.name !== CHOOSE_CONTENT) continue;
    for (const option of chooseOptions(node.parent!)) {
      if (!choices.has(option.from)) choices.set(option.from, { from: option.from, to: optionBodyEnd(option) });
    }
  }
  return [...choices.values()].sort((a, b) => a.from - b.from);
}

interface FlowRange extends NameRange {
  names: Set<string>;
}

function flowParameters(tree: Tree, text: string, starts: Set<number>): FlowRange[] {
  const flows: FlowRange[] = [];
  for (const node of topLevelNodes(tree)) {
    if (!FLOW_HEADERS.has(node.name)) continue;
    const block = flowBlockHolding(node)!;
    const flow = { from: node.from, to: endKeywordOf(block)?.to ?? block.to, names: new Set<string>() };
    node.cursor().iterate((inner) => {
      if (!isExplicitRuleName(inner.name, "LuauFunctionParameter")) return true;
      flow.names.add(text.slice(inner.from, inner.to));
      starts.add(inner.from);
      return false;
    });
    if (flow.names.size) flows.push(flow);
  }
  return flows;
}

function flowStartAt(ranges: readonly NameRange[], offset: number): number | undefined {
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ranges[mid]!.from <= offset) lo = mid + 1;
    else hi = mid;
  }
  let around = lo - 1;
  while (around >= 0 && ranges[around]!.to <= offset) around--;
  return ranges[around]?.from;
}

function resolveOuterLocals(names: LuauNameFacts, flows: readonly FlowRange[], ranges: readonly NameRange[]): Set<number> {
  const found = new Set<number>();
  const declarations = new Map<string, LuauNameFacts["declarations"]>();
  for (const declaration of names.declarations) {
    let list = declarations.get(declaration.name);
    if (!list) declarations.set(declaration.name, (list = []));
    list.push(declaration);
  }
  for (const reference of names.references) {
    const { name, from, reading, local } = reference;
    if (local || !reading) continue;
    const declared = declarations.get(name)?.filter((d) => d.from <= from && !(reading.from <= d.from && d.from <= reading.to)) ?? [];
    const flow = declared.length > 0 ? flowStartAt(ranges, reading.from) : undefined;
    const inScope = declared.filter((d) => from <= (d.scopeTo ?? Infinity) || (d.unitWide && d.flow === flow));
    if (!reading.nested) {
      if (inScope.length > 0 || flows.some((range) => range.from <= from && from < range.to && range.names.has(name))) found.add(from);
      continue;
    }
    const reached = inScope.filter((d) => d.flow === flow);
    if (reached.length === 0) continue;
    found.add(from);
    reference.local = reached.reduce((inner, d) => (d.from >= inner.from ? d : inner)).local;
  }
  return found;
}

function globalUsesOnLines(names: LuauNameFacts, lines: readonly NameRange[]): number[] {
  return names.references.filter(({ local, from }) => !local && lines.some((line) => line.from <= from && from < line.to)).map(({ from }) => from);
}

function topLevelMembers(names: LuauNameFacts, prelude: AstStatBlock, misread: readonly NameRange[]): TopLevelMemberDefinition[] {
  const found: TopLevelMemberDefinition[] = [];
  for (const definition of names.functions) {
    if (definition.scope !== prelude || !(definition.target instanceof AstExprIndexName)) continue;
    let receiver: AstExpr = definition.target;
    while (receiver instanceof AstExprIndexName) receiver = receiver.expr;
    const reference = names.references.find((candidate) => candidate.node === receiver);
    if (!reference || reference.local) continue;
    if (misread.some((range) => range.from <= definition.from && definition.from < range.to)) continue;
    found.push({ name: definition.name, from: definition.from, to: definition.to });
  }
  return found;
}

function collectErrorLinesAndMisreads(
  allUnits: readonly ReadStatements[],
  definitions: readonly LuauAstUnit[],
  outside: readonly OutsideReading[],
  starts: number[],
  text: string,
): { errorLines: NameRange[]; misreadStatements: NameRange[] } {
  const documentOffsets = new Offsets(starts, undefined);
  const errorLines: NameRange[] = [];
  const misreadStatements: NameRange[] = [];
  const addError = (offsets: Offsets, location: Location) =>
    errorLines.push({ from: starts[offsets.line(location.begin)] ?? 0, to: starts[offsets.line(location.end) + 1] ?? text.length });
  const addMisread = (root: AstNode, offsets: Offsets, found: readonly { location: Location }[]) => {
    if (!readToEnd(root) || found.some((error) => root.location.overlaps(error.location))) misreadStatements.push(offsets.range(root.location));
  };
  for (const unit of allUnits) {
    const offsets = new Offsets(starts, unit.lines);
    for (const { location } of unit.errors) addError(offsets, location);
    for (const source of unit.statements) addMisread(source.statement, offsets, unit.errors);
  }
  for (const { errors, lines } of definitions) {
    for (const { location } of errors) addError(new Offsets(starts, lines), location);
  }
  for (const { expr, errors: found } of outside) {
    for (const { location } of found) addError(documentOffsets, location);
    addMisread(expr, documentOffsets, found);
  }
  return { errorLines, misreadStatements };
}

function createUnplacedMentionLookups(
  tree: Tree,
  text: string,
  names: LuauNameFacts,
  roots: NameRoot[],
  hasMisread: boolean,
): { mentionsUnplaced: (name: string) => boolean; mentionsUnplacedVariable: (name: string) => boolean } {
  let placed: Set<number> | undefined;
  let definitions: Set<number> | undefined;
  let fields: Set<number> | undefined;
  const mentions = new Map<string, boolean>();
  const variableMentions = new Map<string, boolean>();
  const initPlaced = () => {
    placed ??= new Set([...names.declarations, ...names.references, ...names.globals, ...names.functions, ...names.uncertainNames].map((range) => range.from));
    definitions ??= new Set(names.functions.map((range) => range.from));
  };
  const mentionsUnplaced = (name: string) => {
    let found = mentions.get(name);
    if (found === undefined) {
      initPlaced();
      mentions.set(name, (found = unplacedMention(tree, text, placed!, definitions!, hasMisread, name)));
    }
    return found;
  };
  const mentionsUnplacedVariable = (name: string) => {
    let found = variableMentions.get(name);
    if (found === undefined) {
      initPlaced();
      fields ??= new Set([...placed!, ...fieldNames(roots)]);
      variableMentions.set(name, (found = unplacedMention(tree, text, fields, definitions!, hasMisread, name)));
    }
    return found;
  };
  return { mentionsUnplaced, mentionsUnplacedVariable };
}

export function getDocumentLintFacts(
  tree: Tree,
  text: string,
  starts: number[],
  units: LuauAstUnits,
  cache: LuauDocumentCache = new LuauDocumentCache(),
  unreadLines: UnreadLinesReader = noUnreadLines,
): DocumentLintFacts {
  const cached = documentFactsCache.get(tree);
  if (cached) return cached;
  const allUnits = [units.prelude, ...units.flows];
  const nodes = lintSyntaxNodes(tree, text);
  const documentOffsets = new Offsets(starts, undefined);
  const lines = cache.lineIndex(text);
  const lineOf: LineOf = (pos) => lines.lineAt(pos);
  const unread = unreadLines(definesWithLooseCode(nodes, lineOf), { read: (from, to) => text.slice(from, to), lineOf });
  const arms = readStoryArms(nodes.filter(({ name }) => OPTION_HOLDERS.has(name)), tree, text, cache);
  const outside = placeUnreadLines(expressionsOutsideUnits(nodes, text, [...allUnits, ...arms], cache, lineOf), unread, documentOffsets);
  const parameterStarts = new Set<number>();
  const flows = flowParameters(tree, text, parameterStarts);
  const roots: NameRoot[] = allUnits.map((unit) => ({
    root: unit.root,
    offsets: new Offsets(starts, unit.lines),
    flow: unit.header?.from,
    syntheticFunction: unit.kind === "flow" && unit.root.body[0] instanceof AstStatLocalFunction ? unit.root.body[0] : undefined,
  }));
  roots.push(
    ...arms.map(({ block, lines }) => {
      const offsets = new Offsets(starts, lines);
      const range = offsets.range(block.location);
      return { root: block, offsets, reading: { ...range, nested: true }, flow: flowStartAt(units.flowRanges, range.from) };
    }),
    ...outside.map(({ expr, statements, shorthandCall, ignored }) => ({
      root: statements && expr instanceof AstExprFunction ? expr.body : shorthandCall ? new AstExprSparkdownCallShorthand(expr.location, expr) : expr,
      offsets: documentOffsets,
      reading: documentOffsets.range(expr.location),
      functionBody: statements && expr instanceof AstExprFunction,
      ignored,
    })),
  );
  const names = collectNameFacts(roots, text);
  names.uncertainNames = uncertainNames(nodes, text, names);
  const { errorLines, misreadStatements } = collectErrorLinesAndMisreads([...allUnits, ...arms], units.definitions, outside, starts, text);
  errorLines.push(...unvaluedPropertyLines(nodes, text));
  const ofOuterLocals = resolveOuterLocals(names, flows, units.flowRanges);
  names.globals = names.globals.filter(({ from }) => !ofOuterLocals.has(from));
  names.functions = names.functions.filter(({ from }) => !ofOuterLocals.has(from));
  const outermostLocals = new Set(names.declarations.filter((d) => d.outermost && !parameterStarts.has(d.from)).map((d) => d.name));
  const { mentionsUnplaced, mentionsUnplacedVariable } = createUnplacedMentionLookups(tree, text, names, roots, misreadStatements.length > 0);
  const facts: DocumentLintFacts = {
    arms,
    outside,
    ...displayedExpressions(nodes, text, cache),
    defines: nodes.filter((node) => node.name === "LuauDefine"),
    defineValues: definePropertyValues(nodes, text, cache),
    narrativeIfs: narrativeIfStarts(nodes),
    choices: choiceRanges(nodes),
    jumps: readStoryJumps(nodes, text),
    names,
    roots,
    uncertainGlobalUses: new Set([...ofOuterLocals, ...globalUsesOnLines(names, errorLines)]),
    outermostLocals,
    misreadStatements,
    errorLines,
    mentionsUnplaced,
    mentionsUnplacedVariable,
    topLevelMembers: topLevelMembers(names, units.prelude.root, misreadStatements),
    parameterStarts,
  };
  documentFactsCache.set(tree, facts);
  return facts;
}
