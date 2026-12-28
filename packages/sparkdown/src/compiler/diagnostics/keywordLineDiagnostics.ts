import type { Tree } from "@lezer/common";
import { flowBlocksAt } from "../syntax/cstTraversal";
import { CLOSER_WORD, FIRST_KEYWORD } from "../syntax/storyBlocks";
import {
  DiagnosticSeverity,
  KEYWORD_LINE_CODE,
  LOWERING_CODE,
  PLACEMENT_CODES,
  SYNTAX_ERROR_CODE,
  UNCLOSED_BLOCK_CODE,
  UNCLOSED_BRANCH_CODE,
  UNCLOSED_SCENE_CODE,
  UNEXPECTED_END_CODE,
  VALIDATION_CODE,
  type Position,
  type SparkDiagnostic,
} from "../types/diagnosticTypes";
import type { DiagnosticDocument } from "../types/documentTypes";

const READING_CODES: ReadonlySet<unknown> = new Set([SYNTAX_ERROR_CODE, VALIDATION_CODE]);

export const keywordLinesIn = (diagnostics: readonly SparkDiagnostic[] | undefined, document?: DiagnosticDocument): ReadonlySet<number> =>
  new Set((diagnostics ?? []).flatMap(({ code, range }) => (code === KEYWORD_LINE_CODE ? linesOfHeader(range.start.line, document) : [])));

const startsKeywordLine = (text: string): boolean => FIRST_KEYWORD.test(text.slice(LEADING_COMMENTS.exec(text)![0].length));

function linesOfHeader(line: number, document: DiagnosticDocument | undefined): number[] {
  const lines = [line];
  if (!document) return lines;
  for (let above = line; above > 0 && !startsKeywordLine(document.getLineText(above)); ) lines.push(--above);
  return startsKeywordLine(document.getLineText(lines.at(-1)!)) ? lines : [line];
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

interface Misread {
  scene: number;
  line: number;
  to: number;
}

const LEADING_COMMENTS = /^(?:(?:(?!\/\*).)*\*\/)?(?:\s*\/\*.*?\*\/)*\s*/;
const SCENE_HEADER = /^\s*scene\s+[\p{L}_]/u;
const BLOCK_PART = /^\s*[*+|]/;
const LUAU_READING = /^Expected /;

const UNCLOSED_CODES: ReadonlySet<unknown> = new Set([UNCLOSED_BLOCK_CODE, UNCLOSED_SCENE_CODE, UNCLOSED_BRANCH_CODE]);
const OUTSIDE_CODES: ReadonlySet<unknown> = new Set([...PLACEMENT_CODES, UNEXPECTED_END_CODE]);

const textOf = ({ message }: SparkDiagnostic): string => (typeof message === "string" ? message : message.value);

const isReadByLuau = (diagnostic: SparkDiagnostic): boolean =>
  READING_CODES.has(diagnostic.code) || (diagnostic.code === LOWERING_CODE && LUAU_READING.test(textOf(diagnostic)));

const KEEPS_BLOCKS =
  /^(?:done|fin|label)(?!.*(?<![\p{L}\p{N}_])(?:choose|if|elseif|else|for|while|do|repeat|queue|cycle|chain|shuffle|match|plural|end|until)(?![\p{L}\p{N}_]))/u;

function isSceneHeader(line: number, document: DiagnosticDocument, tree: Tree | undefined): boolean {
  const text = document.getLineText(line);
  if (!SCENE_HEADER.test(text)) return false;
  let node = tree?.resolveInner(document.offsetAt({ line, character: text.search(/\S/) }), 1) ?? null;
  while (node && !node.name.includes("Comment")) node = node.parent;
  return node === null;
}

function misreadScene({ code, range }: SparkDiagnostic, diagnostics: readonly SparkDiagnostic[], document: DiagnosticDocument, tree: Tree | undefined): Misread[] {
  if (code !== KEYWORD_LINE_CODE) return [];
  const { line, character } = range.start;
  const text = document.getLineText(line);
  const marked = text.slice(character, range.end.character);
  const start = LEADING_COMMENTS.exec(text)![0].length;
  const isMisread = (start === character && !KEEPS_BLOCKS.test(marked)) || (marked.startsWith("|") && !CLOSER_WORD.test(marked));
  if (!isMisread && KEEPS_BLOCKS.test(text.slice(start))) return [];
  let scene = line;
  while (scene > 0 && !isSceneHeader(scene, document, tree)) scene--;
  let to = line + 1;
  while (to < document.lineCount && !isSceneHeader(to, document, tree)) to++;
  const leavesCloser = () => diagnostics.some((d) => d.code === UNEXPECTED_END_CODE && d.range.start.line > line && d.range.start.line < to);
  return isMisread || leavesCloser() ? [{ scene, line, to }] : [];
}

function followsMisread(diagnostic: SparkDiagnostic, { scene, line, to }: Misread, document: DiagnosticDocument): boolean {
  const at = diagnostic.range.start.line;
  if (at < scene || at >= to) return false;
  if (UNCLOSED_CODES.has(diagnostic.code) || diagnostic.origin === "unsupported-construct") return true;
  if (at <= line) return false;
  if (OUTSIDE_CODES.has(diagnostic.code)) return true;
  const text = document.getLineText(at);
  return BLOCK_PART.test(text) ? diagnostic.code === LOWERING_CODE : FIRST_KEYWORD.test(text) && isReadByLuau(diagnostic);
}

export function oneReportPerKeywordLine(
  diagnostics: SparkDiagnostic[],
  document: DiagnosticDocument | undefined,
  tree?: Tree,
): SparkDiagnostic[] {
  const lines = keywordLinesIn(diagnostics, document);
  if (lines.size === 0) return diagnostics;
  const tokensAfter = document ? [...lines].flatMap((line) => firstTokenAfter(line, document) ?? []) : [];
  const misread = document ? diagnostics.flatMap((d) => misreadScene(d, diagnostics, document, tree)) : [];
  const followsKeywordLine = (diagnostic: SparkDiagnostic) => {
    const { start } = diagnostic.range;
    if (lines.has(start.line)) return true;
    if (diagnostic.severity !== DiagnosticSeverity.Error) return false;
    if (isReadByLuau(diagnostic) && tokensAfter.some(({ line, character }) => start.line === line && start.character === character)) return true;
    return misread.some((region) => followsMisread(diagnostic, region, document!));
  };
  return diagnostics.filter((d) => d.code === KEYWORD_LINE_CODE || !followsKeywordLine(d));
}
