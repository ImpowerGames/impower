import type { Tree } from "@lezer/common";
import defineProperties from "../lower/define/defineProperties.diagnostics.ts";
import expressions from "../lower/expression/lowerExpression.diagnostics.ts";
import runs from "../lower/lowerers/lowerRun.diagnostics.ts";
import wrappers from "../lower/weave/blockWrappers.diagnostics.ts";
import { flowBlocksAt } from "../syntax/cstTraversal";
import luauSyntax from "../syntax/luauSyntax.diagnostics.ts";
import { UNCLOSED_BLOCK_CODES } from "../syntax/storyBlocks";
import unassignedFields from "../syntax/unassignedFields.diagnostics.ts";
import {
  DiagnosticSeverity,
  LOWERING_CODE,
  SYNTAX_ERROR_CODE,
  VALIDATION_CODE,
  type KeywordLineData,
  type Position,
  type SparkDiagnostic,
} from "../types/diagnosticTypes";
import type { DiagnosticDocument } from "../types/documentTypes";
import sceneStructure from "../validators/script/sceneStructure.diagnostics.ts";
import keywordLines from "../validators/syntax/keywordLines.diagnostics.ts";

export const KEYWORD_LINE_CODES: ReadonlySet<unknown> = new Set(Object.keys(keywordLines));

const READING_CODES: ReadonlySet<unknown> = new Set([SYNTAX_ERROR_CODE, VALIDATION_CODE, LOWERING_CODE]);

const EXPECTED_CODES: ReadonlySet<unknown> = new Set([
  unassignedFields["colon-in-field"].code,
  defineProperties["unread-define-line"].code,
  defineProperties["missing-type-after-operator"].code,
  defineProperties["missing-type-after-open-mark"].code,
  expressions["shorthand-without-function"].code,
  runs["empty-run"].code,
  luauSyntax["invalid-at-before-name"].code,
  luauSyntax["member-name-on-later-line"].code,
  wrappers["loop-without-do"].code,
]);

const dataOf = (diagnostic: SparkDiagnostic): KeywordLineData => (diagnostic.data as KeywordLineData | undefined) ?? {};

export type KeywordLines = ReadonlyMap<number, { markWidth: number }>;

export const keywordLinesIn = (diagnostics: readonly SparkDiagnostic[] | undefined): KeywordLines =>
  new Map(
    (diagnostics ?? []).flatMap((d) => {
      if (!KEYWORD_LINE_CODES.has(d.code)) return [];
      const { headerLinesAbove = 0, markWidth = 0 } = dataOf(d);
      const first = d.range.start.line - headerLinesAbove;
      return Array.from({ length: headerLinesAbove + 1 }, (_, below) => [first + below, { markWidth: below === 0 ? markWidth : 0 }] as const);
    }),
  );

export function isOnKeywordLine({ range: { start } }: SparkDiagnostic, lines: KeywordLines): boolean {
  const line = lines.get(start.line);
  return line !== undefined && start.character >= line.markWidth;
}

export function isLineInFlow(offset: number, document: DiagnosticDocument, tree: Tree): boolean {
  const line = document.lineAt(offset);
  const character = document.getLineText(line).search(/\S/);
  return flowBlocksAt(tree, document.offsetAt({ line, character })).length > 0;
}

function firstTokenAfter(line: number, document: DiagnosticDocument): Position | undefined {
  for (let next = line + 1; next < document.lineCount; next++) {
    const character = document.getLineText(next).search(/\S/);
    if (character >= 0) return { line: next, character };
  }
  return undefined;
}

interface Scene {
  from: number;
  to: number;
}

const GOES_ON_FROM_ABOVE = /^Expected (?!<eof>)/;

const UNCLOSED_CODES: ReadonlySet<unknown> = new Set([...UNCLOSED_BLOCK_CODES, sceneStructure["unclosed-scene"].code, sceneStructure["unclosed-branch"].code]);

const goesOnFromAbove = ({ code, message }: SparkDiagnostic): boolean =>
  EXPECTED_CODES.has(code) || (READING_CODES.has(code) && GOES_ON_FROM_ABOVE.test(typeof message === "string" ? message : message.value));

function scenesWithOpenedBlock(diagnostics: readonly SparkDiagnostic[], document: DiagnosticDocument, tree: Tree): Scene[] {
  return diagnostics.flatMap((d) => {
    if (!KEYWORD_LINE_CODES.has(d.code) || !dataOf(d).opensBlock) return [];
    const blocks = flowBlocksAt(tree, document.offsetAt(d.range.start));
    return blocks.length > 0 ? [{ from: Math.min(...blocks.map(({ from }) => from)), to: Math.max(...blocks.map(({ to }) => to)) }] : [];
  });
}

export function oneReportPerKeywordLine(
  diagnostics: SparkDiagnostic[],
  document: DiagnosticDocument | undefined,
  tree?: Tree,
): SparkDiagnostic[] {
  const lines = keywordLinesIn(diagnostics);
  if (lines.size === 0 || !document) return diagnostics;
  const tokensAfter = new Map([...lines.keys()].flatMap((line) => firstTokenAfter(line, document) ?? []).map(({ line, character }) => [line, character]));
  const scenes = tree ? scenesWithOpenedBlock(diagnostics, document, tree) : [];
  return diagnostics.filter((diagnostic) => {
    const { code, severity, range } = diagnostic;
    const { line, character } = range.start;
    if (KEYWORD_LINE_CODES.has(code)) return true;
    if (lines.has(line)) return !isOnKeywordLine(diagnostic, lines);
    if (severity !== DiagnosticSeverity.Error) return true;
    if (tokensAfter.get(line) === character && goesOnFromAbove(diagnostic)) return false;
    if (!UNCLOSED_CODES.has(code)) return true;
    const at = document.offsetAt(range.start);
    return !scenes.some(({ from, to }) => at >= from && at < to);
  });
}
