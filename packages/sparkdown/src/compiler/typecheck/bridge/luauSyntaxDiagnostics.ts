import type { SyntaxNode, Tree } from "@lezer/common";
import type { LuauSyntaxDiagnostic } from "../../types/diagnosticTypes";
import { cutIslands } from "../../syntax/storyBlocks";
import { isExplicitRuleName } from "../../syntax/ruleNames";
import { documentLine, documentPosition, isLuauFile, luauFileUnit, runFileUnit, sparkdownUnits, type LuauUnit } from "./LuauDocumentChecker";
import type { LuauDocumentCache } from "./luauDocumentCache";
import { isCheckedLuauAt, luauReadingReportsAllAt, storyStoreOf } from "./LuauUnitNodes";
import { withMessageLines } from "../../diagnostics/compilerDiagnostics";
import { syntaxErrorEnd } from "./syntaxErrorRange";

export type { LuauSyntaxDiagnostic };

const SPARKDOWN_SYNTAX = new Set(["LuauLabel", "LuauGotoStatement"]);

const MISSING_BLOCK_CLOSER = /^Expected '(?:end|until)' \(to close '(?:then|do|repeat|function|else|elseif)' at [^)]*\), got /;

function inDocumentLines(unit: LuauUnit, message: string): string {
  return withMessageLines(message, (line) => documentLine(unit, line - 1) + 1);
}

function inReportOrder(unit: LuauUnit) {
  return unit.errors
    .map((error, index) => ({ error, index }))
    .sort((a, b) => {
      const pa = a.error.location.begin;
      const pb = b.error.location.begin;
      return pa.line - pb.line || pa.column - pb.column || a.index - b.index;
    })
    .map(({ error }) => error);
}

export function luauSyntaxDiagnostics(
  uri: string,
  tree: Tree,
  text: string,
  cache?: LuauDocumentCache,
): LuauSyntaxDiagnostic[] {
  const diagnostics: LuauSyntaxDiagnostic[] = [];
  let lineStarts: number[] | undefined;
  const lineStartsOf = () => {
    if (!lineStarts) {
      lineStarts = [0];
      for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) lineStarts.push(i + 1);
    }
    return lineStarts;
  };
  const offsetOf = (position: { line: number; character: number }) =>
    (lineStartsOf()[position.line] ?? text.length) + position.character;
  const isSparkdownSyntax = (position: { line: number; character: number }) => {
    const offset = offsetOf(position) - 1;
    for (let node: SyntaxNode | null = tree.resolveInner(Math.max(offset, 0), 1); node; node = node.parent) {
      if (SPARKDOWN_SYNTAX.has(node.name)) return true;
    }
    return false;
  };
  const read = (from: number, to: number) => text.slice(from, to);
  const topLevelAt = (position: { line: number; character: number }) => {
    let node = tree.resolveInner(offsetOf(position), 1);
    while (node.parent?.parent) node = node.parent;
    return node.from;
  };
  const inFunction = (position: { line: number; character: number }) =>
    luauReadingReportsAllAt(tree.resolveInner(offsetOf(position), -1), read);
  let cutIslandRanges: readonly { from: number; to: number }[] | undefined;
  const inCutIsland = (position: { line: number; character: number }) => {
    const at = offsetOf(position);
    return (cutIslandRanges ??= cutIslands(tree, text)).some((island) => at >= island.from && at <= island.to);
  };
  const inBacktickString = (position: { line: number; character: number }) => {
    for (let n: SyntaxNode | null = tree.resolveInner(offsetOf(position), 1); n; n = n.parent) {
      if (isExplicitRuleName(n.name, "LuauInterpolatedString")) return true;
    }
    return false;
  };
  const inStoryStore = (position: { line: number; character: number }) => {
    const offset = offsetOf(position);
    if (storyStoreOf(tree.resolveInner(offset, 1), read)) return true;
    const atLineEnd = offset >= text.length || text[offset] === "\n" || text[offset] === "\r";
    return atLineEnd && !!storyStoreOf(tree.resolveInner(offset, -1), read);
  };
  const reported = new Set<string>();
  const report = (unit: LuauUnit, pureLuau: boolean) => {
    for (const syntaxError of inReportOrder(unit)) {
      if (syntaxError.sparkdown) continue;
      const message = syntaxError.message;
      const start = documentPosition(unit, syntaxError.location.begin);
      const end = syntaxErrorEnd(start, documentPosition(unit, syntaxError.location.end), message, () => lineStartsOf().length);
      if (isSparkdownSyntax(end)) continue;
      const inPureLuau = pureLuau || inFunction(start) || (inCutIsland(start) && !inStoryStore(start));
      const stoppedAt = syntaxError.pastChunkEnd;
      if (stoppedAt && (pureLuau || topLevelAt(start) === topLevelAt(documentPosition(unit, stoppedAt.begin)))) continue;
      if (!inPureLuau) {
        if (inStoryStore(start)) continue;
        if (!syntaxError.malformed && MISSING_BLOCK_CLOSER.test(message)) continue;
        const owned = syntaxError.malformed || syntaxError.unread || syntaxError.ofString || inBacktickString(start);
        if (!owned && !isCheckedLuauAt(tree.topNode, offsetOf(start), read)) continue;
      }
      const key = `${start.line}:${start.character}-${end.line}:${end.character} ${message}`;
      if (reported.has(key)) continue;
      reported.add(key);
      diagnostics.push({ start, end, message: inDocumentLines(unit, message), ...(syntaxError.ofString ? { ofString: true as const } : {}) });
    }
  };

  const fileUnit = isLuauFile(uri) ? luauFileUnit(text, tree, cache) : runFileUnit(uri, text, tree, cache);
  if (fileUnit) {
    report(fileUnit, true);
    return diagnostics;
  }
  const units = sparkdownUnits(tree, text, cache);
  report(units.prelude, false);
  for (const flow of units.flows) report(flow, false);
  return diagnostics;
}
