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

const THEN_LINE = /^then(?![\p{L}\p{N}_])/u;
const READING_CODES: ReadonlySet<unknown> = new Set([SYNTAX_ERROR_CODE, VALIDATION_CODE]);

export const keywordLinesIn = (diagnostics: readonly SparkDiagnostic[] | undefined, document?: DiagnosticDocument): ReadonlySet<number> =>
  new Set((diagnostics ?? []).flatMap(({ code, range }) => (code === KEYWORD_LINE_CODE ? linesOfHeader(range.start.line, document) : [])));

function startsKeywordLine(line: string): boolean {
  const text = line.slice(LEADING_COMMENTS.exec(line)![0].length);
  return FIRST_KEYWORD.test(text) || THEN_LINE.test(text);
}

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

function mayMisreadScene({ code, range: { start, end } }: SparkDiagnostic, document: DiagnosticDocument): "always" | "beside a stray end" | undefined {
  if (code !== KEYWORD_LINE_CODE) return undefined;
  const text = document.getLineText(start.line);
  const marked = text.slice(start.character, end.character);
  const keywordAt = LEADING_COMMENTS.exec(text)![0].length;
  if (marked.startsWith("|") && !CLOSER_WORD.test(marked)) return "always";
  if (KEEPS_BLOCKS.test(text.slice(keywordAt))) return undefined;
  return keywordAt === start.character ? "always" : "beside a stray end";
}

function misreadScenes(diagnostics: readonly SparkDiagnostic[], document: DiagnosticDocument, tree: Tree | undefined): Misread[] {
  const strayEnds = diagnostics.flatMap(({ code, range }) => (code === UNEXPECTED_END_CODE ? [range.start.line] : []));
  const marks = diagnostics
    .flatMap((d) => {
      const when = mayMisreadScene(d, document);
      return when && (when === "always" || strayEnds.length > 0) ? [{ line: d.range.start.line, when }] : [];
    })
    .sort((a, b) => a.line - b.line);
  const scenes: Misread[] = [];
  let bounds = { scene: -1, to: -1 };
  for (const { line, when } of marks) {
    if (scenes.at(-1) && line < scenes.at(-1)!.to) continue;
    if (line >= bounds.to) {
      let scene = line;
      while (scene > 0 && !isSceneHeader(scene, document, tree)) scene--;
      let end = line + 1;
      while (end < document.lineCount && !isSceneHeader(end, document, tree)) end++;
      bounds = { scene, to: end };
    }
    if (when === "always" || strayEnds.some((end) => end > line && end < bounds.to)) scenes.push({ ...bounds, line });
  }
  return scenes;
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
  const tokensAfter = new Map(document ? [...lines].flatMap((line) => firstTokenAfter(line, document) ?? []).map(({ line, character }) => [line, character]) : []);
  const misread = document ? misreadScenes(diagnostics, document, tree) : [];
  const followsKeywordLine = (diagnostic: SparkDiagnostic) => {
    const { start } = diagnostic.range;
    if (lines.has(start.line)) return true;
    if (diagnostic.severity !== DiagnosticSeverity.Error) return false;
    if (isReadByLuau(diagnostic) && tokensAfter.get(start.line) === start.character) return true;
    return misread.some((region) => followsMisread(diagnostic, region, document!));
  };
  return diagnostics.filter((d) => d.code === KEYWORD_LINE_CODE || !followsKeywordLine(d));
}
