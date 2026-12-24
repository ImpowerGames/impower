import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName } from "../../syntax/cstTraversal";
import { nodeAt } from "../../syntax/cstTraversal";
import { unclosedIslandEnd } from "../../syntax/storyBlocks";
import { VARIABLE_DEFINITION_NAMES } from "../../syntax/declarations";
import { isListCommaName } from "../../syntax/ruleNames";
import { COMMENT, NEUTRAL, inLuauFunction, luauReadingReportsAllAt, SPARKDOWN_EXPRESSIONS, SPARKDOWN_ONLY, storyStoreOf } from "./LuauUnitNodes";
import { LuauDocumentCache } from "./luauDocumentCache";
import { luauPositionOffset, readLuauBlock, readLuauStatementCandidate, type LuauSyntaxError } from "./readLuauAst";
import { syntaxErrorEnd } from "./syntaxErrorRange";

type ReadText = (from: number, to: number) => string;

export interface TextSpan {
  from: number;
  to: number;
}

export interface DeclarationSyntaxError extends TextSpan {
  message: string;
  ofString: boolean;
  about: TextSpan[];
  sameFault: TextSpan[];
}

export interface DeclarationSyntaxErrors {
  read: TextSpan;
  errors: DeclarationSyntaxError[];
}

interface DeclarationReading {
  errors: LuauSyntaxError[];
  story: boolean;
  readTo: number;
}

function holdsDoubleQuotedInterpolation(statement: SyntaxNodeLike, from: number, to: number): boolean {
  const holds = (node: SyntaxNodeLike): boolean => {
    if (node.to < from || node.from > to) return false;
    if (node.from >= from && node.to <= to && node.name.startsWith("LuauDoubleQuotedStringInterpolation")) return true;
    for (let child = node.firstChild; child; child = child.nextSibling) if (holds(child)) return true;
    return false;
  };
  for (let node: SyntaxNodeLike | null = statement; node && node.from <= to; node = node.nextSibling) if (holds(node)) return true;
  return false;
}

function readDeclarationLine(
  declaration: SyntaxNodeLike,
  documentText: string,
  cache: LuauDocumentCache,
  storyOnly = false,
): DeclarationReading {
  const found = documentText[declaration.to - 1] === "\n" ? declaration.to : documentText.indexOf("\n", declaration.to);
  const lineEnd = found < 0 ? documentText.length : found;
  let storyEnd = declaration.to;
  for (let n = declaration.nextSibling; n && n.from < lineEnd && n.name !== "Newline" && !n.name.startsWith("Luau"); n = n.nextSibling) {
    storyEnd = Math.min(n.to, lineEnd);
  }
  const story = /\S/.test(documentText.slice(declaration.to, storyEnd));
  if (storyOnly && !story) return { story, errors: [], readTo: declaration.to };
  const readTo = story ? storyEnd : declaration.to;
  const endsLine = /^\s*(--.*)?$/.test(documentText.slice(readTo, lineEnd));
  const options = { eofOnNextLine: endsLine && lineEnd < documentText.length };
  const reading = story
    ? readLuauStatementCandidate(declaration, documentText, declaration.from, readTo, options, cache)
    : readLuauBlock([declaration], documentText, false, options, cache);
  const errors = reading.errors.filter(
    (error) => !error.sparkdown && !error.pastChunkEnd && (endsLine || !/got <eof>(?=;|$)/.test(error.message)),
  );
  return { story, errors, readTo };
}

function storeErrors(store: SyntaxNodeLike, documentText: string, read: ReadText, cache: LuauDocumentCache): DeclarationReading {
  const reading = readDeclarationLine(store, documentText, cache);
  const { story } = reading;
  if (reading.errors.length === 0) return reading;
  let statement = store;
  while (statement.parent) statement = statement.parent;
  const cut = unclosedIslandEnd(store, documentText) !== undefined;
  const errors = reading.errors.filter((error) => {
    const from = luauPositionOffset(error.location.begin, documentText, cache);
    if (!cut && holdsDoubleQuotedInterpolation(statement, from, luauPositionOffset(error.location.end, documentText, cache))) return false;
    if (story && from >= store.to) return true;
    const owner = storyStoreOf(nodeAt(statement, from, from < store.to ? 1 : -1), read);
    return from >= store.from && owner?.from === store.from && owner.to === store.to;
  });
  return { ...reading, errors };
}

function holdsAdjacentValues(declaration: SyntaxNodeLike): boolean {
  let afterValue = false;
  for (let child = findChildByName(declaration, `${declaration.name}_content`)?.firstChild ?? null; child; child = child.nextSibling) {
    if (NEUTRAL.test(child.name) || COMMENT.test(child.name)) continue;
    const separates = isListCommaName(child.name);
    if (afterValue && !separates) return true;
    afterValue = !separates;
  }
  return false;
}

export function storyRunOnStart(declaration: SyntaxNodeLike, documentText: string, cache?: LuauDocumentCache): number | undefined {
  if (declaration.name !== "LuauSparkdownVariableDefinition" || !holdsAdjacentValues(declaration)) return undefined;
  return readLuauBlock([declaration], documentText, false, {}, cache).statements[1]?.from;
}

function storyLocalRunOnErrors(local: SyntaxNodeLike, documentText: string, cache: LuauDocumentCache): DeclarationReading {
  const runOn = storyRunOnStart(local, documentText, cache);
  const reading = readDeclarationLine(local, documentText, cache, runOn === undefined);
  const from = runOn ?? local.to;
  return { ...reading, errors: reading.errors.filter((error) => luauPositionOffset(error.location.begin, documentText, cache) >= from) };
}

function readSpan(node: SyntaxNodeLike, readTo: number, documentText: string): TextSpan {
  const lineStart = documentText.lastIndexOf("\n", node.from - 1) + 1;
  const trimmed = (to: number) => (to > node.from && documentText[to - 1] === "\n" ? to - 1 : to);
  return {
    from: node.from > 0 && /^\s*$/.test(documentText.slice(lineStart, node.from)) ? lineStart : node.from,
    to: Math.max(trimmed(node.to), trimmed(readTo)),
  };
}

function isStoryLocal(node: SyntaxNodeLike, read: ReadText): boolean {
  const begin = findChildByName(node, `${node.name}_begin`);
  if (!begin || !/^\s*local\b/.test(read(begin.from, begin.to))) return false;
  for (let n: SyntaxNodeLike | null = node; n; n = n.parent) {
    if (SPARKDOWN_ONLY.has(n.name) || SPARKDOWN_EXPRESSIONS.has(n.name)) return false;
  }
  return !inLuauFunction(node) && !luauReadingReportsAllAt(node, read);
}

const declarationKind = (node: SyntaxNodeLike, read: ReadText): "store" | "local" | undefined => {
  const store = storyStoreOf(node, read);
  if (store) return store.from === node.from && store.to === node.to ? "store" : undefined;
  return isStoryLocal(node, read) ? "local" : undefined;
};

export function storyDeclarationErrors(
  node: SyntaxNodeLike,
  documentText: string,
  cache?: LuauDocumentCache,
): DeclarationSyntaxErrors {
  const read: ReadText = (from, to) => documentText.slice(from, to);
  const kind = declarationKind(node, read);
  const none: DeclarationSyntaxErrors = { read: { from: node.from, to: node.to }, errors: [] };
  if (!kind) return none;
  for (let above = node.parent; above; above = above.parent) {
    if (VARIABLE_DEFINITION_NAMES.has(above.name) && declarationKind(above, read)) return none;
  }
  const docCache = cache ?? new LuauDocumentCache();
  const reading =
    kind === "store" ? storeErrors(node, documentText, read, docCache) : storyLocalRunOnErrors(node, documentText, docCache);
  const spanOf = ({ begin, end }: LuauSyntaxError["location"]): TextSpan => ({
    from: luauPositionOffset(begin, documentText, docCache),
    to: luauPositionOffset(end, documentText, docCache),
  });
  const errors = reading.errors.map((error) => {
    const { begin, end } = error.location;
    const start = { line: begin.line, character: begin.column };
    const last = syntaxErrorEnd(start, { line: end.line, character: end.column }, error.message, () => docCache.lineIndex(documentText).starts.length);
    const from = luauPositionOffset(begin, documentText, docCache);
    const span = { from, to: luauPositionOffset({ line: last.line, column: last.character }, documentText, docCache) };
    const about = [span];
    const sameFault: TextSpan[] = [];
    if (error.opener) about.push(spanOf(error.opener));
    if (error.ifElse) sameFault.push(spanOf(error.ifElse));
    if (error.awaiting) {
      const blank = /^[^\S\n]*/.exec(documentText.slice(from))![0].length;
      sameFault.push({ from: luauPositionOffset(error.awaiting.begin, documentText, docCache), to: Math.max(span.to, from + blank) });
    }
    return { ...span, message: error.message, ofString: !!error.ofString, about, sameFault };
  });
  return { read: readSpan(node, reading.readTo, documentText), errors };
}
