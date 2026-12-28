import type { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import GRAMMAR_DEFINITION from "../../../../../language/sparkdown.language-grammar.json";
import { isLuauDocument, isLuauFile, RUN_WRAPPER_SUFFIX, runWrapperName } from "../../../syntax/parser";
import { findExplicitChild, LUAU_NAME_SOURCE, luauNameAtStart, nodeNameSet } from "../../../syntax/ruleNames";
import { checkerReadsOnTo, isReadInOption, isReadLuau, luauReadingReportsAllAt } from "../../../typecheck/bridge/LuauUnitNodes";
import { nextLuauToken, readLuauExpressionAfter } from "../../../typecheck/bridge/readLuauAst";
import type { LuauDocumentCache } from "../../../typecheck/bridge/luauDocumentCache";
import type { PlainText, Reported } from "../../../types/diagnosticTypes";
import type { SparkdownNodeName } from "../../../types/documentTypes";

export interface LoweredReadingError {
  message: string;
  from: number;
  to: number;
}

export interface LuauValidationHost {
  readonly tree: Tree | undefined;
  readonly text: Text | undefined;
  readonly uri: string | undefined;
  readonly luauCache?: LuauDocumentCache;
  read(from: number, to: number): string;
  documentText(): string;
  error(worded: Reported | PlainText, from: number, to: number): void;
  markError(message: string, from: number, to: number): void;
  loweredReadingErrors(node: SyntaxNode | null): readonly LoweredReadingError[] | undefined;
  noteRead(from: number, to: number): void;
  noteLexed(from: number, to: number): void;
}

export const MISSING_EXPRESSION = "Expected identifier when parsing expression";
export const STRAY_OPTIONAL = "Expected type, got '?'";
export const MISSING_TYPE = "Expected type";

const LUAU_WHITESPACE_RUN = /^[ \t\r\n\v\f]+$/;
const LUAU_NAME_START = /[A-Za-z_]/;
const LUAU_TRIVIA = /\s+|--\[(=*)\[[\s\S]*?\]\1\]|--(?!\[=*\[)[^\n]*/y;
const LUAU_BLOCK_COMMENT_OPENER = /--\[=*\[/y;
const LUAU_TOKEN = new RegExp(
  String.raw`${LUAU_NAME_SOURCE}|(?:\d|\.\d)[\d._]*(?:[eE][+-]?)?\w*|\.\.\.|\.\.=?|\/\/=?|[=~<>]=|::|->|[+\-*/%^]=|\S`,
  "y",
);
const RUN_WRAPPER_END = RUN_WRAPPER_SUFFIX.slice("\n".length);

export const LUAU_NON_TYPE_KEYWORDS = new Set<string>(
  GRAMMAR_DEFINITION.variables.LUAU_NON_TYPE_KEYWORDS,
);

const LUAU_TRAILING_BLOCK_COMMENTS: SparkdownNodeName[] = [
  "LuauTypeTrailingBlockComment",
  "LuauUncallableValueTrailingBlockComment",
  "LuauCallableValueTrailingBlockComment",
];

const LUAU_BLOCK_COMMENT_OPENINGS: SparkdownNodeName[] = [
  "LuauBlockComment",
  ...LUAU_TRAILING_BLOCK_COMMENTS,
];

export const LUAU_BLOCK_COMMENT_NAMES: SparkdownNodeName[] = [
  ...LUAU_BLOCK_COMMENT_OPENINGS,
  "LuauTypeTrailingBlockCommentClose",
];

export const LUAU_BLOCK_COMMENT_OPENING = nodeNameSet(LUAU_BLOCK_COMMENT_OPENINGS);
const LUAU_BLOCK_COMMENT = nodeNameSet(LUAU_BLOCK_COMMENT_NAMES);
const LUAU_COMMENT = nodeNameSet([
  ...LUAU_BLOCK_COMMENT_NAMES,
  "LuauDocLineComment",
  "LuauLineComment",
]);

export function isRunWrapperEnd(host: LuauValidationHost, pos: number): boolean {
  const length = host.text?.length ?? 0;
  return (
    !!host.uri &&
    runWrapperName(host.uri) !== undefined &&
    pos === length - RUN_WRAPPER_END.length &&
    host.read(pos, length) === RUN_WRAPPER_END
  );
}

export function inLuauDocument(host: LuauValidationHost): boolean {
  return !!host.uri && isLuauDocument(host.uri);
}

export function inOptionReading(host: LuauValidationHost, node: SyntaxNode): boolean {
  return isReadInOption(node, (from, to) => host.read(from, to));
}

export function inPureLuau(host: LuauValidationHost, node: SyntaxNode): boolean {
  return luauReadingReportsAllAt(node, (from, to) => host.read(from, to), host.uri);
}

export function checkerReadsOnToInHost(
  host: LuauValidationHost,
  node: SyntaxNode,
  tokenFrom: number | undefined,
): boolean {
  if (host.uri && isLuauFile(host.uri)) return true;
  return checkerReadsOnTo(node, tokenFrom, (from, to) => host.read(from, to));
}

export function lexedTokenAfter(
  host: LuauValidationHost,
  pos: number,
  to?: number,
): { text: string; from: number } | null {
  const text = host.documentText();
  const got = nextLuauToken(pos, text, to, host.luauCache);
  host.noteLexed(pos, got ? got.from + got.text.length : (to ?? text.length));
  return got;
}

export function lexedExpressionAfter(
  host: LuauValidationHost,
  pos: number,
  to?: number,
): ReturnType<typeof readLuauExpressionAfter> {
  const reading = readLuauExpressionAfter(pos, host.documentText(), to, host.luauCache);
  host.noteLexed(pos, reading.readTo);
  return reading;
}

export function tokenAfterTrivia(
  host: LuauValidationHost,
  pos: number,
  to = host.text?.length ?? pos,
): string {
  const found = findTokenAfterTrivia(host, pos, to);
  host.noteRead(pos, found.text ? found.from + found.text.length : to);
  return found.text;
}

function findTokenAfterTrivia(host: LuauValidationHost, pos: number, to: number): { text: string; from: number } {
  for (;;) {
    if (pos >= to) return { text: "", from: pos };
    const char = host.read(pos, pos + 1);
    if (!char || isRunWrapperEnd(host, pos)) {
      return { text: "", from: pos };
    }
    if (/\s/.test(char)) {
      pos += 1;
      continue;
    }
    let node = host.tree?.resolveInner(pos, 1) ?? null;
    while (node && !LUAU_COMMENT.has(node.name)) {
      node = node.parent;
    }
    if (!node || node.to <= pos) {
      if (!LUAU_NAME_START.test(char)) {
        return { text: char, from: pos };
      }
      const lineTo = Math.min(to, host.text?.lineAt(pos).to ?? pos + 1);
      return { text: luauNameAtStart(host.read(pos, lineTo)) ?? char, from: pos };
    }
    pos = node.to;
  }
}

export function luauTokenAt(
  host: LuauValidationHost,
  pos: number,
  to = host.text?.length ?? pos,
): { text: string; from: number } | null | undefined {
  const token = findLuauToken(host, pos, to);
  host.noteRead(pos, token ? token.from + token.text.length : to);
  return token;
}

function findLuauToken(
  host: LuauValidationHost,
  pos: number,
  to: number,
): { text: string; from: number } | null | undefined {
  const rest = host.read(pos, to);
  let i = 0;
  for (;;) {
    LUAU_TRIVIA.lastIndex = i;
    const trivia = LUAU_TRIVIA.exec(rest);
    if (!trivia || !trivia[0]) break;
    i += trivia[0].length;
  }
  LUAU_BLOCK_COMMENT_OPENER.lastIndex = i;
  if (LUAU_BLOCK_COMMENT_OPENER.test(rest)) return undefined;
  LUAU_TOKEN.lastIndex = i;
  const token = LUAU_TOKEN.exec(rest);
  return token ? { text: token[0], from: pos + i } : null;
}

export function luauTokenAfter(
  host: LuauValidationHost,
  pos: number,
): { text: string | null; to: number } | undefined {
  const read = (from: number, to: number) => host.read(from, to);
  const got = luauTokenAt(host, pos);
  if (got === undefined) return undefined;
  if (got && !read(pos, got.from).includes("\n")) {
    return { text: got.text, to: got.from + got.text.length };
  }
  if (got) {
    const node = host.tree?.resolveInner(got.from, 1) ?? null;
    if (LUAU_NON_TYPE_KEYWORDS.has(got.text) || (node && isReadLuau(node, read))) {
      return { text: got.text, to: got.from + got.text.length };
    }
    return { text: null, to: host.text?.lineAt(got.from).from ?? got.from };
  }
  return { text: null, to: host.text?.length ?? pos };
}

export function missingTypeEnd(host: LuauValidationHost, from: number, to: number): number {
  const lineBreak = host.read(from, to).indexOf("\n");
  return lineBreak < 0 ? to : from + lineBreak + 1;
}

export function lineBreakEnd(host: LuauValidationHost, pos: number): number {
  const next = host.read(pos, pos + 2);
  return pos + (next.startsWith("\r\n") ? 2 : next.startsWith("\n") || next.startsWith("\r") ? 1 : 0);
}

export function startBeforeBlockComments(host: LuauValidationHost, pos: number): number | null {
  let skipped = false;
  for (;;) {
    while (pos > 0 && LUAU_WHITESPACE_RUN.test(host.read(pos - 1, pos))) {
      pos -= 1;
    }
    let node = host.tree?.resolveInner(pos, -1) ?? null;
    while (node && !LUAU_BLOCK_COMMENT.has(node.name)) {
      node = node.parent;
    }
    if (!node || node.from >= pos) {
      return skipped ? pos : null;
    }
    pos = node.from;
    skipped = true;
  }
}

export function endOfTokenBefore(host: LuauValidationHost, pos: number): number {
  const before = startBeforeBlockComments(host, pos) ?? pos;
  let end = before;
  while (end > 0 && LUAU_WHITESPACE_RUN.test(host.read(end - 1, end))) {
    end -= 1;
  }
  return end;
}

export function endsTrailingTypeComment(host: LuauValidationHost, pos: number): boolean {
  let node = host.tree?.resolveInner(pos, -1) ?? null;
  while (node && !LUAU_BLOCK_COMMENT_OPENING.has(node.name)) {
    node = node.parent;
  }
  if (node?.to !== pos) return false;
  const end = findExplicitChild(node, `${node.name}_end`);
  return end !== null && end.from === end.to;
}
