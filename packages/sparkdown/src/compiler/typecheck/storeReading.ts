import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName } from "../utils/findChildByName";
import { nodeAt } from "../utils/nodeAt";
import { unclosedIslandEnd } from "../utils/storyIslands";
import { VARIABLE_DEFINITION_NAMES } from "../utils/variableDefinitionNames";
import { inLuauFunction, luauReadingReportsAllAt, SPARKDOWN_EXPRESSIONS, SPARKDOWN_ONLY, storyStoreOf } from "./LuauUnitNodes";
import { luauPositionOffset, readLuauBlock, readLuauStatementCandidate, type LuauSyntaxError } from "./readLuauAst";
import { lineCountOf, syntaxErrorEnd } from "./syntaxErrorRange";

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

function readDeclarationLine(declaration: SyntaxNodeLike, documentText: string, storyOnly = false): DeclarationReading {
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
    ? readLuauStatementCandidate(declaration, documentText, declaration.from, readTo, options)
    : readLuauBlock([declaration], documentText, false, options);
  const errors = reading.errors.filter(
    (error) => !error.sparkdown && !error.pastChunkEnd && (endsLine || !/got <eof>(?=;|$)/.test(error.message)),
  );
  return { story, errors, readTo };
}

function storeErrors(store: SyntaxNodeLike, documentText: string, read: ReadText): DeclarationReading {
  const reading = readDeclarationLine(store, documentText);
  const { story } = reading;
  if (reading.errors.length === 0) return reading;
  let statement = store;
  while (statement.parent) statement = statement.parent;
  const cut = unclosedIslandEnd(store, documentText) !== undefined;
  const errors = reading.errors.filter((error) => {
    const from = luauPositionOffset(error.location.begin, documentText);
    if (!cut && holdsDoubleQuotedInterpolation(statement, from, luauPositionOffset(error.location.end, documentText))) return false;
    if (story && from >= store.to) return true;
    const owner = storyStoreOf(nodeAt(statement, from, from < store.to ? 1 : -1), read);
    return from >= store.from && owner?.from === store.from && owner.to === store.to;
  });
  return { ...reading, errors };
}

function storyLocalRunOnErrors(local: SyntaxNodeLike, documentText: string): DeclarationReading {
  const reading = readDeclarationLine(local, documentText, true);
  return { ...reading, errors: reading.errors.filter((error) => luauPositionOffset(error.location.begin, documentText) >= local.to) };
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

export function storyDeclarationErrors(node: SyntaxNodeLike, documentText: string): DeclarationSyntaxErrors {
  const read: ReadText = (from, to) => documentText.slice(from, to);
  const kind = declarationKind(node, read);
  const none: DeclarationSyntaxErrors = { read: { from: node.from, to: node.to }, errors: [] };
  if (!kind) return none;
  for (let above = node.parent; above; above = above.parent) {
    if (VARIABLE_DEFINITION_NAMES.has(above.name) && declarationKind(above, read)) return none;
  }
  const reading = kind === "store" ? storeErrors(node, documentText, read) : storyLocalRunOnErrors(node, documentText);
  const spanOf = ({ begin, end }: LuauSyntaxError["location"]): TextSpan => ({
    from: luauPositionOffset(begin, documentText),
    to: luauPositionOffset(end, documentText),
  });
  const errors = reading.errors.map((error) => {
    const { begin, end } = error.location;
    const start = { line: begin.line, character: begin.column };
    const last = syntaxErrorEnd(start, { line: end.line, character: end.column }, error.message, () => lineCountOf(documentText));
    const from = luauPositionOffset(begin, documentText);
    const span = { from, to: luauPositionOffset({ line: last.line, column: last.character }, documentText) };
    const about = [span];
    const sameFault: TextSpan[] = [];
    if (error.opener) about.push(spanOf(error.opener));
    if (error.ifElse) sameFault.push(spanOf(error.ifElse));
    if (error.awaiting) {
      const blank = /^[^\S\n]*/.exec(documentText.slice(from))![0].length;
      sameFault.push({ from: luauPositionOffset(error.awaiting.begin, documentText), to: Math.max(span.to, from + blank) });
    }
    return { ...span, message: error.message, ofString: !!error.ofString, about, sameFault };
  });
  return { read: readSpan(node, reading.readTo, documentText), errors };
}
