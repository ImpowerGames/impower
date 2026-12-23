import type { SyntaxNode, Tree } from "@lezer/common";
import { endingAtTokens, inLuauWords, isBody, type LuauError } from "./luauBrokenUnitOracle";
import { luauCode, TextLines } from "./luauBrokenUnitTokens";
import type { BrokenUnit } from "./luauBrokenUnits";

export const CRITERIA = [
  "1 compiles",
  "1 reported",
  "2 first error",
  "2 nothing before it",
  "3 containment",
  "4 once",
  "4 Luau's words",
  "5 stable",
] as const;

export type Criterion = (typeof CRITERIA)[number];

export interface Failure {
  criterion: Criterion;
  detail: string;
}

const isSpace = (node: SyntaxNode) => /^(?:Newline|(?:Optional|Trailing|Leading)?Whitespace)$/.test(node.name);
const BLOCK = /^Luau(?:SparkdownExplicit|Sparkdown)?(?:FunctionDefinition|FunctionTypeDeclaration|MethodDefinition|IfBlock|DoBlock|WhileLoop|ForLoop|Loop)$/;

function holdsDoBlock(loop: SyntaxNode): boolean {
  for (let child = loop.firstChild; child; child = child.nextSibling) {
    if (/DoBlock$/.test(child.name) || (!BLOCK.test(child.name) && holdsDoBlock(child))) return true;
  }
  return false;
}

function blocksAround(node: SyntaxNode): SyntaxNode[] {
  const blocks: SyntaxNode[] = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (BLOCK.test(parent.name) && !(/Loop$/.test(parent.name) && holdsDoBlock(parent))) blocks.push(parent);
  }
  return blocks;
}

function topNodeAt(tree: Tree, offset: number): SyntaxNode | undefined {
  let node: SyntaxNode | null = tree.topNode.firstChild;
  while (node && node.to <= offset) node = node.nextSibling;
  return node ?? undefined;
}

function readingAfter(tree: Tree, from: number): string[] {
  const read: string[] = [];
  const visit = (node: SyntaxNode, depth: number) => {
    if (depth === 0 && isSpace(node)) return;
    read.push(`${"  ".repeat(depth)}${node.name} ${node.from - from}-${node.to - from}`);
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child, depth + 1);
  };
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) if (node.from >= from) visit(node, 0);
  return read;
}

const blocks = (counts: readonly number[]) => (counts.length === 1 && counts[0] === 1 ? "1 block" : `${counts.join(" or ")} blocks`);

export function containmentFailures(broken: BrokenUnit, tree: Tree, wholeTree: Tree): Failure[] {
  const { text, closers, kind, whole } = broken;
  const lines = new TextLines(text);
  const failures: string[] = [];
  let closedAt: number | undefined;
  for (const { from, to, open, isSurplus } of closers) {
    if (isSurplus || open === undefined) break;
    const leaf = tree.resolveInner(from, 1);
    const around = blocksAround(leaf);
    const at = `the \`end\` at ${lines.describe(from)}`;
    if (leaf.name !== "LuauEndKeyword" || around.length === 0) failures.push(`${at} closes no block (read as ${leaf.name}); ${blocks(open)} should stay open after it`);
    else if (!open.includes(around.length - 1)) failures.push(`${at} leaves ${blocks([around.length - 1])} open, not ${blocks(open)}`);
    if (failures.length > 0) break;
    if (around.length === 1 && isBody(kind)) {
      closedAt = to;
      break;
    }
  }
  if (failures.length === 0 && kind === "function" && (closedAt !== undefined || broken.leftOpen)) {
    const end = closedAt ?? luauCode(text, broken.from).at(-1)!.to;
    const top = topNodeAt(tree, end - 1);
    if (!top || luauCode(text, end, Math.max(end, top.to)).length > 0) failures.push(`the function runs past its \`end\` at ${lines.describe(end)}`);
    else if (top.from > broken.from && broken.leftOpen) failures.push(`the function left open ends before ${lines.describe(top.from)}`);
  }
  const takesFlowEnd = !isBody(kind) && (closers.some((closer) => closer.isSurplus) || luauCode(text, broken.to, broken.wholeTo).some((token) => token.text === "end"));
  if (!broken.leftOpen && !takesFlowEnd) {
    const read = readingAfter(tree, broken.wholeTo);
    const expected = readingAfter(wholeTree, whole.to);
    const at = Array.from({ length: Math.max(read.length, expected.length) }, (_, i) => i).find((i) => read[i] !== expected[i]);
    if (at !== undefined) failures.push(`the text after the unit is read as ${read[at]?.trim() ?? "nothing"}, not ${expected[at]?.trim() ?? "nothing"}`);
  }
  return failures.map((detail) => ({ criterion: "3 containment", detail }));
}

const SPARKDOWN_RULES = [/^A const must be initialized to a constant expression/, /^Expected identifier after '\.' on the same line/];

function luauStopsAt(broken: BrokenUnit): number {
  if (!isBody(broken.kind)) return broken.to;
  const closer = broken.closers.find(({ open }) => open?.includes(0));
  return Math.max(closer?.to ?? broken.to, broken.first[0]!.offset);
}

export function errorFailures(broken: BrokenUnit, reported: readonly LuauError[], isRule: (message: string) => boolean): Failure[] {
  const lines = new TextLines(broken.text);
  const show = (errors: readonly LuauError[]) => errors.map(({ offset, message }) => `${lines.describe(offset)} ${message}`).join(" / ");
  const key = ({ offset, message }: LuauError) => `${offset} ${message}`;
  const first = broken.first[0]!;
  const stop = luauStopsAt(broken);
  const inUnit = reported.filter(({ offset, message }) => offset >= broken.from && offset <= broken.to && !isRule(message) && !SPARKDOWN_RULES.some((rule) => rule.test(message)));
  const errors = endingAtTokens(broken.text.slice(0, broken.to), broken.from, inUnit)
    .filter((error) => error.offset <= stop)
    .sort((a, b) => a.offset - b.offset);
  if (errors.length === 0) return [{ criterion: "1 reported", detail: `no error; Luau reports ${show([first])}` }];
  const failures: Failure[] = [];
  const luau = new Set(broken.errors.map(key));
  const firsts = new Set(broken.first.map(key));
  if (!errors.some((error) => firsts.has(key(error)))) {
    failures.push({ criterion: "2 first error", detail: `Luau's first error is missing: ${show([first])}; Sparkdown reports ${show(errors)}` });
  }
  const before = errors.filter((error) => error.offset < first.offset && !luau.has(key(error)));
  if (before.length > 0) failures.push({ criterion: "2 nothing before it", detail: `before Luau's first error, ${show([first])}, Sparkdown lists ${show(before)}` });
  const repeated = errors.filter((error, i) => errors.findIndex((other) => key(other) === key(error)) < i);
  if (repeated.length > 0) failures.push({ criterion: "4 once", detail: `reported twice: ${show(repeated)}` });
  const invented = errors.filter((error) => !luau.has(key(error)) && !inLuauWords(error.message));
  if (invented.length > 0) failures.push({ criterion: "4 Luau's words", detail: `not Luau's words: ${show(invented)}` });
  return failures;
}
