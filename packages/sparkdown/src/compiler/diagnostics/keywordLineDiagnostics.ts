import type { SyntaxNode, Tree } from "@lezer/common";
import { flowBlocksAt } from "../syntax/cstTraversal";
import { nodeNameSet } from "../syntax/ruleNames";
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

const headerLinesAbove = (data: unknown): number => (data as { headerLinesAbove?: number } | undefined)?.headerLinesAbove ?? 0;

export const keywordLinesIn = (diagnostics: readonly SparkDiagnostic[] | undefined): ReadonlySet<number> =>
  new Set(
    (diagnostics ?? []).flatMap(({ code, range: { start }, data }) =>
      code === KEYWORD_LINE_CODE ? Array.from({ length: headerLinesAbove(data) + 1 }, (_, above) => start.line - above) : [],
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

interface Misread {
  scene: number;
  line: number;
  to: number;
}

const LEADING_COMMENTS = /^(?:(?:(?!\/\*).)*\*\/)?(?:\s*\/\*.*?\*\/)*\s*/;
const SCENE_WORD = /^\s*scene(?![\p{L}\p{N}_])/u;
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
  if (!SCENE_WORD.test(text)) return false;
  if (!tree) return true;
  for (let node: SyntaxNode | null = tree.resolveInner(document.offsetAt({ line, character: text.search(/\S/) }), 1); node; node = node.parent) {
    if (node.name === "SceneKeyword") return true;
  }
  return false;
}

const BLOCK_WORDS = nodeNameSet([
  "LuauIfKeyword",
  "LuauElseifKeyword",
  "LuauElseKeyword",
  "LuauForKeyword",
  "LuauWhileKeyword",
  "LuauRepeatKeyword",
  "LuauDoKeyword",
  "LuauChooseKeyword",
  "LuauThenKeyword",
  "LuauControlKeyword",
  "LuauEndKeyword",
  "LuauUntilKeyword",
]);

function holdsBlockWord({ start, end }: SparkDiagnostic["range"], document: DiagnosticDocument, tree: Tree | undefined): boolean {
  if (!tree) return true;
  let holds = false;
  const from = document.offsetAt(start);
  const to = document.offsetAt(end);
  tree.iterate({ from, to, enter: (node) => !holds && !(holds = node.from >= from && node.to <= to && BLOCK_WORDS.has(node.name)) });
  return holds;
}

const ENDS_A_BLOCK = /^(?:end|until|match|plural)(?![\p{L}\p{N}_])/u;

function mayMisreadScene({ code, range }: SparkDiagnostic, document: DiagnosticDocument, tree: Tree | undefined): "always" | "beside a stray end" | undefined {
  if (code !== KEYWORD_LINE_CODE) return undefined;
  const { start, end } = range;
  const text = document.getLineText(start.line);
  const marked = text.slice(start.character, end.character);
  const keywordAt = LEADING_COMMENTS.exec(text)![0].length;
  if (keywordAt === start.character && FIRST_KEYWORD.test(marked)) return holdsBlockWord(range, document, tree) ? "always" : undefined;
  return marked.startsWith("|") || ENDS_A_BLOCK.test(text.slice(keywordAt)) || CLOSER_WORD.test(marked) ? "beside a stray end" : undefined;
}

function misreadScenes(diagnostics: readonly SparkDiagnostic[], document: DiagnosticDocument, tree: Tree | undefined): Misread[] {
  const strayEnds = diagnostics.flatMap(({ code, range }) => (code === UNEXPECTED_END_CODE ? [range.start.line] : []));
  const marks = diagnostics
    .flatMap((d) => {
      const when = mayMisreadScene(d, document, tree);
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
  const lines = keywordLinesIn(diagnostics);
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
