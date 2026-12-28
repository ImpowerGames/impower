import type { SyntaxNode, Tree } from "@lezer/common";
import { flowBlocksAt } from "../syntax/cstTraversal";
import {
  DiagnosticSeverity,
  KEYWORD_LINE_CODE,
  LOWERING_CODE,
  SYNTAX_ERROR_CODE,
  UNCLOSED_BLOCK_CODE,
  UNCLOSED_BRANCH_CODE,
  UNCLOSED_SCENE_CODE,
  VALIDATION_CODE,
  type KeywordLineData,
  type Position,
  type SparkDiagnostic,
} from "../types/diagnosticTypes";
import type { DiagnosticDocument } from "../types/documentTypes";

const READING_CODES: ReadonlySet<unknown> = new Set([SYNTAX_ERROR_CODE, VALIDATION_CODE, LOWERING_CODE]);

const dataOf = (diagnostic: SparkDiagnostic): KeywordLineData => (diagnostic.data as KeywordLineData | undefined) ?? {};

export const keywordLinesIn = (diagnostics: readonly SparkDiagnostic[] | undefined): ReadonlySet<number> =>
  new Set(
    (diagnostics ?? []).flatMap((d) =>
      d.code === KEYWORD_LINE_CODE ? Array.from({ length: (dataOf(d).headerLinesAbove ?? 0) + 1 }, (_, above) => d.range.start.line - above) : [],
    ),
  );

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

interface Lines {
  from: number;
  to: number;
}

const LEADING_COMMENTS = /^(?:(?:(?!\/\*).)*\*\/)?(?:\s*\/\*.*?\*\/)*\s*/;
const SCENE_WORD = /^scene(?![\p{L}\p{N}_])/u;
const GOES_ON_FROM_ABOVE = /^Expected (?!<eof>)/;

const UNCLOSED_CODES: ReadonlySet<unknown> = new Set([UNCLOSED_BLOCK_CODE, UNCLOSED_SCENE_CODE, UNCLOSED_BRANCH_CODE]);

const goesOnFromAbove = ({ code, message }: SparkDiagnostic): boolean =>
  READING_CODES.has(code) && GOES_ON_FROM_ABOVE.test(typeof message === "string" ? message : message.value);

function isSceneHeader(line: number, document: DiagnosticDocument, tree: Tree | undefined): boolean {
  const text = document.getLineText(line);
  const character = LEADING_COMMENTS.exec(text)![0].length;
  if (!SCENE_WORD.test(text.slice(character))) return false;
  if (!tree) return true;
  for (let node: SyntaxNode | null = tree.resolveInner(document.offsetAt({ line, character }), 1); node; node = node.parent) {
    if (node.name === "SceneKeyword") return true;
  }
  return false;
}

function scenesWithOpenedBlock(diagnostics: readonly SparkDiagnostic[], document: DiagnosticDocument, tree: Tree | undefined): Lines[] {
  const lines = diagnostics.flatMap((d) => (d.code === KEYWORD_LINE_CODE && dataOf(d).opensBlock ? [d.range.start.line] : []));
  const scenes: Lines[] = [];
  for (const line of lines.sort((a, b) => a - b)) {
    if (line < (scenes.at(-1)?.to ?? 0)) continue;
    let from = line;
    while (from > 0 && !isSceneHeader(from, document, tree)) from--;
    let to = line + 1;
    while (to < document.lineCount && !isSceneHeader(to, document, tree)) to++;
    scenes.push({ from, to });
  }
  return scenes;
}

export function oneReportPerKeywordLine(
  diagnostics: SparkDiagnostic[],
  document: DiagnosticDocument | undefined,
  tree?: Tree,
): SparkDiagnostic[] {
  const lines = keywordLinesIn(diagnostics);
  if (lines.size === 0 || !document) return diagnostics;
  const tokensAfter = new Map([...lines].flatMap((line) => firstTokenAfter(line, document) ?? []).map(({ line, character }) => [line, character]));
  const scenes = scenesWithOpenedBlock(diagnostics, document, tree);
  return diagnostics.filter((diagnostic) => {
    const { code, severity, range } = diagnostic;
    const { line, character } = range.start;
    if (code === KEYWORD_LINE_CODE) return true;
    if (lines.has(line)) return false;
    if (severity !== DiagnosticSeverity.Error) return true;
    if (tokensAfter.get(line) === character && goesOnFromAbove(diagnostic)) return false;
    return !(UNCLOSED_CODES.has(code) && scenes.some(({ from, to }) => line >= from && line < to));
  });
}
