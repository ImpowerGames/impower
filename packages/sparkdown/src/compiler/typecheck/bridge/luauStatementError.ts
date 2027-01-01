import { readLuauBlock, readLuauStatementCandidate, luauPositionOffset, nextLuauToken } from "./readLuauAst";
import { LuauDocumentCache } from "./luauDocumentCache";
import type { SyntaxNode } from "@lezer/common";
import type { LuauStatementSource, ReadOptions } from "./luauReadTypes";
import type { Location } from "../luau/Location";
import type { Reported } from "../../types/diagnosticTypes";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { braceBodyParts } from "../../syntax/braceBlocks";
import { findChildByName } from "../../syntax/cstTraversal";
import { COMMENT, isListCommaName, NEUTRAL } from "../../syntax/ruleNames";

export interface LuauStatementError {
  message: string;
  report?: Reported;
  from: number;
  to: number;
}

interface CandidateScanContext {
  from: number;
  nodeEnd: number;
  bodyClose: number;
  lineEnd: number;
  to: number;
  trimmedEnd: number;
  next: { from: number; text: string } | null;
  documentText: string;
  cache?: LuauDocumentCache;
}

function resolveDocumentText(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  document: (() => string) | undefined,
): string {
  if (document) return document();
  let root = node;
  for (let parent = root.parent; parent; parent = root.parent) root = parent;
  return read(0, root.to);
}

function collectCandidateErrors(
  result: ReturnType<typeof readLuauStatementCandidate>,
  scan: CandidateScanContext,
): LuauStatementError[] | "extend" {
  const errors: LuauStatementError[] = [];
  let pastChunkEnd = false;
  for (const [index, error] of result.errors.entries()) {
    const found = locate(error, scan.documentText, scan.cache);
    const isPastEnd = BLOCK_KEYWORD_PAST_END.test(error.message);
    if (isPastEnd && found.from > scan.from && found.from >= scan.nodeEnd) break;
    if (pastChunkEnd && found.from >= scan.bodyClose) continue;
    pastChunkEnd ||= isPastEnd;
    if (ownedPastNodeEnd(result.statements, index, scan)) continue;
    if (!scan.next || found.from <= scan.next.from) {
      errors.push(found);
      continue;
    }
    const last = result.statements.findLast((statement) => statement.from < scan.nodeEnd)?.statement;
    if (!last || locate({ message: "", location: last.location }, scan.documentText, scan.cache).to <= scan.next.from) {
      continue;
    }
    if (found.from < scan.trimmedEnd || scan.to === scan.lineEnd) {
      errors.push(found);
      continue;
    }
    return "extend";
  }
  return errors;
}

function ownedPastNodeEnd(
  statements: readonly LuauStatementSource[],
  errorIndex: number,
  scan: CandidateScanContext,
): boolean {
  const owner = statements.findLast((statement) => statement.errorsFrom <= errorIndex);
  return owner !== undefined && owner.from > scan.from && owner.from >= scan.nodeEnd;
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

export function luauStatementErrorsWithin(
  node: SyntaxNode,
  limit: number,
  read: (from: number, to: number) => string,
  document?: () => string,
  cache = new LuauDocumentCache(),
): { errors: LuauStatementError[]; to: number; holdsStatement: boolean } {
  const documentText = resolveDocumentText(node, read, document);
  const own = readLuauStatementCandidate(node, documentText, node.from, limit, {}, cache);
  const after = nextLuauToken(limit, documentText, documentText.length, cache);
  const errors = own.errors.map((error) => {
    const found = locate(error, documentText, cache);
    if (!after || !GOT_EOF.test(found.message)) return found;
    const message = found.message.replace(GOT_EOF, () => `got '${after.text}'`);
    return { message, from: after.from, to: after.from + after.text.length };
  });
  return { errors, to: limit, holdsStatement: own.root.body.length > 0 };
}

export function luauStatementErrors(
  node: SyntaxNode,
  from: number,
  read: (from: number, to: number) => string,
  nodeEnd: number = from,
  document: (() => string) | undefined = undefined,
  cache?: LuauDocumentCache,
  options: ReadOptions = {},
): { errors: LuauStatementError[]; to: number; holdsStatement: boolean } {
  const docCache = cache ?? new LuauDocumentCache();
  const documentText = resolveDocumentText(node, read, document);
  let lineEnd = endOfLine(Math.max(from, nodeEnd - 1), read);
  const bodyClose = defineBodyCloseFrom(node);
  for (;;) {
    const next = nextLuauToken(lineEnd, documentText, documentText.length, docCache);
    const to = next ? endOfLine(next.from + next.text.length, read) : lineEnd;
    const text = read(from, to);
    const result = readLuauStatementCandidate(node, documentText, from, to, options, docCache);
    const collected = collectCandidateErrors(result, {
      from,
      nodeEnd,
      bodyClose,
      lineEnd,
      to,
      trimmedEnd: from + text.trimEnd().length,
      next,
      documentText,
      cache: docCache,
    });
    if (collected === "extend") {
      lineEnd = to;
      continue;
    }
    let end = nodeEnd;
    let holdsStatement = false;
    for (const statement of result.root.body) {
      const span = locate({ message: "", location: statement.location }, documentText, docCache);
      if (span.from >= nodeEnd) continue;
      holdsStatement = true;
      end = Math.max(end, span.to);
    }
    return { errors: collected, to: end, holdsStatement };
  }
}

function defineBodyCloseFrom(node: SyntaxNode): number {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name !== "LuauDefineBody") continue;
    const { end } = braceBodyParts(parent);
    return end && end.to > end.from ? end.from : Infinity;
  }
  return Infinity;
}

// value-level: a reading error's message, naming the token it found
const GOT_EOF = /got <eof>$/;

const BLOCK_KEYWORD_PAST_END = /^Expected <eof>, got '(?:end|else|elseif|until)'$/;

function locate(
  error: {
    message: string;
    report?: Reported;
    location: Location;
  },
  documentText: string,
  cache?: LuauDocumentCache,
): LuauStatementError {
  return {
    message: error.message,
    ...(error.report ? { report: error.report } : {}),
    from: luauPositionOffset(error.location.begin, documentText, cache),
    to: luauPositionOffset(error.location.end, documentText, cache),
  };
}

function endOfLine(pos: number, read: (from: number, to: number) => string): number {
  const CHUNK = 256;
  for (let at = pos; ; at += CHUNK) {
    const text = read(at, at + CHUNK);
    const nl = text.indexOf("\n");
    if (nl >= 0) return at + nl;
    if (text.length < CHUNK) return at + text.length;
  }
}
