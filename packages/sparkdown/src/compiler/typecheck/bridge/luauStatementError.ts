import { readLuauStatementCandidate, luauPositionOffset, nextLuauToken } from "./readLuauAst";
import { LuauDocumentCache } from "./luauDocumentCache";
import type { SyntaxNode } from "@lezer/common";
import type { ReadOptions } from "./luauReadTypes";
import type { Location } from "../luau/Location";
import { braceBodyParts } from "../../syntax/braceBlocks";

export interface LuauStatementError {
  message: string;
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
  for (const error of result.errors) {
    const found = locate(error, scan.documentText, scan.cache);
    const isPastEnd = BLOCK_KEYWORD_PAST_END.test(error.message);
    if (isPastEnd && found.from > scan.from && found.from >= scan.nodeEnd) break;
    if (pastChunkEnd && found.from >= scan.bodyClose) continue;
    pastChunkEnd ||= isPastEnd;
    if (ownedPastNodeEnd(result.root.body, error, scan)) continue;
    if (!scan.next || found.from <= scan.next.from) {
      errors.push(found);
      continue;
    }
    const last = lastStatementBefore(result.root.body, scan.nodeEnd, scan.documentText, scan.cache);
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

function ownedPastNodeEnd<T extends { location: Location }>(
  statements: T[],
  error: { message: string; location: Location },
  scan: CandidateScanContext,
): boolean {
  let owner = statementHolding(
    statements,
    error.location.begin,
    error.message.startsWith("Incomplete statement"),
  );
  const beginning = statementHolding(statements, error.location.begin, true);
  if (owner && beginning !== owner && comesBefore(owner.location.end, error.location.end)) {
    owner = beginning;
  }
  if (!owner) return false;
  const start = locate({ message: "", location: owner.location }, scan.documentText, scan.cache).from;
  return start > scan.from && start >= scan.nodeEnd;
}

export function luauStatementErrors(
  node: SyntaxNode,
  from: number,
  read: (from: number, to: number) => string,
  nodeEnd: number = from,
  document: (() => string) | undefined = undefined,
  cache?: LuauDocumentCache,
  options: ReadOptions = {},
): { errors: LuauStatementError[]; to: number } {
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
    for (const statement of result.root.body) {
      const span = locate({ message: "", location: statement.location }, documentText, docCache);
      if (span.from < nodeEnd) end = Math.max(end, span.to);
    }
    return { errors: collected, to: end };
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

const BLOCK_KEYWORD_PAST_END = /^Expected <eof>, got '(?:end|else|elseif|until)'$/;

function statementHolding<T extends { location: { begin: { line: number; column: number } } }>(
  statements: T[],
  at: { line: number; column: number },
  atStart: boolean,
): T | null {
  let holding: T | null = null;
  for (const statement of statements) {
    const begin = statement.location.begin;
    if (
      begin.line < at.line ||
      (begin.line === at.line && (begin.column < at.column || (atStart && begin.column === at.column)))
    ) {
      holding = statement;
    }
  }
  return holding;
}

function lastStatementBefore<T extends { location: Location }>(
  statements: T[],
  end: number,
  documentText: string,
  cache?: LuauDocumentCache,
): T | null {
  let last: T | null = null;
  for (const statement of statements) {
    if (locate({ message: "", location: statement.location }, documentText, cache).from < end) last = statement;
  }
  return last;
}

function comesBefore(a: { line: number; column: number }, b: { line: number; column: number }): boolean {
  return a.line < b.line || (a.line === b.line && a.column < b.column);
}

function locate(
  error: {
    message: string;
    location: Location;
  },
  documentText: string,
  cache?: LuauDocumentCache,
): LuauStatementError {
  return {
    message: error.message,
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
