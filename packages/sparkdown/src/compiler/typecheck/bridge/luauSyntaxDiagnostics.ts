import type { SyntaxNode, Tree } from "@lezer/common";
import type { LuauSyntaxDiagnostic } from "../../types/diagnosticTypes";
import { opensSlashBlockComment } from "../../syntax/codeComments";
import { statementHolding } from "../../syntax/cstTraversal";
import { cutIslands } from "../../syntax/storyBlocks";
import { isExplicitRuleName } from "../../syntax/ruleNames";
import { checkingUnits, documentPosition, type LuauUnit } from "./LuauDocumentChecker";
import { LuauDocumentCache } from "./luauDocumentCache";
import { luauOffsetPosition, luauPositionOffset, type LuauSyntaxError } from "./readLuauAst";
import { isCheckedLuau, luauReadingReportsAllAt, storyStoreOf } from "./LuauUnitNodes";
import { syntaxErrorReport } from "./syntaxErrorReport";
import { syntaxErrorEnd } from "./syntaxErrorRange";
import { inDocumentLines, reportsAt } from "./unitDiagnostics";

export type { LuauSyntaxDiagnostic };

const SPARKDOWN_SYNTAX = new Set(["LuauLabel", "LuauGotoStatement"]);

const STOPS_AT_UNCLOSED_COMMENT = /, got unfinished comment$/;

const MISSING_BLOCK_CLOSER = /^Expected '(?:end|until)' \(to close '(?:then|do|repeat|function|else|elseif)' at [^)]*\), got /;

function inReportOrder(unit: LuauUnit) {
  return unit.errors
    .filter(({ location }) => reportsAt(unit, location.begin))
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
  const docCache = cache ?? new LuauDocumentCache();
  const lineStartsOf = () => docCache.lineIndex(text).starts;
  const offsetOf = (position: { line: number; character: number }) =>
    luauPositionOffset({ line: position.line, column: position.character }, text, docCache);
  const placeOf = (offset: number) => {
    const { line, column } = luauOffsetPosition(offset, text, docCache);
    return { line, character: column };
  };
  const isSparkdownSyntax = (position: { line: number; character: number }) => {
    const offset = offsetOf(position) - 1;
    for (let node: SyntaxNode | null = tree.resolveInner(Math.max(offset, 0), 1); node; node = node.parent) {
      if (SPARKDOWN_SYNTAX.has(node.name)) return true;
    }
    return false;
  };
  const read = (from: number, to: number) => text.slice(from, to);
  const topLevelAt = (position: { line: number; character: number }) => {
    const node = tree.resolveInner(offsetOf(position), 1);
    return (statementHolding(node) ?? node).from;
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
  const writtenAt = (unit: LuauUnit, { missingDo, location }: LuauSyntaxError) =>
    missingDo
      ? { start: placeOf(missingDo.from), written: placeOf(missingDo.to) }
      : { start: documentPosition(unit, location.begin), written: documentPosition(unit, location.end) };
  const isStoreIndependent = (error: LuauSyntaxError) => !!(error.missingDo || error.missingAttributedFunction);
  const reported = new Set<string>();
  const readErrors = (unit: LuauUnit, pureLuau: boolean) => {
    for (const syntaxError of inReportOrder(unit)) {
      if (syntaxError.sparkdown) continue;
      const message = syntaxError.message;
      const { missingDo } = syntaxError;
      const storeIndependent = isStoreIndependent(syntaxError);
      const { start, written } = writtenAt(unit, syntaxError);
      if (STOPS_AT_UNCLOSED_COMMENT.test(message) && opensSlashBlockComment(text.slice(offsetOf(start)))) continue;
      const end = syntaxErrorEnd(start, written, message, () => lineStartsOf().length);
      if (missingDo ? !pureLuau && inStoryStore(placeOf(missingDo.loop)) : isSparkdownSyntax(end)) continue;
      const inPureLuau = pureLuau || inFunction(start) || (inCutIsland(start) && !inStoryStore(start));
      const stoppedAt = syntaxError.pastChunkEnd;
      if (stoppedAt && (pureLuau || topLevelAt(start) === topLevelAt(documentPosition(unit, stoppedAt.begin)))) continue;
      if (!inPureLuau) {
        if (!storeIndependent && inStoryStore(start)) continue;
        if (!syntaxError.malformed && MISSING_BLOCK_CLOSER.test(message)) continue;
        const owned = storeIndependent || syntaxError.malformed || syntaxError.unread || syntaxError.ofString || inBacktickString(start);
        if (!owned && !isCheckedLuau(tree.resolveInner(offsetOf(start), 1), read)) continue;
      }
      const key = `${start.line}:${start.character}-${end.line}:${end.character} ${message}`;
      if (reported.has(key)) continue;
      reported.add(key);
      diagnostics.push({ start, end, report: inDocumentLines(unit, syntaxErrorReport(syntaxError)), ...(syntaxError.ofString ? { ofString: true as const } : {}) });
    }
  };

  const units = checkingUnits(uri, text, tree, docCache);
  if ("file" in units) {
    readErrors(units.file, true);
    return diagnostics;
  }
  readErrors(units.prelude, false);
  for (const flow of units.flows) readErrors(flow, false);
  for (const definition of units.definitions) readErrors(definition, true);
  return diagnostics;
}
