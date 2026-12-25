import type { Tree, SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike, LinkedNode, NodeOf } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { eachNodeTouching, findChildByName } from "./cstTraversal";
import { nodeNameSet } from "./ruleNames";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { loopBodyBlock, isTrivia } from "./luauTreeHelpers";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import { isExplicitRuleName, STATEMENT_SEPARATOR } from "./ruleNames";

const STORY_STATEMENTS = new Set([
  "LuauSparkdownExplicitStatement",
  "LuauSparkdownVariableDefinition",
  "LuauSparkdownReassignment",
]);

const STORY_CONDITIONS: Record<string, ReadonlySet<string>> = {
  LuauSparkdownExplicitIfCondition: new Set(["LuauSparkdownIfBlock", "LuauSparkdownElseifBlock"]),
  LuauSparkdownExplicitLoopCondition: new Set(["LuauSparkdownForLoop", "LuauSparkdownWhileLoop", "LuauSparkdownExplicitLoop"]),
};

const STORY_LOOPS = new Set(["LuauSparkdownForLoop", "LuauSparkdownWhileLoop", "LuauSparkdownExplicitLoop"]);
const LOOP_DO_BLOCKS = ["LuauSparkdownDoBlock", "LuauSparkdownExplicitDoBlock"];

function ruleOf(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const parent = node.parent;
  return parent?.name.endsWith("_content") ? parent.parent : parent;
}

export function isStoryCondition(node: SyntaxNodeLike): boolean {
  return STORY_CONDITIONS[node.name]?.has(ruleOf(node)?.name ?? "") ?? false;
}

export function lastLineEnd(text: string, to: number): number {
  let end = to;
  if (text[end - 1] === "\n") end--;
  if (text[end - 1] === "\r") end--;
  while (end < text.length && text[end] !== "\n" && text[end] !== "\r") end++;
  return end;
}

export const isMarkedStatement = (node: SyntaxNodeLike): boolean => {
  const begin = node.name === "LuauSparkdownExplicitStatement" && findChildByName(node, `${node.name}_begin`);
  return !!begin && !!getDescendent("LuauExplicitStatementMark", begin);
};

export function storyStatementsIn(node: SyntaxNode): SyntaxNode[] {
  if (STORY_STATEMENTS.has(node.name) || node.name === STATEMENT_SEPARATOR) return [node];
  const statements: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) statements.push(...storyStatementsIn(child));
  return statements;
}

const endsBlockStatement = (node: SyntaxNode): boolean => {
  let before = node.name === STATEMENT_SEPARATOR ? node.prevSibling : null;
  while (before && isTrivia(before)) before = before.prevSibling;
  return !!before && before.name !== STATEMENT_SEPARATOR;
};

export function storyStatementRuns(statements: readonly SyntaxNode[]): SyntaxNode[][] {
  const runs: SyntaxNode[][] = [];
  let run: SyntaxNode[] = [];
  for (const statement of statements) {
    let next = run[run.length - 1]?.nextSibling;
    while (next && isTrivia(next)) next = next.nextSibling;
    const follows = next?.from === statement.from && next.name === statement.name;
    if (!follows) runs.push((run = []));
    if (follows || !endsBlockStatement(statement)) run.push(statement);
  }
  return runs.filter((statements) => statements.length > 0);
}

const isUnmarkedStatement = (node: SyntaxNodeLike): boolean =>
  STORY_STATEMENTS.has(node.name) && !isMarkedStatement(node);

export function storyIslandEnd(node: SyntaxNodeLike, text: string): number | undefined {
  for (let n: SyntaxNodeLike | null = node; n; n = n.parent) {
    if (n.name === "LuauFunctionBody") return enclosingUnclosedIslandEnd(n, text);
    if (isMarkedStatement(n)) return n.to;
    if (STORY_STATEMENTS.has(n.name)) return unclosedIslandEnd(n, text) ?? lastLineEnd(text, n.to);
    if (isStoryCondition(n)) return lastLineEnd(text, n.to);
    if (n.name === "LuauSparkdownExplicitUntilCondition" && isStoryUntilCondition(n)) return lastLineEnd(text, n.to);
  }
  return undefined;
}

export function continuesPastLine(node: SyntaxNodeLike, text: string): boolean {
  const end = lastLineEnd(text, node.to);
  for (let next = node.nextSibling; next && next.from < end; next = next.nextSibling) {
    if (lastLineEnd(text, next.to) > end) return true;
  }
  return false;
}

const BRACKET_OPENER = /^Punctuation(?:Paren|Brace|Bracket)Open$/;
const BRACKET_CLOSER = /^Punctuation(?:Paren|Brace|Bracket)Close$/;

function firstLeaf(node: SyntaxNodeLike): SyntaxNodeLike | null {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.from === child.to) continue;
    return firstLeaf(child) ?? child;
  }
  return null;
}

function holds(node: SyntaxNodeLike, pattern: RegExp): SyntaxNodeLike | null {
  if (pattern.test(node.name)) return node;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const found = holds(child, pattern);
    if (found) return found;
  }
  return null;
}

function unclosedOpener(island: SyntaxNodeLike): SyntaxNodeLike | null {
  let node = island;
  for (;;) {
    let next: SyntaxNodeLike | null = null;
    for (let child = node.lastChild; child && child.to === island.to; child = child.prevSibling) {
      if (child.from < child.to) {
        next = child;
        break;
      }
    }
    if (!next) return null;
    if (next.name.startsWith("LuauInterpolatedString") || next.name.includes("String")) return null;
    const begin = findChildByName(next, `${next.name}_begin`);
    const opener = begin && firstLeaf(begin);
    if (opener && BRACKET_OPENER.test(opener.name)) {
      const end = findChildByName(next, `${next.name}_end`);
      return end && holds(end, BRACKET_CLOSER) ? null : opener;
    }
    node = next;
  }
}

export function unclosedIslandEnd(node: SyntaxNodeLike, text: string): number | undefined {
  if (!isUnmarkedStatement(node)) return undefined;
  if (!isStoryStatementIsland(node)) return undefined;
  const opener = unclosedOpener(node);
  return opener ? lastLineEnd(text, opener.to) : undefined;
}

const enclosingEndsByTree = new WeakMap<Tree, Map<string, number | null>>();

export function enclosingUnclosedIslandEnd(node: SyntaxNodeLike, text: string): number | undefined {
  const parent = node.parent;
  if (!parent) return undefined;
  const tree = (parent as Partial<SyntaxNode>).tree;
  let byParent = tree ? enclosingEndsByTree.get(tree) : undefined;
  if (tree && !byParent) {
    byParent = new Map();
    enclosingEndsByTree.set(tree, byParent);
  }
  const key = byParent ? `${parent.name}:${parent.from}:${parent.to}` : "";
  const known = byParent?.get(key);
  if (known !== undefined) return known ?? undefined;
  let end: number | undefined;
  for (let n: SyntaxNodeLike | null = parent; n && n.name.startsWith("Luau"); n = n.parent) {
    if (isUnmarkedStatement(n) && isStoryStatementIsland(n)) {
      end = unclosedIslandEnd(n, text);
      break;
    }
  }
  byParent?.set(key, end ?? null);
  return end;
}

const isCutIsland = (node: SyntaxNodeLike, text: string): boolean =>
  isUnmarkedStatement(node) && unclosedIslandEnd(node, text) !== undefined;

export function cutIslands(tree: Tree, text: string, from = 0, to = tree.length): { from: number; to: number }[] {
  const islands: { from: number; to: number }[] = [];
  eachNodeTouching(tree, from, to, (ref) => {
    if (STORY_STATEMENTS.has(ref.name) && isCutIsland(ref.node, text)) {
      islands.push({ from: ref.from, to: ref.to });
    }
  });
  return islands;
}

function inMarkedStatementOrFunction(node: SyntaxNodeLike): boolean {
  for (let n = node.parent; n; n = n.parent) {
    if (n.name === "LuauFunctionBody" || n.name === "LuauSparkdownExplicitStatement") return true;
  }
  return false;
}

function isStoryUntilCondition(node: SyntaxNodeLike): boolean {
  return !inMarkedStatementOrFunction(node);
}

function isHeaderOnlyLoop(node: SyntaxNodeLike): boolean {
  if (!STORY_LOOPS.has(node.name)) return false;
  const content = findChildByName(node, `${node.name}_content`);
  return !content || !LOOP_DO_BLOCKS.some((name) => findChildByName(content, name));
}

function isMarkedStatementLoop(node: SyntaxNodeLike): boolean {
  return node.name === "LuauSparkdownExplicitLoop" && ruleOf(node)?.name === "LuauSparkdownExplicitStatement";
}

export function isStoryHeaderOnlyLoop(node: SyntaxNodeLike): boolean {
  return isHeaderOnlyLoop(node) && (isMarkedStatementLoop(node) || !inMarkedStatementOrFunction(node));
}

export function isStoryStatementIsland(node: SyntaxNodeLike): boolean {
  if (node.name === "LuauSparkdownExplicitUntilCondition") return isStoryUntilCondition(node);
  if (isHeaderOnlyLoop(node)) return !inMarkedStatementOrFunction(node);
  if (!isUnmarkedStatement(node)) return false;
  for (let n = node.parent; n; n = n.parent) {
    if (n.name === "LuauFunctionBody" || STORY_STATEMENTS.has(n.name)) return false;
  }
  return true;
}

export const END_BLOCKS: Readonly<Record<string, string>> = {
  LuauFunctionDefinition: "function",
  LuauFunctionTypeDeclaration: "type function",
  LuauIfBlock: "`if` block",
  LuauSparkdownIfBlock: "`if` block",
  LuauSparkdownExplicitIfBlock: "`if` block",
  LuauDoBlock: "`do` block",
  LuauSparkdownDoBlock: "`do` block",
  LuauSparkdownExplicitDoBlock: "`do` block",
};

export const LOOPS: Readonly<Record<string, string>> = {
  LuauWhileLoop: "`while` loop",
  LuauSparkdownWhileLoop: "`while` loop",
  LuauForLoop: "`for` loop",
  LuauSparkdownForLoop: "`for` loop",
  LuauSparkdownExplicitLoop: "`for` loop",
};

export const REPEAT_LOOPS = nodeNameSet(["LuauRepeatLoop", "LuauSparkdownRepeatLoop", "LuauSparkdownExplicitRepeatLoop"]);

export const BOUNDED_BLOCKS = nodeNameSet([
  "LuauSparkdownExplicitDoBlock",
  "LuauSparkdownExplicitIfBlock",
  "LuauSparkdownExplicitLoop",
  "LuauSparkdownExplicitRepeatLoop",
]);

export interface OpenBlock {
  header: SyntaxNodeLike;
  label: string;
  closer: "end" | "until";
  bounded?: boolean;
}

export const MISSING_UNTIL =
  "This `repeat` loop is missing its closing `until`. Without it, the lines below it are read as part of this loop, up to the next `scene`, `branch` or the end of the file.";

export const missingEndMessage = (label: string): string =>
  `This ${label} is missing its closing \`end\` keyword. Without it, the lines below it are read as part of this ${label}, up to the next \`scene\`, \`branch\` or the end of the file.`;

export function asBlock(node: SyntaxNodeLike): OpenBlock | null {
  const kind = END_BLOCKS[node.name];
  if (!kind) return null;
  for (let up = node.parent; up && !END_BLOCKS[up.name]; up = up.parent) {
    const loopKind = LOOPS[up.name];
    if (!loopKind) continue;
    const body = loopBodyBlock(up);
    if (body?.from === node.from && body.name === node.name) {
      const begin = findChildByName(up, `${up.name}_begin`);
      const label = up.name === "LuauSparkdownExplicitLoop" && begin && getDescendent("LuauWhileKeyword", begin)
        ? "`while` loop" : loopKind;
      return { header: up, label, closer: "end", bounded: BOUNDED_BLOCKS.has(up.name) };
    }
    break;
  }
  return { header: node, label: kind, closer: "end", bounded: BOUNDED_BLOCKS.has(node.name) };
}

export const skippable = (node: SyntaxNodeLike): boolean =>
  node.from === node.to || isTrivia(node) || node.name === "ERROR_INCOMPLETE";

const closerOf = <N extends SyntaxNodeLike>(node: N, name: string): NodeOf<N> | null => {
  const endNode = findChildByName(node as unknown as LinkedNode, `${node.name}_end`);
  if (!endNode || endNode.from === endNode.to) return null;
  const keyword = getDescendent(name, endNode);
  return keyword && keyword.to <= endNode.to ? (keyword as NodeOf<N>) : null;
};

export const untilKeywordOf = <N extends SyntaxNodeLike>(repeat: N): NodeOf<N> | null => closerOf(repeat, "LuauUntilKeyword");

export const endKeywordOf = <N extends SyntaxNodeLike>(block: N): NodeOf<N> | null => closerOf(block, "LuauEndKeyword");

export function openChain(root: SyntaxNodeLike): OpenBlock[] {
  const chain: OpenBlock[] = [];
  let node: SyntaxNodeLike | null = root;
  while (node) {
    if (END_BLOCKS[node.name] && !BOUNDED_BLOCKS.has(node.name)) {
      if (findChildByName(node, `${node.name}_end`)) break;
      chain.push(asBlock(node)!);
    } else if (REPEAT_LOOPS.has(node.name) && !BOUNDED_BLOCKS.has(node.name) && !untilKeywordOf(node)) {
      chain.push({ header: node, label: "`repeat` loop", closer: "until" });
    }
    let child: SyntaxNodeLike | null = node.lastChild;
    while (child && skippable(child)) child = child.prevSibling;
    node = child;
  }
  return chain;
}

const DIALOGUE_CUE = /^[^:]+:$/;

const END_KEYWORDS = nodeNameSet(["LuauEndKeyword"]);

const COMMENTS = nodeNameSet([
  "SparkdownLineComment",
  "SparkdownInlineComment",
  "SparkdownBlockComment",
  "LuauLineComment",
  "LuauDocLineComment",
  "LuauBlockComment",
]);

const OPTIONS = nodeNameSet(["Choice"]);

const isOptionAt = (tree: Tree, pos: number): boolean => {
  for (let n: SyntaxNode | null = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (OPTIONS.has(n.name)) return true;
  }
  return false;
};

const commentEndAt =(tree: Tree, pos: number): number | null => {
  for (let n: SyntaxNode | null = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (COMMENTS.has(n.name) && n.from <= pos && pos < n.to) return n.to;
  }
  return null;
};

const holdsOnlyComments = (
  tree: Tree,
  lineFrom: number,
  lineText: string,
  from: number,
): boolean => {
  let i = from;
  for (;;) {
    while (i < lineText.length && /\s/.test(lineText[i]!)) i++;
    if (i >= lineText.length) return true;
    const end = commentEndAt(tree, lineFrom + i);
    if (end === null) return false;
    i = end - lineFrom;
  }
};

export const isExecutionGapLine = (
  tree: () => Tree | undefined,
  lineFrom: number,
  lineText: string,
): boolean => {
  const trimmedText = lineText.trim();
  if (!trimmedText) {
    return true;
  }
  const parsed = tree();
  const start = lineText.search(/\S/);
  if (DIALOGUE_CUE.test(trimmedText)) {
    return !parsed || !isOptionAt(parsed, lineFrom + start);
  }
  if (!parsed) {
    return false;
  }
  const first = parsed.resolveInner(lineFrom + start, 1);
  const rest = END_KEYWORDS.has(first.name) ? first.to - lineFrom : start;
  return holdsOnlyComments(parsed, lineFrom, lineText, rest);
};

const CUE_INDENT = String.raw`\1\3`;

const CUE_BAR = String.raw`\2`;

const MAX_END_PATTERNS = 64;

const endPatterns = new Map<string, RegExp>();

const endPatternFor = (cueIndent: string): RegExp => {
  let pattern = endPatterns.get(cueIndent);
  if (pattern) {
    endPatterns.delete(cueIndent);
    endPatterns.set(cueIndent, pattern);
    return pattern;
  }
  if (!/^[ \t]*$/.test(cueIndent)) {
    throw new Error(`A cue indent is spaces and tabs, not ${JSON.stringify(cueIndent)}`);
  }
  const dialogueBlockEnd: string = GRAMMAR_DEFINITION.repository.BlockDialogue.end;
  pattern = new RegExp(
    dialogueBlockEnd.split(CUE_INDENT).join(cueIndent).split(CUE_BAR).join(""),
  );
  if (endPatterns.size >= MAX_END_PATTERNS) {
    const oldest = endPatterns.keys().next();
    if (!oldest.done) endPatterns.delete(oldest.value);
  }
  endPatterns.set(cueIndent, pattern);
  return pattern;
};

export const endsDialogueBlock = (line: string, cueIndent: string): boolean =>
  endPatternFor(cueIndent).test(line);

export interface ChoiceText {
  start: { node: SyntaxNode; to: number }[];
  only: SyntaxNode | null;
  inner: SyntaxNode | null;
}

export function readChoiceText(choiceNode: SyntaxNode): ChoiceText {
  const start: ChoiceText["start"] = [];
  const startText = getDescendent("ChoiceStartText", choiceNode);
  if (startText) start.push({ node: startText, to: startText.to });
  const suppression = getDescendent("ChoiceSuppression", choiceNode);
  if (!suppression) return { start, only: null, inner: null };
  const only = getDescendent("ChoiceOnlyText", suppression) ?? null;
  const inner = getDescendent("ChoiceInnerText", suppression) ?? null;
  if (!inner) {
    start.push({ node: suppression, to: only?.to ?? suppression.from + 1 });
    return { start, only: null, inner: null };
  }
  return { start, only, inner };
}

export interface ChoiceTextMarker {
  kind: "tag" | "expr" | "comment";
  node: SyntaxNode;
}

export function choiceTextMarkerKind(node: SyntaxNode): ChoiceTextMarker["kind"] | null {
  if (isExplicitRuleName(node.name, "SparkdownInlineComment") || isExplicitRuleName(node.name, "SparkdownBlockComment")) {
    return "comment";
  }
  if (isExplicitRuleName(node.name, "Tag")) return "tag";
  if (
    isExplicitRuleName(node.name, "LuauInterpolatedStringExpression") ||
    isExplicitRuleName(node.name, "LuauFunctionCallShorthand")
  ) {
    return "expr";
  }
  return null;
}

export function choiceTextMarkers(captureNode: SyntaxNode, to: number = captureNode.to): ChoiceTextMarker[] {
  const markers: ChoiceTextMarker[] = [];
  const walk = (node: SyntaxNode): void => {
    const kind = choiceTextMarkerKind(node);
    if (kind) {
      markers.push({ kind, node });
      return;
    }
    let child = node.firstChild;
    while (child) {
      walk(child);
      child = child.nextSibling;
    }
  };
  walk(captureNode);
  return markers.filter((m) => m.node.from < to).sort((a, b) => a.node.from - b.node.from);
}
