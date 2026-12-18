import { isExplicitRuleName } from "../utils/explicitRuleNames";
import { continuesPastLine, isStoryHeaderOnlyLoop, isStoryStatementIsland, enclosingUnclosedIslandEnd, lastLineEnd, unclosedIslandEnd } from "../utils/storyIslands";

import type { SyntaxNode, Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName } from "../utils/findChildByName";
import { isTopLevelNode } from "../utils/topLevelNodes";
import { VALUE_EXPECTED_TOKENS } from "../lower/utils/statementBefore";
import {
  AstAttr,
  AstAttrType,
  AstExpr,
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprError,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprInstantiate,
  AstExprInterpString,
  AstExprLocal,
  AstExprSparkdownCallShorthand,
  AstExprSparkdownConditionalAlternator,
  AstExprSparkdownDivertTarget,
  AstExprSparkdownFlowArgument,
  AstExprSparkdownInterpString,
  AstExprSparkdownNew,
  AstExprSparkdownRegex,
  AstExprSparkdownStoryText,
  AstExprSparkdownSequentialAlternator,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstExprVarargs,
  AstGenericType,
  AstGenericTypePack,
  AstLocal,
  AstStat,
  AstStatAssign,
  AstStatBlock,
  AstStatBreak,
  AstStatCompoundAssign,
  AstStatContinue,
  AstStatError,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatFunction,
  AstStatIf,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatReturn,
  AstStatSparkdownChoose,
  AstStatSparkdownExplicit,
  AstStatSparkdownStore,
  AstStatTypeAlias,
  AstStatTypeFunction,
  AstStatWhile,
  AstType,
  AstTypeError,
  AstTypeFunction,
  AstTypeGroup,
  AstTypeIntersection,
  AstTypeOptional,
  AstTypePack,
  AstTypePackExplicit,
  AstTypePackGeneric,
  AstTypePackVariadic,
  AstTypeReference,
  AstTypeSingletonBool,
  AstTypeSingletonString,
  AstTypeTable,
  AstTypeTypeof,
  AstTypeUnion,
  BinaryOp,
  QuoteStyle,
  TableItemKind,
  UnaryOp,
  AstTableAccess,
  type AstArgumentName,
  type AstExprTableItem,
  type AstTableIndexer,
  type AstTableProp,
  type AstTypeList,
  type AstTypeOrPack,
  type SparkdownSource,
} from "./Ast";
import { Location, Position } from "./Location";
import { breaksAcrossLine, breaksStatement, COMMENT, endsStatementBefore, FLOW_HEADERS, LUAU_SCOPE_MODIFIERS, LUAU_STATEMENTS, NEUTRAL, isSparkdownExpression, SPARKDOWN_ONLY } from "./LuauUnitNodes";
import type { HotComment } from "./Module";
import { RUN_WRAPPER_SUFFIX } from "../utils/runWrapper";
import { scopeOf } from "../utils/declarationOnly";
import { rootLocalsOf } from "../utils/rootLocals";
import { containsUnreadToken, UNREAD_TOKENS } from "../utils/unreadTokens";
import { luauNameAtStart } from "../utils/luauName";
import { MALFORMED_NUMBER } from "../utils/numberLiteralMessages";

export interface LuauSyntaxError {
  location: Location;
  message: string;
  sparkdown?: true;
  pastChunkEnd?: Location;
  malformed?: MalformedConstruct;
  unread?: true;
  ofString?: true;
  opener?: Location;
  ifElse?: Location;
  awaiting?: Location;
}

export type MalformedConstruct = "type" | "annotation" | "expression" | "statement" | "declaration" | "attribute";

export interface TreeNodeRef {
  name: string;
  from: number;
  to: number;
}

export interface LuauStatementSource {
  statement: AstStat;
  nodes: TreeNodeRef[];
}

export interface LuauAstUnit {
  kind: "file" | "prelude" | "flow" | "block";
  root: AstStatBlock;
  errors: LuauSyntaxError[];
  hotcomments: HotComment[];
  statements: LuauStatementSource[];
  unreadStatements?: readonly { from: number; to: number }[];
  header?: TreeNodeRef;
  lines?: number[];
  key?: string;
}

export interface ReadOptions {
  unitLines?: boolean;
  eofOnNextLine?: boolean;
}

export interface LuauAstUnits {
  prelude: LuauAstUnit;
  flows: LuauAstUnit[];
}

export function statementAt(unit: LuauAstUnit, node: TreeNodeRef): AstStat | undefined {
  for (const source of unit.statements) {
    const first = source.nodes[0];
    if (first && first.from === node.from && first.name === node.name) return source.statement;
  }
  return undefined;
}

class LineIndex {
  readonly starts: number[];

  constructor(
    public text: string,
    starts?: number[],
  ) {
    this.starts = starts ?? [0];
    if (!starts) for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) this.starts.push(i + 1);
  }

  lineAt(offset: number): number {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  lineEnd(line: number): number {
    const next = this.starts[line + 1];
    return next === undefined ? this.text.length : next - 1;
  }

  position(offset: number): Position {
    const line = this.lineAt(offset);
    return new Position(line, offset - this.starts[line]!);
  }
}

class UnitLineIndex extends LineIndex {
  constructor(
    index: LineIndex,
    readonly lines: number[],
  ) {
    super(index.text, index.starts);
  }

  unitPosition(position: Position): Position {
    let lo = 0;
    let hi = this.lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lines[mid]! <= position.line) lo = mid;
      else hi = mid - 1;
    }
    return new Position(lo, position.column);
  }

  override position(offset: number): Position {
    return this.unitPosition(super.position(offset));
  }
}

let lastIndex: LineIndex | undefined;

function lineIndex(text: string): LineIndex {
  const last = lastIndex;
  if (last?.text === text) {
    last.text = text;
    return last;
  }
  const edit = editTo(indexEdit, text);
  indexEdit = undefined;
  lastIndex = last && edit ? editedLineIndex(last, text, edit) : new LineIndex(text);
  return lastIndex;
}

function editedLineIndex(last: LineIndex, text: string, edit: DocumentEdit): LineIndex {
  const old = last.text;
  const prefix = edit.from;
  const suffix = edit.suffix;
  const oldEnd = old.length - suffix;
  const newEnd = text.length - suffix;
  const delta = text.length - old.length;
  const oldStarts = last.starts;
  const kept = last.lineAt(prefix) + 1;
  const starts = oldStarts.slice(0, kept);
  for (let i = text.indexOf("\n", prefix); i >= 0 && i < newEnd; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  let from = kept;
  while (from < oldStarts.length && oldStarts[from]! <= oldEnd) from++;
  for (let i = from; i < oldStarts.length; i++) starts.push(oldStarts[i]! + delta);
  return new LineIndex(text, starts);
}

interface DocumentEdit {
  readonly text: string;
  readonly from: number;
  readonly suffix: number;
}

let indexEdit: DocumentEdit | undefined;
let aheadEdit: DocumentEdit | undefined;

export function noteLuauDocumentEdit(before: string, after: string, from: number, toA: number, toB: number): void {
  const suffix = before.length - toA;
  const valid = from >= 0 && from <= toA && from <= toB && suffix >= 0 && suffix === after.length - toB;
  indexEdit = valid ? followEdit(lastIndex?.text, indexEdit, before, after, from, suffix) : undefined;
  aheadEdit = valid ? followEdit(lastAhead?.text, aheadEdit, before, after, from, suffix) : undefined;
}

function followEdit(read: string | undefined, edit: DocumentEdit | undefined, before: string, after: string, from: number, suffix: number): DocumentEdit | undefined {
  if (edit && edit.text === before) return { text: after, from: Math.min(edit.from, from), suffix: Math.min(edit.suffix, suffix) };
  if (read !== undefined && read === before) return { text: after, from, suffix };
  return undefined;
}

function editTo(edit: DocumentEdit | undefined, text: string): DocumentEdit | undefined {
  return edit && edit.text === text ? edit : undefined;
}

type TokenKind =
  | "eof"
  | "unfinishedComment"
  | "name"
  | "keyword"
  | "symbol"
  | "attribute"
  | "attributeOpen"
  | "number"
  | "string"
  | "rawstring"
  | "interp"
  | "sparkdown"
  | "new"
  | "mark"
  | "store"
  | "choose"
  | "chooseThen"
  | "chooseEnd"
  | "flowArgument"
  | "unknown"
  | "break";

const SPARKDOWN_TOKENS: ReadonlySet<TokenKind> = new Set(["mark", "store", "choose", "chooseThen", "chooseEnd", "break", "sparkdown", "new"]);

const BLOCK_DELIMITERS: ReadonlySet<string> = new Set(["end", "else", "then", "do"]);

const CLOSERS: ReadonlySet<string> = new Set([")", "]", "}"]);


interface Token {
  kind: TokenKind;
  text: string;
  from: number;
  to: number;
  location: Location;
  node?: SyntaxNodeLike;
  source: number;
  story?: true;
  authoredEnd?: true;
  storyStatementEnd?: true;
  unclosedEnd?: true;
  loopHeaderEnd?: true;
  loopHeader?: true;
  methodColon?: true;
  authoredIsland?: number;
  unread?: true;
  lexemesOf?: { token: Token; count: number };
  broken?: true;
  malformedName?: { to: number; text: string; location: Location };
  section?: true;
  openInterpolations?: number[];
  written?: true;
  luauCodeStore?: true;
}


const KEYWORDS = new Set([
  "and",
  "break",
  "do",
  "else",
  "elseif",
  "end",
  "false",
  "for",
  "function",
  "if",
  "in",
  "local",
  "nil",
  "not",
  "or",
  "repeat",
  "return",
  "then",
  "true",
  "until",
  "while",
]);

const BLOCK_CLOSERS = new Set(["end", "else", "elseif", "until"]);

const BRACKET_CLOSERS = new Set([")", "]", "}", ">"]);

const LUAU_LOOPS = new Set(["LuauWhileLoop", "LuauForLoop"]);
const METHOD_COLON_RULES = new Set(["LuauLoopHeaderMethodColon", "LuauIfHeaderMethodColon", "LuauExpressionKeywordMethodAccessor"]);

const TYPE_KEYWORDS = new Set(["nil", "true", "false"]);

const IF_EXPRESSION_RULES = ["LuauTernaryExpression", "LuauTernaryElseifClause", "LuauElseOperator"];

function isIfExpressionKeyword(node: SyntaxNodeLike | undefined): boolean {
  let rule = node?.parent;
  while (rule && rule.name.includes("_")) rule = rule.parent;
  return !!rule && IF_EXPRESSION_RULES.some((name) => isExplicitRuleName(rule!.name, name));
}

const OWN_CLOSERS: Readonly<Record<string, ReadonlySet<string>>> = (() => {
  const end = new Set(["end"]);
  const branches = new Set(["end", "else", "elseif"]);
  const none = new Set<string>();
  return {
    LuauIfBlock: branches,
    LuauElseifBlock: branches,
    LuauElseBlock: end,
    LuauRepeatLoop: new Set(["until"]),
    LuauForLoop: end,
    LuauWhileLoop: end,
    LuauDoBlock: end,
    LuauFunctionBody: end,
    LuauFunctionDefinition: end,
    LuauFunctionTypeDeclaration: end,
    LuauMethodDefinition: end,
    LuauDefine: end,
    LuauAlternatorArms: end,
    LuauFunctionCallParameters: none,
    LuauFunctionParameters: none,
    LuauParenthetical: none,
    LuauPropertyIndexer: none,
    LuauTable: none,
    LuauDefineBody: none,
    LuauDefineBlock: none,
    LuauTableIndexDeclaration: none,
    LuauTypeofFunctionParameters: none,
    LuauSparkleHandlerClosure: none,
    LuauTypeFunctionParameters: none,
    LuauTypeTableStruct: none,
    LuauTypeTableIndexer: none,
    LuauNamedTypeArguments: none,
    LuauTypeGenerics: none,
    LuauGenericsDeclaration: none,
    LuauGenericsInstantiation: none,
  };
})();

const SYMBOLS = [
  "...",
  "..=",
  "//=",
  "..",
  "::",
  "==",
  "~=",
  "<=",
  ">=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "^=",
  "->",
  "//",
  "&&",
  "||",
  "!=",
  "+",
  "-",
  "*",
  "/",
  "%",
  "^",
  "#",
  "<",
  ">",
  "=",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  ";",
  ":",
  ",",
  ".",
  "|",
  "&",
  "?",
  "@",
  "!",
];

const QUOTED_STRING = /^Luau(DoubleQuoted|SingleQuoted)String$/;
const RAW_STRING = "LuauMultilineString";
const INTERPOLATED_STRING = "LuauInterpolatedString";
const NUMBER = /^LuauNumeric\w+$/;
const LINE_COMMENT = /^Luau(Doc)?LineComment$/;

function nameTest(pattern: RegExp): (node: SyntaxNodeLike) => boolean {
  const results: (boolean | undefined)[] = [];
  return (node) => {
    const id = (node as Partial<SyntaxNode>).type?.id;
    return id === undefined ? pattern.test(node.name) : (results[id] ??= pattern.test(node.name));
  };
}
const AWAITS_VALUE: ReadonlySet<string> = new Set([...VALUE_EXPECTED_TOKENS].filter((text) => text !== "in"));

const ERROR_NODES: ReadonlySet<string> = new Set(["ERROR_UNRECOGNIZED", "ERROR_INCOMPLETE"]);
const isErrorNode = (node: SyntaxNodeLike): boolean => ERROR_NODES.has(node.name);
const isQuotedString = nameTest(QUOTED_STRING);
const readsFromTree = (node: SyntaxNodeLike): boolean =>
  isQuotedString(node) ||
  node.name === RAW_STRING ||
  node.name === INTERPOLATED_STRING ||
  node.name === "LuauNewExpression" ||
  isSparkdownExpression(node) ||
  node.name === "LuauAssignmentOperation";
const isNumber = nameTest(NUMBER);
const isComment = nameTest(COMMENT);
const isNeutral = nameTest(NEUTRAL);
const isWhitespace = nameTest(/^(Newline|OptionalWhitespace|RequiredWhitespace|ExtraWhitespace|Whitespace)$/);

function isUnfinishedLongComment(node: SyntaxNodeLike, text: string): boolean {
  const long = /^--\[(=*)\[/.exec(text.slice(node.from, node.to));
  return long !== null && text.indexOf(`]${long[1]}]`, node.from + long[0].length) < 0;
}

const readsNoValueToken = (node: SyntaxNodeLike, text: string): boolean =>
  isWhitespace(node) || (isComment(node) && !isUnfinishedLongComment(node, text));

export function readsNoTokens(node: SyntaxNode): boolean {
  return !node.type.isError && !node.name.startsWith("Luau") && (!isNeutral(node) || isWhitespace(node));
}

const DOUBLE_QUOTED_INTERPOLATION = "LuauDoubleQuotedStringInterpolation";
const STORY_TEXT_LITERAL = "LuauStoryTextLiteral";
const STORY_TEXT_INTERPOLATION = "LuauStoryTextInterpolation";
const MISWRITTEN_STORY_TEXT = /^[ \t]*[`"']/;
const BACKTICK_INTERPOLATION = "LuauBacktickStringInterpolation";
const CALL_SHORTHANDS = new Set(["LuauDoubleQuotedFunctionCallShorthand", "LuauBacktickFunctionCallShorthand"]);

function trimmedRange(text: string, from: number, to: number): [number, number] {
  while (from < to && /\s/.test(text[from]!)) from++;
  while (to > from && /\s/.test(text[to - 1]!)) to--;
  return [from, to];
}

function returnSuffixSpan(text: string, index: LineIndex, from: number): { to: number; triviaEnd: number; unfinished?: number } {
  let to = index.lineEnd(index.lineAt(from));
  let at = from;
  while (at < to) {
    if (/\s/.test(text[at]!) || text[at] === ";") { at++; continue; }
    const long = /^--\[(=*)\[/.exec(text.slice(at, to));
    if (!long) {
      if (text.startsWith("--", at)) at = to;
      break;
    }
    const delimiter = `]${long[1]}]`;
    const close = text.indexOf(delimiter, at + long[0].length);
    if (close < 0) return { to: text.length, triviaEnd: text.length, unfinished: at };
    at = close + delimiter.length;
    to = index.lineEnd(index.lineAt(at));
  }
  return { to, triviaEnd: at };
}

class Tokenizer {
  readonly tokens: Token[] = [];
  readonly returnSourceLines: Location[] = [];
  readonly returnTriviaSpans: { from: number; to: number }[] = [];
  readonly hotcomments: HotComment[] = [];
  readonly storyIslandEnds: { from: number; end: number; source: number; loop?: true; continued?: true; unclosed?: true }[] = [];
  source = -1;
  luauThroughout = false;
  private closedBefore?: { at: number; owned: ReadonlySet<string> };
  private headerOnlyLoopEnd?: number;
  private lexedTo = -1;
  protected interpBraces: number[] = [];

  constructor(
    readonly text: string,
    readonly index: LineIndex,
  ) {}

  location(from: number, to: number): Location {
    return new Location(this.index.position(from), this.index.position(to));
  }

  private pushWhole(kind: TokenKind, from: number, to: number, node: SyntaxNodeLike): void {
    const cut = this.islandCut ?? null;
    if (cut === null || to <= cut) {
      this.push(kind, from, to, node);
      return;
    }
    let end = cut;
    if (this.text[end] === "\r") end++;
    if (this.text[end] === "\n") end++;
    this.lex(from, end);
    const last = this.tokens.at(-1);
    if (last && last.to > cut) this.wholePastCut = { token: last, cut };
  }

  wholePastCut?: { token: Token; cut: number };

  push(kind: TokenKind, from: number, to: number, node?: SyntaxNodeLike): void {
    if (kind === "symbol" && this.text.slice(from, to) === "@") kind = "attribute";
    const last = this.tokens[this.tokens.length - 1];
    const strayAfterName = last !== undefined && to > from && (last.malformedName
      ? last.malformedName.to === from && NAME_RUN_KINDS.has(kind)
      : last.to === from && kind === "attribute" && (last.kind === "name" || last.kind === "keyword"));
    if (strayAfterName) {
      const malformedName = { to, text: this.text.slice(last.from, to), location: this.location(last.from, to) };
      this.tokens[this.tokens.length - 1] = { ...last, malformedName };
      return;
    }
    if (last?.kind === "attribute" && last.text === "@" && last.to === from && to > from) {
      const text = this.text.slice(from, to);
      const glued: TokenKind | undefined = kind === "name" || kind === "keyword" ? "attribute" : kind === "symbol" && text === "[" ? "attributeOpen" : undefined;
      if (glued) {
        this.tokens[this.tokens.length - 1] = { ...last, kind: glued, text: last.text + text, to, location: this.location(last.from, to) };
        return;
      }
    }
    const token: Token = { kind, text: this.text.slice(from, to), from, to, location: this.location(from, to), source: this.source };
    if (node) token.node = node;
    const closed = this.closedBefore;
    const closer = (kind === "keyword" && BLOCK_CLOSERS.has(token.text)) || (kind === "symbol" && BRACKET_CLOSERS.has(token.text));
    if (closed?.at === this.tokens.length && closer && !closed.owned.has(token.text)) {
      token.unread = true;
    }
    if (this.headerOnlyLoopEnd === this.tokens.length) {
      token.loopHeader = true;
      this.headerOnlyLoopEnd = undefined;
    }
    const afterLocal = this.tokens[this.tokens.length - 1]?.kind === "keyword" && this.tokens[this.tokens.length - 1]!.text === "local";
    if (kind === "keyword" && !(afterLocal && token.text === "function") && this.atLocalName(token)) token.unread = true;
    this.tokens.push(token);
  }

  private atLocalName(token: Token): boolean {
    const isLocal = (t: Token | undefined) => t?.kind === "keyword" && t.text === "local";
    const last = this.tokens[this.tokens.length - 1];
    if (isLocal(last)) return true;
    if (last?.kind !== "symbol" || last.text !== ",") return false;
    if (token.location.begin.line !== last.location.end.line && !TYPE_KEYWORDS.has(token.text)) return false;
    for (let i = this.tokens.length - 2; i >= 0; i--) {
      const t = this.tokens[i]!;
      if (isLocal(t)) return true;
      if (t.kind === "symbol" && t.text === "=") return false;
      if (t.kind === "keyword" && !TYPE_KEYWORDS.has(t.text)) return false;
      if (t.kind !== "name" && t.kind !== "symbol" && t.kind !== "keyword" && t.kind !== "string") return false;
      if (t.kind === "name" && this.tokens[i + 1]?.kind === "name") return false;
    }
    return false;
  }

  synthetic(kind: TokenKind, text: string, at: number, written?: true): void {
    this.tokens.push({ kind, text, from: at, to: at, location: this.location(at, at), source: this.source, ...(written && { written }) });
  }

  private islandCut: number | null | undefined;

  read(node: SyntaxNodeLike): void {
    if (this.islandCut === undefined) {
      this.islandCut = enclosingUnclosedIslandEnd(node, this.text) ?? null;
      try {
        this.read(node);
      } finally {
        this.islandCut = undefined;
      }
      return;
    }
    if (this.islandCut !== null && node.from >= this.islandCut) return;
    if (node.from < this.lexedTo) {
      if (node.to <= this.lexedTo) return;
      if (!node.firstChild) {
        this.lex(this.lexedTo, node.to);
        return;
      }
    }
    const name = node.name;
    if (isErrorNode(node) && node.to > node.from) {
      this.lexSkipped(node);
      return;
    }
    if (isExplicitRuleName(name, "LuauReturnStatement")) {
      const cut = this.islandCut ?? null;
      const end = cut !== null && node.to > cut ? cut : node.to;
      const suffix = returnSuffixSpan(this.text, this.index, end);
      this.returnSourceLines.push(this.location(node.from, suffix.to));
      this.returnTriviaSpans.push({ from: end, to: suffix.triviaEnd });
    }
    if (isComment(node)) {
      this.comment(node);
      return;
    }
    if ((name === "LuauElseifKeyword" || name === "LuauElseKeyword") && isIfExpressionKeyword(node)) this.closedBefore = undefined;
    const [from, to] = trimmedRange(this.text, node.from, node.to);
    if (this.luauThroughout && isErrorNode(node)) {
      this.lex(from, to);
      return;
    }
    if (from === to) {
      const owned = isErrorNode(node) ? new Set<string>() : name.endsWith("_end") ? OWN_CLOSERS[name.slice(0, -"_end".length)] : undefined;
      if (owned) {
        const before = this.closedBefore?.at === this.tokens.length ? this.closedBefore.owned : undefined;
        this.closedBefore = { at: this.tokens.length, owned: before ? new Set([...owned].filter((c) => before.has(c))) : owned };
      }
      if (isErrorNode(node)) return;
    }
    if (name === "LuauTypeOperatorLineContinuation" && containsUnreadToken(node)) {
      const lexUnread = (start: number, end: number): void => {
        const first = this.tokens.length;
        this.lex(start, end);
        for (let i = first; i < this.tokens.length; i++) this.tokens[i]!.unread = true;
      };
      let at = from;
      const visit = (parent: SyntaxNodeLike): void => {
        for (let child = parent.firstChild; child; child = child.nextSibling) {
          if (child.to <= at) continue;
          if (child.from >= to) return;
          if (readsFromTree(child)) {
            lexUnread(at, Math.max(at, child.from));
            this.read(child);
            at = Math.max(at, child.to);
          } else {
            visit(child);
          }
        }
      };
      visit(node);
      lexUnread(at, to);
      return;
    }
    if (UNREAD_TOKENS.has(name)) {
      const first = this.tokens.length;
      this.lex(from, to);
      for (let i = first; i < this.tokens.length; i++) this.tokens[i]!.unread = true;
      return;
    }
    if (isSparkdownExpression(node)) {
      const cut = this.islandCut ?? null;
      if (to > from) this.push("sparkdown", from, cut !== null && to > cut ? cut : to, node);
      return;
    }
    if (name === "LuauNewExpression") {
      this.push("new", from, to, node);
      return;
    }
    if (name === "LuauExplicitStatementMark") {
      this.push("mark", from, to);
      return;
    }
    if (name === "LuauSparkdownExplicitStatement") {
      const first = this.tokens.length;
      this.readChildren(node);
      for (let i = first; i < this.tokens.length; i++) this.tokens[i]!.authoredIsland ??= node.to;
      let eof = node.to;
      if (this.text[eof - 1] === "\n") eof--;
      if (this.text[eof - 1] === "\r") eof--;
      if (this.tokens.length > first) eof = Math.max(eof, this.tokens[this.tokens.length - 1]!.to);
      const headerOnly: SyntaxNodeLike[] = [];
      for (let child = findChildByName(node, "LuauSparkdownExplicitStatement_content")?.firstChild ?? null; child; child = child.nextSibling) {
        if (child.name === "LuauSparkdownExplicitLoop" && isStoryHeaderOnlyLoop(child)) headerOnly.push(child);
      }
      for (const loop of headerOnly) {
        for (let i = first; i < this.tokens.length; i++) {
          const token = this.tokens[i]!;
          if (token.from >= loop.from && token.from < loop.to) token.loopHeader = true;
        }
      }
      this.tokens.push({ kind: "break", text: "", from: eof, to: eof, location: this.location(eof, eof), source: this.source, story: true, authoredEnd: true, ...(headerOnly.length ? { loopHeaderEnd: true as const } : {}) });
      return;
    }
    if (isStoryStatementIsland(node)) {
      const first = this.tokens.length;
      const unclosed = unclosedIslandEnd(node, this.text);
      const outerCut = this.islandCut;
      this.islandCut = unclosed ?? null;
      try {
        this.readChildren(node);
      } finally {
        this.islandCut = outerCut;
      }
      const end = unclosed ?? lastLineEnd(this.text, node.to);
      const loop = isStoryHeaderOnlyLoop(node);
      for (let i = first; i < this.tokens.length; i++) {
        this.tokens[i]!.authoredIsland ??= end;
        if (loop) this.tokens[i]!.loopHeader = true;
      }
      this.storyIslandEnds.push({ from: node.from, end, source: this.source, ...(loop ? { loop: true as const } : {}), ...(continuesPastLine(node, this.text) ? { continued: true as const } : {}), ...(unclosed !== undefined ? { unclosed: true as const } : {}) });
      return;
    }
    if (name === "LuauSparkdownChooseBlock_begin") {
      this.markKeyword("choose", node, "choose");
      return;
    }
    if (name === "LuauSparkdownChooseThenClause_begin") {
      this.markKeyword("chooseThen", node, "then");
      return;
    }
    if (name === "LuauSparkdownChooseBlock_end") {
      this.markKeyword("chooseEnd", node, "end");
      return;
    }
    if (endsStatementBefore(name, this.tokens[this.tokens.length - 1]?.text)) this.statementBreak(from, to);
    if (SPARKDOWN_ONLY.has(name)) return;
    if (name === "LuauScopeModifier") {
      const modifier = this.text.slice(from, to);
      if (LUAU_SCOPE_MODIFIERS.has(modifier)) this.lex(from, to);
      else if (modifier === "store") {
        this.push("store", from, to);
        let rule = node.parent;
        while (rule && rule.name.includes("_")) rule = rule.parent;
        if (rule?.name === "LuauVariableDefinition") this.tokens[this.tokens.length - 1]!.luauCodeStore = true;
      }
      return;
    }
    if (!name.startsWith("Luau") && !isNeutral(node)) return;
    if (isQuotedString(node)) {
      if (to > from) this.pushWhole("string", from, to, node);
      return;
    }
    if (name === RAW_STRING) {
      if (to > from) this.pushWhole("rawstring", from, to, node);
      return;
    }
    if (name === INTERPOLATED_STRING) {
      if (to > from) this.pushWhole("interp", from, to, node);
      return;
    }
    if (isNumber(node)) {
      if (to > from) this.pushWhole("number", from, to, node);
      return;
    }
    if (name === "LuauFunctionDefinition") {
      this.readFunctionDefinition(node);
      return;
    }
    const loopContent = LUAU_LOOPS.has(name) ? findChildByName(node, `${name}_content`) : undefined;
    if (loopContent !== undefined && !(loopContent && findChildByName(loopContent, "LuauDoBlock"))) {
      this.readHeaderOnlyLoop(node);
      return;
    }
    if (METHOD_COLON_RULES.has(name)) {
      this.readMethodColon(node);
      return;
    }
    this.readChildren(node);
  }

  private readMethodColon(node: SyntaxNodeLike): void {
    const first = this.tokens.length;
    this.readChildren(node);
    for (let i = first; i < this.tokens.length; i++) {
      if (this.tokens[i]!.text === ":") this.tokens[i]!.methodColon = true;
    }
  }

  private readHeaderOnlyLoop(node: SyntaxNodeLike): void {
    const first = this.tokens.length;
    this.readChildren(node);
    for (let i = first; i < this.tokens.length; i++) this.tokens[i]!.loopHeader = true;
    this.headerOnlyLoopEnd = this.tokens.length;
  }

  readChildren(node: SyntaxNodeLike, handle?: (child: SyntaxNodeLike) => boolean): void {
    let at = node.from;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      at = Math.max(at, this.lexedTo);
      if (child.from > at) this.lex(at, child.from);
      if (!handle?.(child)) this.read(child);
      at = Math.max(at, child.to);
    }
    at = Math.max(at, this.lexedTo);
    if (node.to > at) this.lex(at, node.to);
  }

  private lexSkipped(node: SyntaxNodeLike): void {
    const lineEnd = this.text.indexOf("\n", node.to - 1);
    const limit = Math.min(lineEnd < 0 ? this.text.length : lineEnd, node.parent?.to ?? node.to);
    const first = this.tokens.length;
    this.interpBraces = [];
    let i = Math.max(node.from, this.lexedTo);
    while (i < node.to) i = this.lexOne(i, Math.max(limit, node.to));
    this.lexedTo = i;
    for (let t = first; t < this.tokens.length; t++) this.tokens[t]!.unread = true;
  }

  private statementBreak(from: number, to: number): void {
    if (this.luauThroughout) return;
    const text = this.text.slice(from, Math.min(to, from + 256));
    if (!breaksStatement(text)) return;
    const at = this.attributesStart();
    const before = this.tokens[at - 1];
    if (!before || before.kind === "mark") return;
    const begin = at === this.tokens.length ? from : this.tokens[at]!.from;
    if (!breaksAcrossLine(this.text.slice(before.to, begin))) return;
    if (at === this.tokens.length) {
      this.push("break", from, from + luauNameAtStart(text)!.length);
      return;
    }
    this.tokens.splice(at, 0, { kind: "break", text: "", from: begin, to: begin, location: this.location(begin, begin), source: this.source });
  }

  private attributesStart(): number {
    const tokens = this.tokens;
    let at = tokens.length;
    for (;;) {
      const last = tokens[at - 1];
      if (!last) return at;
      if (last.kind === "attribute" && last.text !== "@") {
        at--;
        continue;
      }
      if (last.kind !== "symbol" || last.text !== "]") return at;
      let depth = 0;
      let open = at - 1;
      for (; open >= 0; open--) {
        const token = tokens[open]!;
        if (token.kind === "symbol" && token.text === "]") depth++;
        else if (((token.kind === "symbol" && token.text === "[") || token.kind === "attributeOpen") && --depth === 0) break;
      }
      if (open < 0 || tokens[open]!.kind !== "attributeOpen") return at;
      at = open;
    }
  }

  private markKeyword(kind: TokenKind, node: SyntaxNodeLike, keyword: string): void {
    const text = this.text.slice(node.from, node.to);
    const at = text.indexOf(keyword);
    if (at < 0) return;
    this.push(kind, node.from + at, node.from + at + keyword.length);
  }

  private readFunctionDefinition(node: SyntaxNodeLike): void {
    const content = findChildByName(node, "LuauFunctionDefinition_content");
    const body = content && findChildByName(content, "LuauFunctionBody");
    let listAt: number | undefined;
    if (content && body && !findChildByName(content, "LuauFunctionParameters")) {
      let last = body.prevSibling;
      while (last && NEUTRAL.test(last.name)) last = last.prevSibling;
      if (last) {
        const line = this.index.lineAt(Math.max(last.from, last.to - 1));
        if (COMMENT.test(last.name)) {
          if (this.index.lineAt(last.from) === line) listAt = last.from;
        } else if (!this.text.slice(last.to, this.index.lineEnd(line)).trim()) {
          listAt = last.to;
        }
      }
    }
    if (listAt === undefined) {
      this.readChildren(node);
      return;
    }
    const at = listAt;
    this.readChildren(node, (child) => {
      if (child.name !== "LuauFunctionDefinition_content") return false;
      this.readChildren(child, (part) => {
        if (part.name === "LuauFunctionBody") {
          this.synthetic("symbol", "(", at);
          this.synthetic("symbol", ")", at);
        }
        return false;
      });
      return true;
    });
  }

  private comment(node: SyntaxNodeLike): void {
    if (isUnfinishedLongComment(node, this.text)) {
      this.push("unfinishedComment", node.from, node.to);
      return;
    }
    if (!LINE_COMMENT.test(node.name)) return;
    const [from, to] = trimmedRange(this.text, node.from, node.to);
    const text = this.text.slice(from, to);
    if (!text.startsWith("--!")) return;
    this.hotcomments.push({ header: this.tokens.length === 0, location: this.location(from, to), content: byteString(utf8Encoder.encode(text.slice(3).trimEnd())) });
  }

  lex(from: number, to: number, openInterpolations: readonly number[] = []): void {
    this.interpBraces = [...openInterpolations];
    let i = from;
    while (i < to) i = this.lexOne(i, to);
  }

  lexOne(i: number, to: number): number {
    const text = this.text;
    const ch = text[i]!;
    if (/\s/.test(ch)) return i + 1;
    if (text.startsWith("--", i)) return skipComment(text, i, to);
    const long = /^\[(=*)\[/.exec(text.slice(i, i + 64));
    if (long) {
      const close = text.indexOf(`]${long[1]}]`, i + long[0].length);
      const end = close < 0 || close >= to ? to : close + long[1]!.length + 2;
      this.push("rawstring", i, end);
      return end;
    }
    const braces = this.interpBraces;
    if (ch === "{" && braces.length > 0) braces[braces.length - 1]!++;
    if (ch === "}" && braces.length > 0) {
      if (braces[braces.length - 1]! > 0) braces[braces.length - 1]!--;
      else {
        braces.pop();
        return this.interpSection(i, to);
      }
    }
    if (ch === "`") {
      const { end, opens } = sectionEnd(text, i, to);
      if (opens) return this.interpSection(i, to);
      this.push("string", i, end);
      return end;
    }
    if (ch === '"' || ch === "'") {
      let end = i + 1;
      while (end < to && text[end] !== ch && text[end] !== "\n") {
        if (text[end] !== "\\") end++;
        else if (text[end + 1] === "z") {
          end += 2;
          while (end < to && /[ \t-\r]/.test(text[end]!)) end++;
        } else if (text.startsWith("\r\n", end + 1)) end += 3;
        else end += 2;
      }
      end = Math.min(to, text[end] === ch ? end + 1 : end);
      this.push("string", i, end);
      return end;
    }
    const name = luauNameAtStart(text.slice(i, to));
    if (name) {
      this.push(KEYWORDS.has(name) ? "keyword" : "name", i, i + name.length);
      return i + name.length;
    }
    const number = /^(?:0[xXbB][0-9A-Za-z_]*|(?:[0-9][0-9_]*\.?[0-9_]*|\.[0-9][0-9_]*)(?:[eE][+-]?[0-9_]*)?[0-9A-Za-z_]*)/.exec(text.slice(i, to));
    if (number && /^\.?[0-9]/.test(text.slice(i, i + 2))) {
      this.push("number", i, i + number[0].length);
      return i + number[0].length;
    }
    const symbol = SYMBOLS.find((s) => text.startsWith(s, i) && i + s.length <= to);
    if (symbol) {
      this.push("symbol", i, i + symbol.length);
      return i + symbol.length;
    }
    const code = text.codePointAt(i)!;
    const length = code > 0xffff ? 2 : 1;
    this.push("unknown", i, i + length);
    return i + length;
  }

  private interpSection(i: number, to: number): number {
    const { end, opens, finished } = sectionEnd(this.text, i, to);
    this.push("interp", i, end);
    const token = this.tokens[this.tokens.length - 1]!;
    token.section = true;
    if (!finished) token.broken = true;
    if (opens) this.interpBraces.push(0);
    return end;
  }
}

function sectionEnd(text: string, at: number, to: number): { end: number; opens: boolean; finished: boolean } {
  let end = at + 1;
  while (end < to && text[end] !== "`" && text[end] !== "{" && text[end] !== "\n") {
    if (text[end] !== "\\") end++;
    else if (text.startsWith("u{", end + 1)) end += 3;
    else if (text[end + 1] === "z") {
      end += 2;
      while (end < to && /[ \t-\r]/.test(text[end]!)) end++;
    } else if (text.startsWith("\r\n", end + 1)) end += 3;
    else end += 2;
  }
  if (end >= to || text[end] === "\n") return { end: Math.min(end, to), opens: false, finished: false };
  return { end: end + 1, opens: text[end] === "{", finished: true };
}

function appendAll<T>(target: T[], items: readonly T[]): void {
  for (const item of items) target.push(item);
}

export function skipComment(text: string, at: number, to: number): number {
  const long = /^--\[(=*)\[/.exec(text.slice(at, at + 64));
  if (long) {
    const close = text.indexOf(`]${long[1]}]`, at + long[0].length);
    return close < 0 || close >= to ? to : close + long[1]!.length + 2;
  }
  const end = text.indexOf("\n", at);
  return end < 0 || end > to ? to : end;
}

function describe(token: Token): string {
  if (token.story && token.kind !== "keyword") return "<eof>";
  switch (token.kind) {
    case "attribute":
      return `'${token.text.slice(1)}'`;
    case "eof":
      return "<eof>";
    case "unfinishedComment":
      return "unfinished comment";
    case "string":
    case "rawstring":
      if (token.text.startsWith("`")) return isFinished(token) ? token.text : "malformed string";
      return `"${token.text.replace(/^\[=*\[|^["']|["']$|\]=*\]$/g, "")}"`;
    case "interp":
      return token.broken || (!token.lexemesOf && !token.section && token.text.startsWith("`") && !isFinished(token)) ? "malformed string" : token.text;
    default:
      return `'${token.text}'`;
  }
}

function describeKind(token: Token): string {
  switch (token.kind) {
    case "name":
      return "identifier";
    case "number":
      return "number";
    case "string":
    case "rawstring":
      return "string";
    case "eof":
      return "<eof>";
    case "interp":
      if (token.broken || (!token.lexemesOf && !token.section && token.text.startsWith("`") && !isFinished(token))) return "malformed string";
      if (token.node) return stringPartNodes(token.node, BACKTICK_INTERPOLATION).length > 0 ? "the beginning of an interpolated string" : "interpolated string";
      if (token.text.startsWith("`")) return "the beginning of an interpolated string";
      return token.text.endsWith("{") ? "the middle of an interpolated string" : "the end of an interpolated string";
    default:
      return `'${token.text}'`;
  }
}

const utf8Encoder = new TextEncoder();

function byteString(bytes: ArrayLike<number>): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]!);
  return out;
}

function unescape(ch: string): number {
  switch (ch) {
    case "a":
      return 0x07;
    case "b":
      return 0x08;
    case "f":
      return 0x0c;
    case "n":
      return 0x0a;
    case "r":
      return 0x0d;
    case "t":
      return 0x09;
    case "v":
      return 0x0b;
    default:
      return ch.charCodeAt(0);
  }
}

function utf8(code: number): number[] | undefined {
  if (code < 0x80) return [code];
  if (code < 0x800) return [0xc0 | (code >>> 6), 0x80 | (code & 0x3f)];
  if (code < 0x10000) return [0xe0 | (code >>> 12), 0x80 | ((code >>> 6) & 0x3f), 0x80 | (code & 0x3f)];
  if (code < 0x110000) return [0xf0 | (code >>> 18), 0x80 | ((code >>> 12) & 0x3f), 0x80 | ((code >>> 6) & 0x3f), 0x80 | (code & 0x3f)];
  return undefined;
}

function quotedValue(raw: string): string | undefined {
  const bytes = utf8Encoder.encode(raw);
  const out: number[] = [];
  const isHex = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
  const hexValue = (c: number) => (c <= 57 ? c - 48 : (c | 0x20) - 87);
  for (let i = 0; i < bytes.length; ) {
    if (bytes[i] !== 0x5c) {
      out.push(bytes[i]!);
      i++;
      continue;
    }
    if (i + 1 === bytes.length) return undefined;
    const escape = bytes[i + 1]!;
    i += 2;
    if (escape === 0x0a) out.push(0x0a);
    else if (escape === 0x0d) {
      out.push(0x0a);
      if (bytes[i] === 0x0a) i++;
    } else if (escape === 0) return undefined;
    else if (escape === 0x78) {
      if (i + 2 > bytes.length || !isHex(bytes[i]!) || !isHex(bytes[i + 1]!)) return undefined;
      out.push(hexValue(bytes[i]!) * 16 + hexValue(bytes[i + 1]!));
      i += 2;
    } else if (escape === 0x7a) {
      while (i < bytes.length && (bytes[i] === 0x20 || (bytes[i]! >= 0x09 && bytes[i]! <= 0x0d))) i++;
    } else if (escape === 0x75) {
      if (i + 3 > bytes.length || bytes[i] !== 0x7b) return undefined;
      i++;
      if (bytes[i] === 0x7d) return undefined;
      let code = 0;
      for (let j = 0; j < 16; j++) {
        if (i === bytes.length) return undefined;
        if (bytes[i] === 0x7d) break;
        if (!isHex(bytes[i]!)) return undefined;
        code = (16 * code + hexValue(bytes[i]!)) >>> 0;
        i++;
      }
      if (i === bytes.length || bytes[i] !== 0x7d) return undefined;
      i++;
      const encoded = utf8(code);
      if (!encoded) return undefined;
      out.push(...encoded);
    } else if (escape >= 0x30 && escape <= 0x39) {
      let code = escape - 0x30;
      for (let j = 0; j < 2; j++) {
        if (i === bytes.length || bytes[i]! < 0x30 || bytes[i]! > 0x39) break;
        code = 10 * code + (bytes[i]! - 0x30);
        i++;
      }
      if (code > 0xff) return undefined;
      out.push(code);
    } else {
      out.push(unescape(String.fromCharCode(escape)));
    }
  }
  return byteString(out);
}

function rawValue(text: string): string {
  const open = /^\[=*\[/.exec(text)?.[0] ?? "[[";
  const close = open.replace(/\[/g, "]");
  let body = text.slice(open.length, text.endsWith(close) ? text.length - close.length : text.length);
  if (body.startsWith("\r\n")) body = body.slice(2);
  else if (body.startsWith("\n")) body = body.slice(1);
  body = body.replace(/\r\n/g, "\n");
  const nul = body.indexOf("\0");
  if (nul >= 0) body = body.slice(0, nul);
  return byteString(utf8Encoder.encode(body));
}

const ULLONG_MAX = (1n << 64n) - 1n;

function numberValue(text: string): number | undefined {
  const data = text.replaceAll("_", "");
  if (/^0[bB]./.test(data)) {
    const digits = data.slice(2);
    if (!/^[01]+$/.test(digits)) return undefined;
    const value = BigInt(`0b${digits}`);
    return Number(value > ULLONG_MAX ? ULLONG_MAX : value);
  }
  if (/^0[xX]./.test(data)) {
    const digits = data.slice(2);
    if (!/^[0-9a-fA-F]+$/.test(digits)) return undefined;
    const value = BigInt(`0x${digits}`);
    return Number(value > ULLONG_MAX ? ULLONG_MAX : value);
  }
  const match = /^(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/.exec(data);
  if (!match || match[0].length !== data.length) return undefined;
  return Number(match[0]);
}

interface BinaryOpPriority {
  left: number;
  right: number;
}

const BINARY_PRIORITY: readonly BinaryOpPriority[] = [
  { left: 6, right: 6 },
  { left: 6, right: 6 },
  { left: 7, right: 7 },
  { left: 7, right: 7 },
  { left: 7, right: 7 },
  { left: 7, right: 7 },
  { left: 10, right: 9 },
  { left: 5, right: 4 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 3, right: 3 },
  { left: 2, right: 2 },
  { left: 1, right: 1 },
];

const UNARY_PRIORITY = 8;

const BINARY_OPS = new Map<string, BinaryOp>([
  ["+", BinaryOp.Add],
  ["-", BinaryOp.Sub],
  ["*", BinaryOp.Mul],
  ["/", BinaryOp.Div],
  ["//", BinaryOp.FloorDiv],
  ["%", BinaryOp.Mod],
  ["^", BinaryOp.Pow],
  ["..", BinaryOp.Concat],
  ["~=", BinaryOp.CompareNe],
  ["==", BinaryOp.CompareEq],
  ["<", BinaryOp.CompareLt],
  ["<=", BinaryOp.CompareLe],
  [">", BinaryOp.CompareGt],
  [">=", BinaryOp.CompareGe],
]);

const COMPOUND_OPS = new Map<string, BinaryOp>([
  ["+=", BinaryOp.Add],
  ["-=", BinaryOp.Sub],
  ["*=", BinaryOp.Mul],
  ["/=", BinaryOp.Div],
  ["//=", BinaryOp.FloorDiv],
  ["%=", BinaryOp.Mod],
  ["^=", BinaryOp.Pow],
  ["..=", BinaryOp.Concat],
]);

const CONFUSABLE_BINARY_OPS = new Map<string, [BinaryOp, string]>([
  ["&&", [BinaryOp.And, "and"]],
  ["||", [BinaryOp.Or, "or"]],
  ["!=", [BinaryOp.CompareNe, "~="]],
]);

interface Name {
  name: string;
  location: Location;
}

interface Binding {
  name: Name;
  annotation: AstType | undefined;
  isConst: boolean;
}

interface FunctionState {
  vararg: boolean;
  loopDepth: number;
  luau?: boolean;
}

interface ReadContext {
  text: string;
  index: LineIndex;
}

const ERROR_NAME = "%error-id%";

const RECURSION_LIMIT = 1000;
const TYPE_LENGTH_LIMIT = 1000;
const ERROR_LIMIT = 100;

class FatalReadError extends Error {
  constructor(
    readonly location: Location,
    message: string,
  ) {
    super(message);
  }
}

const AT_NAME_RULE = "a name may hold an '@' only between two letters, digits or '_'";

const NAME_RUN_KINDS = new Set<TokenKind>(["attribute", "name", "keyword", "number"]);

const ATTRIBUTES = new Map<string, AstAttrType>([
  ["checked", AstAttrType.Checked],
  ["native", AstAttrType.Native],
  ["deprecated", AstAttrType.Deprecated],
]);

function isConstantLiteral(expr: AstExpr): boolean {
  return expr instanceof AstExprConstantNil || expr instanceof AstExprConstantBool || expr instanceof AstExprConstantNumber || expr instanceof AstExprConstantString;
}

function isLiteralTable(expr: AstExpr): boolean {
  if (!(expr instanceof AstExprTable)) return false;
  for (const item of expr.items) {
    if (item.kind === TableItemKind.General) return false;
    if (!isConstantLiteral(item.value) && !isLiteralTable(item.value)) return false;
  }
  return true;
}

function deprecatedArgsErrors(attrLoc: Location, args: AstExpr[]): [Location, string][] {
  if (args.length === 0) return [];
  if (args.length > 1) return [[attrLoc, "@deprecated can be parametrized only by 1 argument"]];
  const arg = args[0]!;
  if (!(arg instanceof AstExprTable)) return [[arg.location, "Unknown argument type for @deprecated"]];
  const errors: [Location, string][] = [];
  for (const item of arg.items) {
    if (item.kind === TableItemKind.Record) {
      const key = (item.key as AstExprConstantString).value;
      if (key !== "use" && key !== "reason") {
        errors.push([item.key!.location, `Unknown argument '${key}' for @deprecated. Only string constants for 'use' and 'reason' are allowed`]);
      } else if (!(item.value instanceof AstExprConstantString)) {
        errors.push([item.value.location, `Only constant string allowed as value for '${key}'`]);
      }
    } else {
      errors.push([item.value.location, "Only constants keys 'use' and 'reason' are allowed for @deprecated attribute"]);
    }
  }
  return errors;
}

interface OpenBlock {
  begin: Token | undefined;
  ended: boolean;
}

interface StatementSpan {
  tokens: Token[];
  first: number;
  end: number;
  errorsFrom: number;
  errorsTo: number;
}

class Parser {
  private pos = 0;
  readonly errors: LuauSyntaxError[] = [];
  readonly sourceDependencies = new Set<string>();
  private readonly functionStack: FunctionState[] = [{ vararg: true, loopDepth: 0 }];
  private readonly localMap = new Map<string, AstLocal | undefined>();
  private readonly localStack: AstLocal[] = [];
  private eof: Token;
  private blockDepth = 0;
  private recursionCounter = 0;
  private recursionContext = "block";
  private typeFunctionDepth = 0;
  private readonly declaredExportBindings = new Map<string, Location>();
  private hasModuleReturn = false;
  private returnFunction?: FunctionState;
  private sparkdownDepth = 0;
  private stringError = false;
  private pastChunkEnd: Location | undefined;
  private readonly blocks: OpenBlock[] = [];
  private closedBlock: OpenBlock | undefined;
  private readonly luauClosed = new Set<Token>();
  private attributeListDepth = 0;
  private reports = 0;
  private errorPos = -1;
  private errorLine = -1;
  private expectedPos = -1;
  private skippedPos = -1;
  private valuePos = -1;
  private statementState: { begin: Position; hasError: boolean; startsAtError: boolean } | undefined;
  private followerStart: Position | undefined;
  private statementErrorBegin: Position | undefined;
  private readonly abandonedClosers: { text: string }[] = [];
  private endMismatchSuspect: Token | undefined;
  private readonly statementSpans: StatementSpan[][] = [];
  private readonly errorsAtUnread = new Set<number>();
  private readonly malformedNamesRead = new Set<number>();
  readonly unreadStatements: { from: number; to: number }[] = [];

  recordDepth = -1;
  storyFunctions = 1;
  eofOnNextLine = false;
  readonly statements: { statement: AstStat; first: number; end: number }[] = [];

  constructor(
    private tokens: Token[],
    private readonly ctx: ReadContext,
    private previous: Location,
    eofAt?: Position,
  ) {
    const last = tokens[tokens.length - 1];
    const end = eofAt ?? (last ? last.location.end : previous.end);
    this.eof = { kind: "eof", text: "", from: last?.to ?? 0, to: last?.to ?? 0, location: new Location(end, end), source: -1 };
    this.unitTokens = tokens;
  }

  private readonly unitTokens: readonly Token[];

  private current(): Token {
    return this.tokens[this.pos] ?? this.eof;
  }

  private rejected(): Token {
    const lexemes = this.interpLexemes(this.current());
    if (lexemes) this.tokens.splice(this.pos, 1, ...lexemes);
    return this.current();
  }

  private lookahead(): Token {
    return this.tokens[this.pos + 1] ?? this.eof;
  }

  private next(): void {
    const token = this.tokens[this.pos];
    if (token) {
      if (token.malformedName && !this.malformedNamesRead.has(token.from)) {
        this.malformedNamesRead.add(token.from);
        this.report(token.malformedName.location, `'${token.malformedName.text}' is not a name: ${AT_NAME_RULE}`);
      }
      this.previous = token.location;
      this.pos++;
    }
  }

  private previousLocation(): Location {
    return this.previous;
  }

  recordSourceDependency(from: number, to: number): void {
    this.sourceDependencies.add(JSON.stringify([
      this.ctx.index.position(from), this.ctx.index.position(to), this.ctx.text.slice(from, to),
    ]));
  }

  private is(text: string, token = this.current()): boolean {
    return (token.kind === "symbol" || token.kind === "keyword") && token.text === text;
  }

  private isName(token = this.current()): boolean {
    return token.kind === "name";
  }

  private withTokens<T>(tokens: Token[], end: Location, read: () => T): T {
    const saved = { tokens: this.tokens, pos: this.pos, previous: this.previous, eof: this.eof };
    this.tokens = tokens;
    this.pos = 0;
    this.eof = { kind: "eof", text: "", from: 0, to: 0, location: end, source: -1 };
    try {
      return read();
    } finally {
      this.tokens = saved.tokens;
      this.pos = saved.pos;
      this.previous = saved.previous;
      this.eof = saved.eof;
    }
  }

  private report(location: Location, message: string, malformed?: MalformedConstruct): void {
    this.reports++;
    const aboutRead = !location.begin.equals(location.end) && !location.end.gt(this.previousLocation().end) && this.pos > 0;
    const errorPos = aboutRead ? this.pos - 1 : this.pos;
    if (errorPos >= this.errorPos) {
      this.errorPos = errorPos;
      this.errorLine = location.end.line;
    }
    const last = this.errors[this.errors.length - 1];
    if (last && last.location.equals(location)) return;
    const error: LuauSyntaxError = { location, message };
    const follows = this.followerStart !== undefined && location.begin.equals(this.followerStart);
    const statement = this.statementState;
    if (statement && !statement.hasError) {
      statement.hasError = true;
      statement.startsAtError = location.begin.equals(statement.begin);
    }
    const recovering = statement?.startsAtError === true && location.begin.gt(statement.begin);
    const consequence = recovering || (this.statementErrorBegin !== undefined && !location.begin.gt(this.statementErrorBegin));
    const boundedStoryEnd = (!this.currentFunction().luau || this.current().unclosedEnd === true) && this.current().kind === "break" && this.current().authoredEnd === true;
    malformed ??= this.attributeListDepth > 0 ? "attribute" : undefined;
    malformed ??= (boundedStoryEnd && this.current().loopHeaderEnd) || this.current().loopHeader ? "statement" : undefined;
    malformed ??= this.current().methodColon ? "expression" : undefined;
    const sparkdownOwned = this.sparkdownDepth > 0 && malformed !== "attribute";
    const atSparkdown = !boundedStoryEnd && (SPARKDOWN_TOKENS.has(this.current().kind) || (this.current().story && this.current().kind === "keyword")) && !(this.current().story && (malformed === "type" || malformed === "annotation" || malformed === "attribute"));
    if (malformed && !follows && !consequence && !sparkdownOwned && !atSparkdown && !this.atAbandonedCloser()) {
      error.malformed = malformed;
      this.statementErrorBegin = location.begin;
    }
    if (this.stringError) error.ofString = true;
    else if (atSparkdown) error.sparkdown = true;
    if (this.pastChunkEnd) error.pastChunkEnd = this.pastChunkEnd;
    if (this.tokens[errorPos]?.unread) this.errorsAtUnread.add(this.errors.length);
    const before = this.tokens[errorPos - 1];
    if (!aboutRead && before && AWAITS_VALUE.has(before.text)) error.awaiting = before.location;
    this.errors.push(error);
    if (this.errors.length >= ERROR_LIMIT) throw new FatalReadError(location, `Reached error limit (${ERROR_LIMIT})`);
  }

  private atAbandonedCloser(): boolean {
    const current = this.current();
    return current.kind === "symbol" && this.abandonedClosers.some((closer) => closer.text === current.text);
  }

  private markUnreadErrors(span: StatementSpan, recovery: boolean): boolean {
    const nested = this.statementSpans.pop() ?? [];
    let unread = recovery;
    const own = (e: number) => !nested.some((inner) => inner.errorsFrom <= e && e < inner.errorsTo);
    for (let e = span.errorsFrom; e < span.errorsTo && !unread; e++) if (this.errorsAtUnread.has(e) && own(e)) unread = true;
    let n = 0;
    for (let i = span.first; i < span.end && !unread; i++) {
      while (n < nested.length && (nested[n]!.tokens !== span.tokens || nested[n]!.end <= i)) n++;
      const inner = nested[n];
      if (inner && inner.first <= i) {
        i = inner.end - 1;
        continue;
      }
      if (span.tokens[i]?.unread) unread = true;
    }
    const last = span.tokens[span.end - 1];
    const after = span.tokens[span.end];
    if (after?.unread && last && after.location.begin.line === last.location.end.line) unread = true;
    if (unread) {
      for (let e = span.errorsFrom; e < span.errorsTo; e++) if (own(e)) this.errors[e]!.unread = true;
      const first = span.tokens[span.first];
      if (first && last) this.unreadStatements.push({ from: first.from, to: last.to });
    }
    this.statementSpans[this.statementSpans.length - 1]?.push(span);
    return unread;
  }

  private incrementRecursionCounter(context: string): void {
    this.recursionCounter++;
    this.recursionContext = context;
    if (this.recursionCounter > RECURSION_LIMIT) {
      throw new FatalReadError(this.current().location, `Exceeded allowed recursion depth; simplify your ${context} to make the code compile`);
    }
  }

  fatalError(caught: unknown): LuauSyntaxError {
    if (caught instanceof FatalReadError) return { location: caught.location, message: caught.message };
    const stackExhausted = caught instanceof RangeError || (caught instanceof Error && caught.name === "InternalError"); // not a node name
    if (!stackExhausted) throw caught;
    return { location: this.current().location, message: `Exceeded allowed recursion depth; simplify your ${this.recursionContext} to make the code compile` };
  }

  private reportExprError(location: Location, expressions: AstExpr[], message: string, malformed?: MalformedConstruct): AstExprError {
    this.report(location, message, malformed);
    return new AstExprError(location, expressions, this.errors.length - 1);
  }

  private reportStringError(location: Location, expressions: AstExpr[], message: string, malformed?: MalformedConstruct): AstExprError {
    this.stringError = true;
    try {
      return this.reportExprError(location, expressions, message, malformed);
    } finally {
      this.stringError = false;
    }
  }

  private reportStatError(location: Location, expressions: AstExpr[], statements: AstStat[], message: string, malformed?: MalformedConstruct): AstStatError {
    this.report(location, message, malformed);
    return new AstStatError(location, expressions, statements, this.errors.length - 1);
  }

  private reportTypeError(location: Location, types: AstType[], message: string, malformed?: MalformedConstruct): AstTypeError {
    this.report(location, message, malformed);
    return new AstTypeError(location, types, false, this.errors.length - 1);
  }

  private expectAndConsume(text: string, context?: string, malformed?: MalformedConstruct): boolean {
    if (this.is(text)) {
      this.nextExpected();
      return true;
    }
    this.expectAndConsumeFail(text, context, malformed);
    if (this.is(text, this.lookahead())) {
      this.next();
      this.nextExpected();
    }
    return false;
  }

  private nextExpected(): void {
    this.expectedPos = this.pos;
    this.next();
  }

  private standsAtError(): boolean {
    if (this.errorPos < 0) return false;
    const at = this.errorPos === this.pos || this.errorPos === this.skippedPos || (this.errorPos === this.pos - 1 && this.expectedPos !== this.errorPos);
    return at && this.tokens[this.errorPos]?.text !== ";";
  }

  private isAnnotationColon(): boolean {
    if (!this.is("::")) return false;
    const before = this.tokens[this.pos - 1];
    if (!before) return false;
    return before.kind === "name" || this.is(")", before) || this.is("local", before) || before.kind === "store";
  }

  private expectAndConsumeFail(text: string, context?: string, malformed?: MalformedConstruct): void {
    const got = describe(this.rejected());
    const message = context !== undefined ? `Expected '${text}' when parsing ${context}, got ${got}` : `Expected '${text}', got ${got}`;
    this.report(this.current().location, message, malformed ?? (this.isAnnotationColon() ? "annotation" : undefined));
  }

  private expectMatchAndConsume(text: string, begin: Token, searchForMissing = false, construct?: MalformedConstruct): boolean {
    if (this.is(text)) {
      this.nextExpected();
      return true;
    }
    this.expectMatchAndConsumeFail(text, begin, "", construct);
    if (searchForMissing) {
      const line = this.previousLocation().end.line;
      while (this.current().kind !== "eof" && !this.current().unclosedEnd && this.current().location.begin.line === line && !this.is(text) && !this.is("end")) this.next();
      if (this.is(text)) {
        this.nextExpected();
        return true;
      }
    } else if (!this.current().unclosedEnd && this.is(text, this.lookahead())) {
      this.next();
      this.nextExpected();
      return true;
    }
    if (CLOSERS.has(text)) this.abandonedClosers.push({ text });
    return false;
  }

  private expectMatchAndConsumeFail(text: string, begin: Token, extra = "", construct?: MalformedConstruct): void {
    const location = this.rejected().location;
    const got = `${describe(this.current())}${extra}`;
    const open = begin.kind === "chooseThen" || begin.kind === "choose" ? "choose" : begin.text;
    const boundedDelimiter = CLOSERS.has(text) && begin.from < begin.to && begin.authoredIsland !== undefined && !this.currentFunction().luau;
    const malformed = construct ?? (this.isAnnotationColon() ? "annotation" : boundedDelimiter ? "expression" : undefined);
    const line = this.endOfInputOnNextLine() ? location.begin.line + 1 : location.begin.line;
    const message =
      line === begin.location.begin.line
        ? `Expected '${text}' (to close '${open}' at column ${begin.location.begin.column + 1}), got ${got}`
        : `Expected '${text}' (to close '${open}' at line ${begin.location.begin.line + 1}), got ${got}`;
    const reported = this.errors.length;
    this.report(location, message, malformed);
    if (this.errors.length > reported && begin.from < begin.to) this.errors[reported]!.opener = begin.location;
  }

  private endOfInputOnNextLine(): boolean {
    const at = this.current();
    if (at.kind !== "eof" && !at.storyStatementEnd) return false;
    if (at.kind === "eof" && this.eofOnNextLine) return true;
    const lineEnd = this.ctx.text.indexOf("\n", at.to);
    return lineEnd >= 0 && /^[ \t\r]*(--.*)?$/.test(this.ctx.text.slice(at.to, lineEnd));
  }

  private writtenOpener(begin: Token | undefined): boolean {
    return begin !== undefined && (begin.from < begin.to || begin.written === true);
  }

  private luauBlockFrom(at: number): number {
    for (; at >= 0 && this.writtenOpener(this.blocks[at]!.begin); at--) if (!this.blocks[at]!.ended) return at;
    return -1;
  }

  private stopAtChunkEnd(): void {
    const token = this.rejected();
    this.report(token.location, `Expected <eof>, got ${describe(token)}`, "statement");
    this.pastChunkEnd = token.location;
    for (const block of this.blocks) block.ended = false;
  }

  private closeWrittenBlock(closed: OpenBlock | undefined): void {
    if (!closed?.ended || this.luauClosed.has(this.current())) return;
    for (let at = this.blocks.length - 1; ; ) {
      const index = this.luauBlockFrom(at);
      if (index < 0) {
        if (this.current().kind !== "eof") this.stopAtChunkEnd();
        return;
      }
      const block = this.blocks[index]!;
      const begin = block.begin!;
      const closer = begin.text === "repeat" ? "until" : "end";
      block.ended = true;
      if (this.is(closer) || (begin.text === "then" && (this.is("else") || this.is("elseif")))) {
        if (this.is(closer)) this.noteEndMismatchSuspect(begin);
        this.luauClosed.add(this.current());
        return;
      }
      this.expectMatchAndConsumeFail(closer, begin, this.endMismatchSuggestion(begin));
      if (this.is(closer, this.lookahead())) {
        this.luauClosed.add(this.current());
        this.luauClosed.add(this.lookahead());
        return;
      }
      at = index - 1;
    }
  }

  private closedBlockOf(begin: Token): OpenBlock | undefined {
    return this.closedBlock?.begin === begin ? this.closedBlock : undefined;
  }

  private endMismatchSuggestion(begin: Token): string {
    const suspect = this.endMismatchSuspect;
    return suspect && suspect.location.begin.line > begin.location.begin.line ? `; did you forget to close ${describeKind(suspect)} at line ${suspect.location.begin.line + 1}?` : "";
  }

  private noteEndMismatchSuspect(begin: Token): void {
    const at = this.current().location.begin;
    const opened = begin.location.begin;
    if (begin.from < begin.to && at.line !== opened.line && at.column !== opened.column && (this.endMismatchSuspect?.location.begin.line ?? 0) < opened.line) {
      this.endMismatchSuspect = begin;
    }
  }

  private expectMatchEndAndConsume(text: string, begin: Token): boolean {
    if (this.is(text)) {
      const closed = this.closedBlockOf(begin);
      if (closed?.ended) this.closeWrittenBlock(closed);
      else if (!this.luauClosed.has(this.current())) this.noteEndMismatchSuspect(begin);
      this.nextExpected();
      return true;
    }
    const misplacedElseBranch = begin.authoredIsland !== undefined && !this.currentFunction().luau && begin.from < begin.to && begin.text === "else" && (this.is("else") || this.is("elseif")) && this.current().from < this.current().to;
    const closed = this.closedBlockOf(begin);
    if (closed?.ended) {
      this.closeWrittenBlock(closed);
      return false;
    }
    this.expectMatchAndConsumeFail(text, begin, this.endMismatchSuggestion(begin), misplacedElseBranch ? "statement" : undefined);
    if (this.current().kind === "unfinishedComment") {
      this.next();
      return false;
    }
    if (!this.current().unclosedEnd && this.is(text, this.lookahead())) {
      this.next();
      this.nextExpected();
      return true;
    }
    return false;
  }

  private currentFunction(): FunctionState {
    return this.functionStack[this.functionStack.length - 1]!;
  }

  private pushLocal(binding: Binding): AstLocal {
    const name = binding.name;
    const local = new AstLocal(
      name.name,
      name.location,
      this.localMap.get(name.name),
      this.functionStack.length - 1,
      this.currentFunction().loopDepth,
      binding.annotation,
      binding.isConst,
    );
    this.localMap.set(name.name, local);
    this.localStack.push(local);
    return local;
  }

  private visibleLocals(): ReadonlyMap<string, AstLocal> {
    const visible = new Map<string, AstLocal>();
    for (const [name, local] of this.localMap) if (local) visible.set(name, local);
    return visible;
  }

  private saveLocals(): number {
    return this.localStack.length;
  }

  private restoreLocals(offset: number): void {
    for (let i = this.localStack.length; i > offset; --i) {
      const l = this.localStack[i - 1]!;
      this.localMap.set(l.name, l.shadow);
    }
    this.localStack.length = offset;
  }

  private endsIslandBlock(begin: Token | undefined): boolean {
    const current = this.current();
    return current.kind === "break" && current.unclosedEnd === true && begin?.authoredIsland === current.from;
  }

  private blockFollow(token: Token): boolean {
    if (token.kind === "eof" || token.kind === "unfinishedComment" || token.kind === "chooseThen" || token.kind === "chooseEnd") return true;
    return token.kind === "keyword" && (token.text === "else" || token.text === "elseif" || token.text === "end" || token.text === "until");
  }

  readsAsParameterList(): boolean {
    const open = this.current();
    if (!this.is("(")) return false;
    this.next();
    if (!this.is(")")) this.parseBindingList([], true);
    this.expectMatchAndConsume(")", open);
    return this.errors.length === 0 && this.current().kind === "eof";
  }

  parseLoneExpression(): AstExpr {
    const expr = this.parseExpr();
    if (this.current().kind !== "eof") this.report(this.rejected().location, `Expected the end of the expression, got ${describe(this.current())}`);
    return expr;
  }

  parseChunk(): AstStatBlock {
    const result = this.parseBlock();
    while (this.current().kind !== "eof") {
      this.report(this.rejected().location, `Expected <eof>, got ${describe(this.current())}`);
      this.pastChunkEnd = this.current().location;
      this.next();
      const rest = this.parseBlock();
      appendAll(result.body, rest.body);
    }
    return result;
  }

  private parseBlock(begin?: Token, closer = "end"): AstStatBlock {
    const localsBegin = this.saveLocals();
    const result = this.parseBlockNoScope(begin, closer);
    this.restoreLocals(localsBegin);
    return result;
  }

  private parseBlockNoScope(begin?: Token, closer = "end"): AstStatBlock {
    const body: AstStat[] = [];
    const prevPosition = this.previousLocation().end;
    this.blockDepth++;
    const block: OpenBlock = { begin, ended: false };
    this.blocks.push(block);
    const record = this.blockDepth === this.recordDepth;
    const inherited = new Set(this.abandonedClosers);
    let followerLine = this.reports > 0 && this.standsAtError() ? this.errorLine : this.followerStart?.line;
    let unreadErrors = false;
    let repeatCondition = false;
    while (!this.blockFollow(this.current()) && !this.endsIslandBlock(begin)) {
      const current = this.current();
      if (current.kind === "break") {
        this.next();
        continue;
      }
      const oldRecursionCount = this.recursionCounter;
      this.incrementRecursionCounter("block");
      const first = this.pos;
      const start = this.current();
      const reportsBefore = this.reports;
      const errorsBefore = this.errors.length;
      this.statementSpans.push([]);
      const outerFollowerStart = this.followerStart;
      const outerErrorBegin = this.statementErrorBegin;
      const outerStatement = this.statementState;
      this.followerStart = followerLine === start.location.begin.line ? start.location.begin : undefined;
      const unreadRecovery: boolean = unreadErrors && this.followerStart !== undefined;
      this.statementErrorBegin = undefined;
      this.statementState = { begin: start.location.begin, hasError: false, startsAtError: false };
      let stat: AstStat;
      if (repeatCondition) {
        repeatCondition = false;
        const condition = this.parseExpr();
        stat = new AstStatExpr(condition.location, condition);
      } else {
        stat = this.parseStat();
      }
      const inRecovery = this.followerStart !== undefined || this.statementState?.startsAtError === true;
      this.followerStart = outerFollowerStart;
      this.statementErrorBegin = outerErrorBegin;
      this.statementState = outerStatement;
      this.recursionCounter = oldRecursionCount;
      let stoppedAtError = this.reports > reportsBefore && this.standsAtError();
      const errorLine = this.errorLine;
      let semicolon = false;
      if (this.is(";")) {
        this.next();
        stat.hasSemicolon = true;
        stat.location = new Location(stat.location.begin, this.previousLocation().end);
        if (stat instanceof AstStatSparkdownExplicit) {
          stat.statement.hasSemicolon = true;
          stat.statement.location = new Location(stat.statement.location.begin, this.previousLocation().end);
        }
        stoppedAtError = false;
        semicolon = true;
      }
      if (this.pos === first) this.next();
      unreadErrors = this.markUnreadErrors({ tokens: this.tokens, first, end: this.pos, errorsFrom: errorsBefore, errorsTo: this.errors.length }, unreadRecovery) && this.reports > reportsBefore;
      if (stoppedAtError) followerLine = errorLine;
      else followerLine = inRecovery && !semicolon && this.tokens[this.pos - 1]?.text !== ";" ? this.previousLocation().end.line : undefined;
      body.push(stat);
      if (record) this.statements.push({ statement: stat, first, end: this.pos });
      const returned = stat instanceof AstStatSparkdownExplicit ? stat.statement : stat;
      const last = returned instanceof AstStatReturn || returned instanceof AstStatBreak || returned instanceof AstStatContinue;
      if (begin && last && this.currentFunction().luau) {
        while (this.current().kind === "break" && !this.current().story) this.next();
        const following = this.pos;
        if (this.current().kind === "mark") this.next();
        const index = this.writtenOpener(begin) ? this.luauBlockFrom(this.blocks.length - 1) : this.blocks.length - 1;
        if (!this.blockFollow(this.current()) && index < 0) {
          this.stopAtChunkEnd();
        } else if (!this.blockFollow(this.current())) {
          const luauBlock = this.blocks[index]!;
          const luauBegin = luauBlock.begin!;
          const luauCloser = luauBlock === block ? closer : luauBegin.text === "repeat" ? "until" : "end";
          this.expectMatchAndConsumeFail(luauCloser, luauBegin, this.endMismatchSuggestion(luauBegin), "statement");
          let after = this.pos + 1;
          while (this.tokens[after]?.kind === "break" && !this.tokens[after]!.story) after++;
          const next = this.tokens[after] ?? this.eof;
          if (!this.is(luauCloser, next)) {
            luauBlock.ended = true;
            repeatCondition = luauCloser === "until" && this.pos === following;
          } else {
            if (luauBlock !== block) luauBlock.ended = true;
            this.luauClosed.add(next);
          }
        }
        this.pos = following;
      } else if (returned instanceof AstStatReturn && this.reports === reportsBefore &&
        (stat instanceof AstStatSparkdownExplicit || start.authoredIsland !== undefined)) {
        const line = this.ctx.index instanceof UnitLineIndex
          ? this.ctx.index.lines[returned.location.end.line]!
          : returned.location.end.line;
        const from = this.ctx.index.starts[line]! + returned.location.end.column;
        const { to, unfinished } = returnSuffixSpan(this.ctx.text, this.ctx.index, from);
        this.recordSourceDependency(from, to);
        const tokenizer = new Tokenizer(this.ctx.text, this.ctx.index);
        tokenizer.lex(from, to);
        if (unfinished !== undefined) tokenizer.push("unfinishedComment", unfinished, to);
        const follower = tokenizer.tokens[!returned.hasSemicolon && tokenizer.tokens[0]?.text === ";" ? 1 : 0];
        const nested = begin && begin.from < begin.to;
        const closes = nested && follower && (this.is(closer, follower) ||
          (begin.text === "then" && (this.is("else", follower) || this.is("elseif", follower))));
        if (follower && follower.kind !== "eof" && !closes) {
          this.withTokens([follower], follower.location, () => {
            if (nested) this.expectMatchAndConsumeFail(closer, begin, "", "statement");
            else this.report(follower.location, `Expected <eof>, got ${describe(follower)}`, "statement");
          });
          if (!nested) while (this.current().kind !== "eof" && this.current().from < to) this.next();
        }
      }
    }
    this.blocks.pop();
    this.closedBlock = block;
    this.blockDepth--;
    for (let i = this.abandonedClosers.length - 1; i >= 0; i--) if (!inherited.has(this.abandonedClosers[i]!)) this.abandonedClosers.splice(i, 1);
    return new AstStatBlock(new Location(prevPosition, this.current().location.begin), body);
  }

  private parseStat(): AstStat {
    const token = this.current();
    if (token.kind === "keyword") {
      switch (token.text) {
        case "if":
          return this.parseIf();
        case "while":
          return this.parseWhile();
        case "do":
          return this.parseDo();
        case "for":
          return this.parseFor();
        case "repeat":
          return this.parseRepeat();
        case "function":
          return this.parseFunctionStat([]);
        case "local":
          return this.parseLocal(token.location, [], false);
        case "return":
          return this.parseReturn();
        case "break":
          return this.parseBreak();
      }
    } else if (this.isAttribute()) {
      return this.parseAttributeStat();
    } else if (token.kind === "mark") {
      return this.parseExplicit();
    } else if (token.kind === "store") {
      if (!token.luauCodeStore || this.isName(this.lookahead()) || this.is("function", this.lookahead())) return this.parseStore();
      this.tokens[this.pos] = { ...token, kind: "name" };
    } else if (token.kind === "choose") {
      return this.parseChoose();
    } else if (token.kind === "sparkdown" && token.node) {
      const alternator = sparkdownExpression(token, this.visibleLocals());
      if (alternator instanceof AstExprSparkdownSequentialAlternator || alternator instanceof AstExprSparkdownConditionalAlternator) {
        this.next();
        return new AstStatExpr(alternator.location, alternator);
      }
    }

    const start = token.location;
    const expr = this.parsePrimaryExpr(true);

    if (expr instanceof AstExprCall) return new AstStatExpr(expr.location, expr);

    if (this.is(",") || this.is("=")) return this.parseAssignment(expr);

    const compound = this.current().kind === "symbol" ? COMPOUND_OPS.get(this.current().text) : undefined;
    if (compound !== undefined) return this.parseCompoundAssignment(expr, compound);

    const ident = expr instanceof AstExprGlobal ? expr.name : expr instanceof AstExprLocal ? expr.local.name : undefined;
    if (ident === "type") return this.parseTypeAlias(expr.location, false);
    if (ident === "export") {
      const current = this.current();
      if (this.is("local") || this.is("function") || (this.isName() && current.text === "const")) return this.parseExportValue(expr.location, []);
      if (this.isName() && current.text === "type") {
        this.next();
        return this.parseTypeAlias(expr.location, true);
      }
    }
    if (ident === "continue") return this.parseContinue(expr.location);
    if (ident === "const") return this.parseLocal(expr.location, [], true);

    if (start.equals(this.current().location)) {
      const closer = this.is("{") ? "}" : this.is("[") ? "]" : undefined;
      if (closer) this.abandonedClosers.push({ text: closer });
      this.skippedPos = this.pos;
      this.next();
    }
    const incomplete = this.reportStatError(expr.location, [expr], [], "Incomplete statement: expected assignment or a function call", "statement");
    this.errorPos = this.pos;
    return incomplete;
  }

  private parseExplicit(): AstStat {
    const mark = this.current().location;
    this.next();
    if (this.blockFollow(this.current())) {
      return this.reportStatError(mark, [], [], `Expected a statement after '&', got ${describe(this.rejected())}`);
    }
    const statement = this.parseStat();
    return new AstStatSparkdownExplicit(Location.span(mark, statement.location), statement, mark);
  }

  private parseStore(): AstStat {
    const start = this.current().location;
    this.next();
    if (this.is("function")) {
      const stat = this.parseFunctionStat([]) as AstStatFunction;
      return new AstStatFunction(Location.span(start, stat.location), stat.name, stat.func);
    }
    const names: Binding[] = [];
    let equalsSignLocation: Location | undefined;
    const values: AstExpr[] = [];
    this.sparkdownDepth++;
    try {
      this.parseBindingList(names);
      if (this.is("=")) {
        equalsSignLocation = this.current().location;
        this.next();
        this.parseExprList(values);
      }
    } finally {
      this.sparkdownDepth--;
    }
    const vars = names.map((b) => new AstExprGlobal(b.name.location, b.name.name));
    const end = values.length === 0 ? this.previousLocation() : values[values.length - 1]!.location;
    return new AstStatSparkdownStore(Location.span(start, end), vars, names.map((b) => b.annotation), values, equalsSignLocation);
  }

  private parseChoose(): AstStat {
    const begin = this.current();
    this.next();
    const body = this.parseBlockNoScope();
    let gather: AstStatBlock | undefined;
    let match = begin;
    if (this.current().kind === "chooseThen") {
      match = this.current();
      this.next();
      gather = this.parseBlockNoScope();
    }
    const end = this.current().location;
    if (this.current().kind === "chooseEnd") this.next();
    else this.expectMatchAndConsumeFail("end", match);
    return new AstStatSparkdownChoose(Location.span(begin.location, end), body, gather);
  }

  private isAttribute(): boolean {
    const kind = this.current().kind;
    return kind === "attribute" || kind === "attributeOpen";
  }

  private validateAttribute(loc: Location, name: string, attributes: AstAttr[], args: AstExpr[]): AstAttrType | undefined {
    const type = ATTRIBUTES.get(name);
    if (type === undefined) {
      this.report(loc, name.length === 0 ? "Attribute name is missing" : `Invalid attribute '@${name}'`, "attribute");
      return undefined;
    }
    for (const attr of attributes) if (attr.type === type) this.report(loc, `Cannot duplicate attribute '@${name}'`, "attribute");
    if (type === AstAttrType.Deprecated) for (const [errorLoc, message] of deprecatedArgsErrors(loc, args)) this.report(errorLoc, message, "attribute");
    return type;
  }

  private parseAttributes(): AstAttr[] {
    const attributes: AstAttr[] = [];
    while (this.isAttribute()) {
      const at = this.current();
      this.next();
      if (at.kind === "attribute") {
        const text = at.text.slice(1);
        if (text.length === 0 && MISWRITTEN_STORY_TEXT.test(this.ctx.text.slice(at.to, at.to + 80))) {
          this.report(at.location, "Story text is written @`...`, with its backtick right after the @", "attribute");
          attributes.push(new AstAttr(at.location, AstAttrType.Unknown, [], text));
          continue;
        }
        attributes.push(new AstAttr(at.location, this.validateAttribute(at.location, text, attributes, []) ?? AstAttrType.Unknown, [], text));
        continue;
      }
      const begin = new Position(at.location.begin.line, at.location.begin.column + 1);
      const open: Token = { ...at, kind: "symbol", text: "[", from: at.from + 1, location: new Location(begin, at.location.end) };
      this.attributeListDepth++;
      try {
        this.parseAttributeList(at, open, attributes);
      } finally {
        this.attributeListDepth--;
      }
    }
    return attributes;
  }

  private parseAttributeList(at: Token, open: Token, attributes: AstAttr[]): void {
    if (this.is("]")) {
      const loc = Location.span(at.location, this.current().location);
      this.report(loc, "Attribute list cannot be empty");
      attributes.push(new AstAttr(loc, AstAttrType.Unknown, [], ERROR_NAME));
    } else {
      for (;;) {
        const name = this.parseName("attribute name");
        if (this.is("(") || this.is("{") || this.current().kind === "string" || this.current().kind === "rawstring") {
          const [args, argsLocation] = this.parseCallList();
          for (const arg of args) {
            if (!isConstantLiteral(arg) && !isLiteralTable(arg)) this.report(argsLocation, "Only literals can be passed as arguments for attributes");
          }
          const type = this.validateAttribute(name.location, name.name, attributes, args);
          attributes.push(new AstAttr(Location.span(name.location, argsLocation), type ?? AstAttrType.Unknown, args, name.name));
        } else {
          attributes.push(new AstAttr(name.location, this.validateAttribute(name.location, name.name, attributes, []) ?? AstAttrType.Unknown, [], name.name));
        }
        if (!this.is(",")) break;
        this.next();
      }
    }
    this.expectMatchAndConsume("]", open);
  }

  private parseCallList(): [AstExpr[], Location] {
    if (this.is("(")) {
      const matchParen = this.current();
      const argStart = matchParen.location.end;
      this.next();
      const args: AstExpr[] = [];
      if (!this.is(")")) this.parseExprList(args);
      const argEnd = this.current().location.end;
      this.expectMatchAndConsume(")", matchParen);
      return [args, new Location(argStart, argEnd)];
    }
    if (this.is("{")) {
      const argStart = this.current().location.end;
      const expr = this.parseTableConstructor();
      return [[expr], new Location(argStart, this.previousLocation().end)];
    }
    const argLocation = this.current().location;
    return [[this.parseString()], argLocation];
  }

  private parseAttributeStat(): AstStat {
    const startLocation = this.current().location;
    const attributes = this.parseAttributes();
    const start = attributes[0]?.location ?? startLocation;
    if (this.is("function")) return this.parseFunctionStat(attributes);
    if (this.is("local")) return this.parseLocal(start, attributes, false);
    if (this.isName() && this.current().text === "export") {
      this.next();
      return this.parseExportValue(start, attributes);
    }
    if (this.isName() && this.current().text === "const") {
      this.next();
      return this.parseLocal(start, attributes, true);
    }
    return this.reportStatError(
      this.rejected().location,
      [],
      [],
      `Expected 'function', 'local function', 'const function', 'declare function' or a function type declaration after attribute, but got ${describe(this.current())} instead`,
      "attribute",
    );
  }

  private parseExportValue(start: Location, attributes: AstAttr[]): AstStat {
    if (this.functionStack.length !== 1 || this.recursionCounter !== 1) this.report(start, "'export' may only be applied to top-level statements");
    if (this.hasModuleReturn) this.report(start, "Exporting values is not compatible with top-level return (export/return conflict)");
    const checkDuplicateExport = (name: string, location: Location): boolean => {
      if (this.declaredExportBindings.has(name)) return false;
      this.declaredExportBindings.set(name, location);
      return true;
    };
    const exportLocalStat = (stat: AstStat, keywordLocation: Location): AstStat => {
      if (stat instanceof AstStatLocal) {
        stat.isExported = true;
        for (const local of stat.vars) {
          if (!checkDuplicateExport(local.name, local.location)) {
            this.report(local.location, `Duplicate exported identifier '${local.name}'`);
            continue;
          }
          local.isExported = true;
        }
        stat.keywordLocation = keywordLocation;
      }
      return stat;
    };
    if (attributes.length !== 0 && !this.is("function")) {
      this.report(this.rejected().location, `Expected 'function' after export declaration with attribute, but got ${describe(this.current())} instead`, "attribute");
    }
    if (this.is("local")) {
      const keywordLocation = this.current().location;
      if (this.is("function", this.lookahead())) {
        this.report(start, "'export' must be followed by an identifier or 'function'; try removing 'local'");
        return this.parseLocal(start, [], true);
      }
      return exportLocalStat(this.parseLocal(start, [], false), keywordLocation);
    }
    if (this.is("function")) {
      const funcStat = this.parseLocal(start, attributes, true);
      if (!(funcStat instanceof AstStatLocalFunction)) return funcStat;
      if (!checkDuplicateExport(funcStat.name.name, funcStat.name.location)) this.report(funcStat.name.location, `Duplicate exported identifier '${funcStat.name.name}'`);
      funcStat.name.isExported = true;
      funcStat.name.isConst = true;
      return funcStat;
    }
    if (this.isName() && this.current().text === "const") {
      const keywordLocation = this.current().location;
      this.next();
      if (this.is("function")) {
        this.report(start, "'export' must be followed by an identifier or 'function'");
        return this.parseLocal(start, [], true);
      }
      return exportLocalStat(this.parseLocal(start, [], true), keywordLocation);
    }
    return this.reportStatError(start, [], [], "'export' must be followed by an identifier or 'function'");
  }

  private parseIf(): AstStat {
    const start = this.current().location;
    this.next();
    const cond = this.parseExpr();
    const matchThen = this.current();
    let thenLocation: Location | undefined;
    if (this.expectAndConsume("then", "if statement")) thenLocation = matchThen.location;
    const thenbody = this.parseBlock(matchThen);

    let elsebody: AstStat | undefined;
    let end = start;
    let elseLocation: Location | undefined;
    if (this.is("elseif")) {
      this.closeWrittenBlock(this.closedBlockOf(matchThen));
      thenbody.hasEnd = true;
      const oldRecursionCount = this.recursionCounter;
      this.incrementRecursionCounter("elseif");
      elseLocation = this.current().location;
      elsebody = this.parseIf();
      end = elsebody.location;
      this.recursionCounter = oldRecursionCount;
    } else {
      let matchThenElse = matchThen;
      if (this.is("else")) {
        this.closeWrittenBlock(this.closedBlockOf(matchThen));
        thenbody.hasEnd = true;
        elseLocation = this.current().location;
        matchThenElse = this.current();
        this.next();
        const elseBlock = this.parseBlock(matchThenElse);
        elseBlock.location = new Location(matchThenElse.location.end, elseBlock.location.end);
        elsebody = elseBlock;
      }
      end = this.current().location;
      const hasEnd = this.expectMatchEndAndConsume("end", matchThenElse);
      if (elsebody instanceof AstStatBlock) elsebody.hasEnd = hasEnd;
      else thenbody.hasEnd = hasEnd;
    }
    return new AstStatIf(Location.span(start, end), cond, thenbody, elsebody, thenLocation, elseLocation);
  }

  private parseWhile(): AstStat {
    const start = this.current().location;
    this.next();
    const cond = this.parseExpr();
    const matchDo = this.current();
    const hasDo = this.expectAndConsume("do", "while loop");
    this.currentFunction().loopDepth++;
    const body = this.parseBlock(matchDo);
    this.currentFunction().loopDepth--;
    const end = this.current().location;
    body.hasEnd = this.expectMatchEndAndConsume("end", matchDo);
    return new AstStatWhile(Location.span(start, end), cond, body, hasDo, matchDo.location);
  }

  private parseRepeat(): AstStat {
    const start = this.current().location;
    const matchRepeat = this.current();
    this.next();
    const localsBegin = this.saveLocals();
    this.currentFunction().loopDepth++;
    const body = this.parseBlockNoScope(matchRepeat, "until");
    this.currentFunction().loopDepth--;
    const shifted = this.closedBlockOf(matchRepeat)?.ended === true;
    body.hasEnd = this.expectMatchEndAndConsume("until", matchRepeat);
    const cond = !body.hasEnd && (shifted || (this.previousLocation().end.equals(this.current().location.begin) && this.tokens[this.pos - 1]?.kind === "unfinishedComment"))
      ? new AstExprError(this.current().location, [], this.errors.length - 1)
      : this.parseExpr();
    this.restoreLocals(localsBegin);
    return new AstStatRepeat(Location.span(start, cond.location), cond, body);
  }

  private parseDo(): AstStat {
    const start = this.current().location;
    const matchDo = this.current();
    this.next();
    const body = this.parseBlock(matchDo);
    body.location = new Location(start.begin, body.location.end);
    const endLocation = this.current().location;
    body.hasEnd = this.expectMatchEndAndConsume("end", matchDo);
    if (body.hasEnd) body.location = new Location(body.location.begin, endLocation.end);
    return body;
  }

  private parseBreak(): AstStat {
    const start = this.current().location;
    this.next();
    if (this.currentFunction().loopDepth === 0) return this.reportStatError(start, [], [new AstStatBreak(start)], "break statement must be inside a loop");
    return new AstStatBreak(start);
  }

  private parseContinue(start: Location): AstStat {
    if (this.currentFunction().loopDepth === 0)
      return this.reportStatError(start, [], [new AstStatContinue(start)], "continue statement must be inside a loop");
    return new AstStatContinue(start);
  }

  private parseFor(): AstStat {
    const start = this.current().location;
    this.next();
    const varname = this.parseBinding();
    if (this.is("=")) {
      this.next();
      const from = this.parseExpr();
      this.expectAndConsume(",", "index range");
      const to = this.parseExpr();
      let step: AstExpr | undefined;
      if (this.is(",")) {
        this.next();
        step = this.parseExpr();
      }
      const matchDo = this.current();
      const hasDo = this.expectAndConsume("do", "for loop");
      const localsBegin = this.saveLocals();
      this.currentFunction().loopDepth++;
      const variable = this.pushLocal(varname);
      const body = this.parseBlock(matchDo);
      this.currentFunction().loopDepth--;
      this.restoreLocals(localsBegin);
      const end = this.current().location;
      body.hasEnd = this.expectMatchEndAndConsume("end", matchDo);
      return new AstStatFor(Location.span(start, end), variable, from, to, step, body, hasDo, matchDo.location);
    }
    const names: Binding[] = [varname];
    if (this.is(",")) {
      this.next();
      this.parseBindingList(names);
    }
    const inLocation = this.current().location;
    const hasIn = this.expectAndConsume("in", "for loop");
    const values: AstExpr[] = [];
    this.parseExprList(values);
    const matchDo = this.current();
    const hasDo = this.expectAndConsume("do", "for loop");
    const localsBegin = this.saveLocals();
    this.currentFunction().loopDepth++;
    const vars = names.map((name) => this.pushLocal(name));
    const body = this.parseBlock(matchDo);
    this.currentFunction().loopDepth--;
    this.restoreLocals(localsBegin);
    const end = this.current().location;
    body.hasEnd = this.expectMatchEndAndConsume("end", matchDo);
    return new AstStatForIn(Location.span(start, end), vars, values, body, hasIn, inLocation, hasDo, matchDo.location);
  }

  private parseFunctionName(out: { hasself: boolean; debugname: string }): AstExpr {
    if (this.isName()) out.debugname = this.current().text;
    let expr = this.parseNameExpr("function name", this.is("(") ? "statement" : undefined);
    const oldRecursionCount = this.recursionCounter;
    while (this.is(".")) {
      const opPosition = this.current().location.begin;
      this.next();
      const name = this.parseName("field name", "expression");
      out.debugname = name.name;
      expr = new AstExprIndexName(Location.span(expr.location, name.location), expr, name.name, name.location, opPosition, ".");
      this.incrementRecursionCounter("function name");
    }
    this.recursionCounter = oldRecursionCount;
    if (this.is(":")) {
      const opPosition = this.current().location.begin;
      this.next();
      const name = this.parseName("method name", "expression");
      out.debugname = name.name;
      expr = new AstExprIndexName(Location.span(expr.location, name.location), expr, name.name, name.location, opPosition, ":");
      out.hasself = true;
    }
    return expr;
  }

  private isExprLValue(expr: AstExpr): boolean {
    return (expr instanceof AstExprLocal && !expr.local.isConst) || expr instanceof AstExprGlobal || expr instanceof AstExprIndexExpr || expr instanceof AstExprIndexName;
  }

  private reportLValueError(expr: AstExpr): AstExprError {
    if (expr instanceof AstExprLocal && expr.local.isConst)
      return this.reportExprError(expr.location, [expr], `Variable '${expr.local.name}' is constant and may not be reassigned`, this.isLuauConst(expr.local) ? "statement" : undefined);
    return this.reportExprError(expr.location, [expr], "Assigned expression must be a variable or a field", "expression");
  }

  private isLuauConst(local: AstLocal): boolean {
    return local.functionDepth >= this.storyFunctions;
  }

  private parseFunctionStat(attributes: AstAttr[]): AstStat {
    const start = attributes[0]?.location ?? this.current().location;
    const matchFunction = this.current();
    this.next();
    const name = { hasself: false, debugname: "" };
    let expr = this.parseFunctionName(name);
    if (!this.isExprLValue(expr)) expr = this.reportLValueError(expr);
    const body = this.parseFunctionBody(name.hasself, matchFunction, name.debugname, undefined, attributes)[0];
    return new AstStatFunction(Location.span(start, body.location), expr, body);
  }

  private parseLocal(start: Location, attributes: AstAttr[], isConst: boolean): AstStat {
    if (!isConst) this.next();
    if (this.is("function")) {
      let matchFunction = this.current();
      this.next();
      if (matchFunction.location.begin.line === start.begin.line) {
        matchFunction = { ...matchFunction, location: new Location(new Position(matchFunction.location.begin.line, start.begin.column), matchFunction.location.end) };
      }
      const name = this.parseName("variable name", this.is(":") ? "annotation" : undefined);
      const [body, variable] = this.parseFunctionBody(false, matchFunction, name.name, name, attributes, isConst);
      return new AstStatLocalFunction(new Location(start.begin, body.location.end), variable!, body, isConst);
    }
    if (attributes.length !== 0) {
      return this.reportStatError(this.rejected().location, [], [], `Expected 'function' after local declaration with attribute, but got ${describe(this.current())} instead`, "attribute");
    }
    const names: Binding[] = [];
    this.parseBindingList(names, false, isConst, true);
    const values: AstExpr[] = [];
    let equalsSignLocation: Location | undefined;
    if (this.is("=")) {
      equalsSignLocation = this.current().location;
      this.next();
      this.parseExprList(values, true);
    }
    const vars = names.map((name) => this.pushLocal(name));
    const end = values.length === 0 ? this.previousLocation() : values[values.length - 1]!.location;
    const node = new AstStatLocal(Location.span(start, end), vars, values, equalsSignLocation, isConst);
    if (isConst && !isEnoughValues(values, vars.length)) {
      this.report(node.location, "Missing initializer in const declaration", vars[0] && this.isLuauConst(vars[0]) ? "statement" : undefined);
      if (this.isAnnotationColon()) {
        this.errorPos = -1;
        if (this.statementState) this.statementState.startsAtError = false;
      }
    }
    return node;
  }

  private parseReturn(): AstStat {
    const start = this.current().location;
    this.next();
    const list: AstExpr[] = [];
    const outerReturn = this.returnFunction;
    this.returnFunction = this.currentFunction().luau ? this.currentFunction() : undefined;
    try {
      const storyEnd = this.current().kind === "break" && this.current().story;
      if (!storyEnd && !this.blockFollow(this.current()) && !this.is(";")) this.parseExprList(list);
    } finally {
      this.returnFunction = outerReturn;
    }
    const end = list.length === 0 ? start : list[list.length - 1]!.location;
    const node = new AstStatReturn(Location.span(start, end), list);
    let delimiter = this.is(";") ? this.current() : undefined;
    if (!delimiter && !this.currentFunction().luau) {
      const line = this.ctx.index instanceof UnitLineIndex ? this.ctx.index.lines[end.end.line]! : end.end.line;
      const from = this.ctx.index.starts[line]! + end.end.column;
      const tokenizer = new Tokenizer(this.ctx.text, this.ctx.index);
      tokenizer.lex(from, this.ctx.index.lineEnd(line));
      if (tokenizer.tokens[0]?.text === ";") delimiter = tokenizer.tokens[0];
    }
    if (delimiter) {
      node.hasSemicolon = true;
      node.location = new Location(node.location.begin, delimiter.location.end);
    }
    if (this.functionStack.length === 1) {
      if (this.declaredExportBindings.size !== 0) this.report(node.location, "Exporting values is not compatible with top-level return (export/return conflict)");
      this.hasModuleReturn = true;
    }
    return node;
  }

  private parseTypeAlias(start: Location, exported: boolean): AstStat {
    if (this.is("function")) return this.parseTypeFunction(start, exported);
    let name = this.parseNameOpt("type name");
    if (!name) name = { name: ERROR_NAME, location: this.current().location };
    const [generics, genericPacks] = this.parseGenericTypeList(true);
    this.expectAndConsume("=", "type alias");
    const type = this.parseType();
    return new AstStatTypeAlias(Location.span(start, type.location), name.name, name.location, generics, genericPacks, type, exported);
  }

  private parseTypeFunction(start: Location, exported: boolean): AstStat {
    const matchFn = this.current();
    this.next();
    const errorsAtStart = this.errors.length;
    let fnName = this.parseNameOpt("type function name");
    if (!fnName) fnName = { name: ERROR_NAME, location: this.current().location };
    const oldTypeFunctionDepth = this.typeFunctionDepth;
    this.typeFunctionDepth = this.functionStack.length;
    const body = this.parseFunctionBody(false, matchFn, fnName.name, undefined, [])[0];
    this.typeFunctionDepth = oldTypeFunctionDepth;
    const hasErrors = this.errors.length > errorsAtStart;
    return new AstStatTypeFunction(Location.span(start, body.location), fnName.name, fnName.location, body, exported, hasErrors);
  }

  private parseAssignment(initial: AstExpr): AstStat {
    if (!this.isExprLValue(initial)) initial = this.reportLValueError(initial);
    const vars: AstExpr[] = [initial];
    while (this.is(",")) {
      this.next();
      let expr = this.parsePrimaryExpr(true);
      if (!this.isExprLValue(expr)) expr = this.reportLValueError(expr);
      vars.push(expr);
    }
    let danglingTarget = false;
    for (let target of vars) {
      while (target instanceof AstExprIndexName) {
        if (target.indexLocation.begin.line > target.opPosition.line) danglingTarget = true;
        target = target.expr;
      }
    }
    this.expectAndConsume("=", "assignment", danglingTarget || this.followerStart ? undefined : "statement");
    const values: AstExpr[] = [];
    this.parseExprList(values, true);
    return new AstStatAssign(Location.span(initial.location, values[values.length - 1]!.location), vars, values);
  }

  private parseCompoundAssignment(initial: AstExpr, op: BinaryOp): AstStat {
    if (!this.isExprLValue(initial)) initial = this.reportLValueError(initial);
    this.next();
    const value = this.parseValue();
    return new AstStatCompoundAssign(Location.span(initial.location, value.location), op, initial, value);
  }

  private parseFunctionBody(
    hasself: boolean,
    matchFunction: Token,
    debugname: string,
    localName: Name | undefined,
    attributes: AstAttr[],
    isConst = false,
  ): [AstExprFunction, AstLocal | undefined] {
    const start = attributes[0]?.location ?? matchFunction.location;
    const [generics, genericPacks] = this.parseGenericTypeList(false);
    const matchParen = this.current();
    this.expectAndConsume("(", "function", this.previousLocation().equals(matchFunction.location) ? "expression" : undefined);
    const args: Binding[] = [];
    let vararg = false;
    let varargLocation = new Location();
    let varargAnnotation: AstTypePack | undefined;
    if (!this.is(")")) [vararg, varargLocation, varargAnnotation] = this.parseBindingList(args, true);
    let argLocation: Location | undefined;
    if (this.is("(", matchParen) && this.is(")")) argLocation = new Location(matchParen.location.begin, this.current().location.end);
    this.expectMatchAndConsume(")", matchParen, true);
    const typelist = this.parseOptionalReturnType();

    let funLocal: AstLocal | undefined;
    if (localName) funLocal = this.pushLocal({ name: localName, annotation: undefined, isConst });

    const localsBegin = this.saveLocals();
    this.functionStack.push({ vararg, loopDepth: 0, luau: matchFunction.from < matchFunction.to || matchFunction.written === true });
    let self: AstLocal | undefined;
    if (hasself) self = this.pushLocal({ name: { name: "self", location: start }, annotation: undefined, isConst: false });
    const vars = args.map((arg) => this.pushLocal(arg));
    const body = this.parseBlock(matchFunction);
    this.functionStack.pop();
    this.restoreLocals(localsBegin);

    const end = this.current().location;
    body.hasEnd = this.expectMatchEndAndConsume("end", matchFunction);

    const node = new AstExprFunction(
      Location.span(start, end),
      attributes,
      generics,
      genericPacks,
      self,
      vars,
      vararg,
      varargLocation,
      body,
      this.functionStack.length,
      debugname,
      typelist,
      varargAnnotation,
      argLocation,
    );
    return [node, funLocal];
  }

  private parseExprList(result: AstExpr[], values = false): void {
    const parse = () => (values ? this.parseValue() : this.parseExpr());
    result.push(parse());
    while (this.is(",")) {
      this.next();
      if (this.is(")")) {
        this.report(this.current().location, "Expected expression after ',' but got ')' instead", "expression");
        break;
      }
      result.push(parse());
    }
  }

  private parseValue(): AstExpr {
    this.valuePos = this.pos;
    return this.parseExpr();
  }

  private parseBinding(isConst = false, declaration = false, first = false): Binding {
    const kind = this.current().kind;
    const atLineEnd = kind === "eof" || kind === "break";
    const missing = this.is(":") ? "annotation" : declaration && (!atLineEnd || (first && !isConst)) ? "declaration" : undefined;
    let name = this.parseNameOpt("variable name", missing);
    if (!name) name = { name: ERROR_NAME, location: this.current().location };
    const annotation = this.parseOptionalType();
    return { name, annotation, isConst };
  }

  parseBindingList(result: Binding[], allowDot3 = false, isConst = false, declaration = false): [boolean, Location, AstTypePack | undefined] {
    for (;;) {
      if (this.is("...") && allowDot3) {
        const varargLocation = this.current().location;
        this.next();
        let tailAnnotation: AstTypePack | undefined;
        if (this.is(":")) {
          this.next();
          tailAnnotation = this.parseVariadicArgumentTypePack();
        }
        return [true, varargLocation, tailAnnotation];
      }
      result.push(this.parseBinding(isConst, declaration, result.length === 0));
      if (!this.is(",")) break;
      this.next();
    }
    return [false, new Location(), undefined];
  }

  private shouldParseTypePack(): boolean {
    if (this.is("...")) return true;
    return this.isName() && this.is("...", this.lookahead());
  }

  private parseOptionalType(): AstType | undefined {
    if (!this.is(":")) return undefined;
    this.next();
    return this.parseType();
  }

  private parseTypeList(result: AstType[], resultNames: (AstArgumentName | undefined)[]): AstTypePack | undefined {
    for (;;) {
      if (this.shouldParseTypePack()) return this.parseTypePack();
      if (this.isName() && this.is(":", this.lookahead())) {
        while (resultNames.length < result.length) resultNames.push(undefined);
        resultNames.push({ name: this.current().text, location: this.current().location });
        this.next();
        this.expectAndConsume(":");
      } else if (resultNames.length !== 0) {
        resultNames.push(undefined);
      }
      result.push(this.parseType());
      if (!this.is(",")) break;
      this.next();
      if (this.is(")")) {
        this.report(this.current().location, "Expected type after ',' but got ')' instead");
        break;
      }
    }
    return undefined;
  }

  private parseOptionalReturnType(): AstTypePack | undefined {
    if (!this.is(":") && !this.is("->")) return undefined;
    if (this.is("->")) this.report(this.current().location, "Function return type annotations are written after ':' instead of '->'");
    this.next();
    const oldRecursionCount = this.recursionCounter;
    const result = this.parseReturnType();
    if (this.is(",")) {
      this.report(this.current().location, "Expected a statement, got ','; did you forget to wrap the list of return types in parentheses?");
      this.next();
    }
    this.recursionCounter = oldRecursionCount;
    return result;
  }

  private parseReturnType(): AstTypePack {
    const reportsBefore = this.reports;
    this.incrementRecursionCounter("type annotation");
    const begin = this.current();
    if (!this.is("(")) {
      if (this.shouldParseTypePack()) return this.parseTypePack();
      const type = this.parseType();
      return new AstTypePackExplicit(type.location, typeList([type], undefined));
    }
    this.next();
    const result: AstType[] = [];
    const resultNames: (AstArgumentName | undefined)[] = [];
    let varargAnnotation: AstTypePack | undefined;
    if (!this.is(")")) varargAnnotation = this.parseTypeList(result, resultNames);
    const location = Location.span(begin.location, this.current().location);
    this.expectMatchAndConsume(")", begin, true, this.reports === reportsBefore ? "type" : undefined);

    if (!this.is("->") && resultNames.length === 0) {
      if (result.length === 1) {
        let inner: AstType;
        if (varargAnnotation === undefined) inner = new AstTypeGroup(location, result[0]!);
        else inner = result[0]!;
        const returnType = this.parseTypeSuffix(inner, begin.location);
        const endPos = result.length === 1 ? location.end : returnType.location.end;
        return new AstTypePackExplicit(new Location(location.begin, endPos), typeList([returnType], varargAnnotation));
      }
      return new AstTypePackExplicit(location, typeList(result, varargAnnotation));
    }
    const tail = this.parseFunctionTypeTail(begin, [], [], result, resultNames, varargAnnotation);
    return new AstTypePackExplicit(Location.span(location, tail.location), typeList([tail], undefined));
  }

  private isTypeFollow(): boolean {
    return this.is("|") || this.is("?") || this.is("&");
  }

  private parseTableIndexer(access: AstTableAccess, accessLocation: Location | undefined, begin: Token): AstTableIndexer {
    const reportsBefore = this.reports;
    const index = this.parseType();
    this.expectMatchAndConsume("]", begin, false, this.reports === reportsBefore ? "type" : undefined);
    this.expectAndConsume(":", "table field");
    const result = this.parseType();
    const indexer: AstTableIndexer = { indexType: index, resultType: result, location: Location.span(begin.location, result.location), access };
    if (accessLocation) indexer.accessLocation = accessLocation;
    return indexer;
  }

  private parseTableType(): AstType {
    const reportsBefore = this.reports;
    this.incrementRecursionCounter("type annotation");
    const props: AstTableProp[] = [];
    let indexer: AstTableIndexer | undefined;
    const start = this.current().location;
    const matchBrace = this.current();
    this.expectAndConsume("{", "table type");
    while (!this.is("}")) {
      let access = AstTableAccess.ReadWrite;
      let accessLocation: Location | undefined;
      if (this.isName() && !this.is(":", this.lookahead())) {
        if (this.current().text === "read") {
          accessLocation = this.current().location;
          access = AstTableAccess.Read;
          this.next();
        } else if (this.current().text === "write") {
          accessLocation = this.current().location;
          access = AstTableAccess.Write;
          this.next();
        }
      }
      if (this.is("[")) {
        const begin = this.current();
        this.next();
        if ((this.current().kind === "string" || this.current().kind === "rawstring") && this.is("]", this.lookahead())) {
          const token = this.current();
          const chars = this.charArray(token);
          this.next();
          this.expectMatchAndConsume("]", begin);
          this.expectAndConsume(":", "table field");
          const type = this.parseType();
          if (chars !== undefined && !chars.includes("\0")) {
            const prop: AstTableProp = { name: chars, location: begin.location, type, access };
            if (accessLocation) prop.accessLocation = accessLocation;
            props.push(prop);
          } else this.report(begin.location, "String literal contains malformed escape sequence or \\0");
        } else if (indexer) {
          const badIndexer = this.parseTableIndexer(access, accessLocation, begin);
          this.report(badIndexer.location, "Cannot have more than one table indexer");
        } else {
          indexer = this.parseTableIndexer(access, accessLocation, begin);
        }
      } else if (props.length === 0 && !indexer && !(this.isName() && this.is(":", this.lookahead()))) {
        const type = this.parseType();
        const index = new AstTypeReference(type.location, undefined, "number", undefined, type.location);
        indexer = { indexType: index, resultType: type, location: type.location, access };
        if (accessLocation) indexer.accessLocation = accessLocation;
        break;
      } else {
        const name = this.parseNameOpt("table field", this.is(":") ? "annotation" : undefined);
        if (!name) break;
        this.expectAndConsume(":", "table field");
        const type = this.parseType();
        const prop: AstTableProp = { name: name.name, location: name.location, type, access };
        if (accessLocation) prop.accessLocation = accessLocation;
        props.push(prop);
      }
      if (this.is(",") || this.is(";")) this.next();
      else if (!this.is("}")) break;
    }
    let end = this.current().location;
    if (!this.expectMatchAndConsume("}", matchBrace, true, this.reports === reportsBefore ? "type" : undefined)) end = this.previousLocation();
    return new AstTypeTable(Location.span(start, end), props, indexer);
  }

  private parseFunctionType(allowPack: boolean): AstTypeOrPack {
    const reportsBefore = this.reports;
    this.incrementRecursionCounter("type annotation");
    let forceFunctionType = this.is("<");
    const begin = this.current();
    const [generics, genericPacks] = this.parseGenericTypeList(false);
    const parameterStart = this.current();
    this.expectAndConsume("(", "function parameters");
    const params: AstType[] = [];
    const names: (AstArgumentName | undefined)[] = [];
    let varargAnnotation: AstTypePack | undefined;
    if (!this.is(")")) varargAnnotation = this.parseTypeList(params, names);
    const closeArgsLocation = this.current().location;
    this.expectMatchAndConsume(")", parameterStart, true, this.reports === reportsBefore ? "type" : undefined);
    if (names.length !== 0) forceFunctionType = true;
    const returnTypeIntroducer = this.is("->") || this.is(":");
    if (params.length === 1 && !varargAnnotation && !forceFunctionType && !returnTypeIntroducer) {
      if (allowPack) return { typePack: new AstTypePackExplicit(begin.location, typeList(params, undefined)) };
      return { type: new AstTypeGroup(Location.span(parameterStart.location, closeArgsLocation), params[0]!) };
    }
    if (!forceFunctionType && !returnTypeIntroducer && allowPack) {
      return { typePack: new AstTypePackExplicit(begin.location, typeList(params, varargAnnotation)) };
    }
    return { type: this.parseFunctionTypeTail(begin, generics, genericPacks, params, names, varargAnnotation) };
  }

  private parseFunctionTypeTail(
    begin: Token,
    generics: AstGenericType[],
    genericPacks: AstGenericTypePack[],
    params: AstType[],
    paramNames: (AstArgumentName | undefined)[],
    varargAnnotation: AstTypePack | undefined,
  ): AstType {
    this.incrementRecursionCounter("type annotation");
    if (this.is(":")) {
      this.report(this.current().location, "Return types in function type annotations are written after '->' instead of ':'");
      this.next();
    } else if (!this.is("->") && generics.length === 0 && genericPacks.length === 0 && params.length === 0) {
      this.report(Location.span(begin.location, this.previousLocation()), "Expected '->' after '()' when parsing function type; did you mean 'nil'?");
      return new AstTypeReference(begin.location, undefined, "nil", undefined, begin.location);
    } else {
      this.expectAndConsume("->", "function type");
    }
    const returnType = this.parseReturnType();
    return new AstTypeFunction(Location.span(begin.location, returnType.location), [], generics, genericPacks, typeList(params, varargAnnotation), paramNames, returnType);
  }

  private parseTypeSuffix(type: AstType | undefined, begin: Location): AstType {
    const parts: AstType[] = [];
    if (type !== undefined) parts.push(type);
    this.incrementRecursionCounter("type annotation");
    let isUnion = false;
    let isIntersection = false;
    let optionalCount = 0;
    for (;;) {
      if (this.is("|")) {
        this.next();
        const oldRecursionCount = this.recursionCounter;
        parts.push(this.parseSimpleType(false).type!);
        this.recursionCounter = oldRecursionCount;
        isUnion = true;
      } else if (this.is("?")) {
        const loc = this.current().location;
        this.next();
        parts.push(new AstTypeOptional(loc));
        optionalCount++;
        isUnion = true;
      } else if (this.is("&")) {
        this.next();
        const oldRecursionCount = this.recursionCounter;
        parts.push(this.parseSimpleType(false).type!);
        this.recursionCounter = oldRecursionCount;
        isIntersection = true;
      } else if (this.is("...")) {
        this.report(this.current().location, "Unexpected '...' after type annotation");
        this.next();
      } else break;
      if (parts.length > TYPE_LENGTH_LIMIT + optionalCount) {
        throw new FatalReadError(parts[parts.length - 1]!.location, "Exceeded allowed type length; simplify your type annotation to make the code compile");
      }
    }
    if (parts.length === 1 && !isUnion && !isIntersection) return parts[0]!;
    if (parts.length === 0) return this.reportTypeError(begin, [], `Expected type, got ${describe(this.rejected())}`, "type");
    if (isUnion && isIntersection) {
      return this.reportTypeError(
        Location.span(begin, parts[parts.length - 1]!.location),
        parts,
        "Mixing union and intersection types is not allowed; consider wrapping in parentheses.",
      );
    }
    const location = new Location(begin.begin, parts[parts.length - 1]!.location.end);
    return isUnion ? new AstTypeUnion(location, parts) : new AstTypeIntersection(location, parts);
  }

  private parseSimpleTypeOrPack(): AstTypeOrPack {
    const oldRecursionCount = this.recursionCounter;
    const begin = this.current().location;
    const { type, typePack } = this.parseSimpleType(true);
    if (typePack) return { typePack };
    this.recursionCounter = oldRecursionCount;
    return { type: this.parseTypeSuffix(type, begin) };
  }

  parseType(): AstType {
    const oldRecursionCount = this.recursionCounter;
    const begin = this.current().location;
    let type: AstType | undefined;
    if (!this.is("|") && !this.is("&")) {
      type = this.parseSimpleType(false).type;
      this.recursionCounter = oldRecursionCount;
    }
    const typeWithSuffix = this.parseTypeSuffix(type, begin);
    this.recursionCounter = oldRecursionCount;
    return typeWithSuffix;
  }

  private parseSimpleType(allowPack: boolean): AstTypeOrPack {
    this.incrementRecursionCounter("type annotation");
    const start = this.current().location;
    const token = this.current();
    if (this.isAttribute()) return { type: this.reportTypeError(start, [], "attributes are not allowed in declaration context", "type") };
    if (this.is("->")) {
      this.next();
      return { type: new AstTypeReference(start, undefined, "any", undefined, start) };
    }
    if (this.is("nil")) {
      this.next();
      return { type: new AstTypeReference(start, undefined, "nil", undefined, start) };
    }
    if (this.is("true") || this.is("false")) {
      this.next();
      return { type: new AstTypeSingletonBool(start, token.text === "true") };
    }
    if (token.kind === "string" || token.kind === "rawstring") {
      const value = this.charArray(token);
      this.next();
      if (value !== undefined) return { type: new AstTypeSingletonString(start, value) };
      return { type: this.reportTypeError(start, [], "String literal contains malformed escape sequence") };
    }
    if (token.kind === "interp" && token.node) {
      const location = this.interpLexemes(token)?.[0]!.location ?? start;
      this.parseInterpString();
      return { type: this.reportTypeError(location, [], "Interpolated string literals cannot be used as types") };
    }
    if (token.kind === "interp" && token.section && token.text.startsWith("`")) {
      this.parseLexedInterpString();
      return { type: this.reportTypeError(start, [], "Interpolated string literals cannot be used as types") };
    }
    if (this.isName()) {
      let prefix: string | undefined;
      let prefixLocation: Location | undefined;
      let name = this.parseName("type name");
      if (this.is(".")) {
        const prefixPointPosition = this.current().location.begin;
        this.next();
        prefix = name.name;
        prefixLocation = name.location;
        name = this.parseIndexName("field name", prefixPointPosition, "type");
      } else if (this.is("...")) {
        this.report(this.current().location, "Unexpected '...' after type name; type pack is not allowed in this context");
        this.next();
      } else if (name.name === "typeof") { // not a node name
        const reportsBefore = this.reports;
        const typeofBegin = this.current();
        this.expectAndConsume("(", "typeof type");
        const expr = this.parseExpr();
        const end = this.current().location;
        this.expectMatchAndConsume(")", typeofBegin, false, this.reports === reportsBefore ? "type" : undefined);
        return { type: new AstTypeTypeof(Location.span(start, end), expr) };
      }
      let hasParameters = false;
      let parameters: AstTypeOrPack[] = [];
      if (this.is("<")) {
        hasParameters = true;
        parameters = this.parseTypeParams();
      }
      const end = this.previousLocation();
      return { type: new AstTypeReference(Location.span(start, end), prefix, name.name, prefixLocation, name.location, hasParameters, parameters) };
    }
    if (this.is("{")) return { type: this.parseTableType() };
    if (this.is("(") || this.is("<")) return this.parseFunctionType(allowPack);
    if (this.is("function")) {
      this.next();
      return {
        type: this.reportTypeError(
          start,
          [],
          "Using 'function' as a type annotation is not supported, consider replacing with a function type annotation e.g. '(...any) -> ...any'",
        ),
      };
    }
    const astErrorLocation = new Location(this.previousLocation().end, start.begin);
    this.report(new Location(this.previousLocation().end, start.end), `Expected type, got ${describe(token)}`, "type");
    return { type: new AstTypeError(astErrorLocation, [], true, this.errors.length - 1) };
  }

  private parseVariadicArgumentTypePack(): AstTypePack {
    if (this.isName() && this.is("...", this.lookahead())) {
      const name = this.parseName("generic name");
      const end = this.current().location;
      this.expectAndConsume("...", "generic type pack annotation");
      return new AstTypePackGeneric(Location.span(name.location, end), name.name);
    }
    const variadicAnnotation = this.parseType();
    return new AstTypePackVariadic(variadicAnnotation.location, variadicAnnotation);
  }

  private parseTypePack(): AstTypePack {
    if (this.is("...")) {
      const start = this.current().location;
      this.next();
      const varargTy = this.parseType();
      return new AstTypePackVariadic(Location.span(start, varargTy.location), varargTy);
    }
    const name = this.parseName("generic name");
    const end = this.current().location;
    this.expectAndConsume("...", "generic type pack annotation");
    return new AstTypePackGeneric(Location.span(name.location, end), name.name);
  }

  private parseGenericTypeList(withDefaultValues: boolean): [AstGenericType[], AstGenericTypePack[]] {
    const names: AstGenericType[] = [];
    const namePacks: AstGenericTypePack[] = [];
    if (!this.is("<")) return [names, namePacks];
    const begin = this.current();
    this.next();
    let seenPack = false;
    let seenDefault = false;
    for (;;) {
      const nameLocation = this.current().location;
      const name = this.parseName().name;
      if (this.is("...") || seenPack) {
        seenPack = true;
        if (!this.is("...")) this.report(this.current().location, "Generic types come before generic type packs");
        else this.next();
        if (withDefaultValues && this.is("=")) {
          seenDefault = true;
          this.next();
          if (this.shouldParseTypePack()) {
            namePacks.push(new AstGenericTypePack(nameLocation, name, this.parseTypePack()));
          } else {
            const { type, typePack } = this.parseSimpleTypeOrPack();
            if (type) this.report(type.location, "Expected type pack after '=', got type");
            namePacks.push(new AstGenericTypePack(nameLocation, name, typePack));
          }
        } else {
          if (seenDefault) this.report(this.current().location, "Expected default type pack after type pack name");
          namePacks.push(new AstGenericTypePack(nameLocation, name, undefined));
        }
      } else if (withDefaultValues && this.is("=")) {
        seenDefault = true;
        this.next();
        names.push(new AstGenericType(nameLocation, name, this.parseType()));
      } else {
        if (seenDefault) this.report(this.current().location, "Expected default type after type name");
        names.push(new AstGenericType(nameLocation, name, undefined));
      }
      if (this.is(",")) {
        this.next();
        if (this.is(">")) {
          this.report(this.current().location, "Expected type after ',' but got '>' instead");
          break;
        }
      } else break;
    }
    this.expectMatchAndConsume(">", begin);
    return [names, namePacks];
  }

  private parseTypeParams(): AstTypeOrPack[] {
    const reportsBefore = this.reports;
    const parameters: AstTypeOrPack[] = [];
    if (!this.is("<")) return parameters;
    const begin = this.current();
    this.next();
    for (;;) {
      if (this.shouldParseTypePack()) {
        parameters.push({ typePack: this.parseTypePack() });
      } else if (this.is("(")) {
        const typeBegin = this.current().location;
        const { type, typePack } = this.parseSimpleType(true);
        if (typePack) {
          if (typePack instanceof AstTypePackExplicit && typePack.typeList.tailType === undefined && typePack.typeList.types.length === 1 && this.isTypeFollow()) {
            const parenthesized = typePack.typeList.types[0]!;
            parameters.push({ type: this.parseTypeSuffix(new AstTypeGroup(parenthesized.location, parenthesized), typeBegin) });
          } else {
            parameters.push({ typePack });
          }
        } else {
          parameters.push({ type: this.parseTypeSuffix(type, typeBegin) });
        }
      } else if (this.is(">") && parameters.length === 0) {
        break;
      } else {
        parameters.push({ type: this.parseType() });
      }
      if (this.is(",")) this.next();
      else break;
    }
    this.expectMatchAndConsume(">", begin, false, this.reports === reportsBefore ? "type" : undefined);
    return parameters;
  }

  private unaryOp(): UnaryOp | undefined {
    if (this.is("not")) return UnaryOp.Not;
    if (this.is("-")) return UnaryOp.Minus;
    if (this.is("#")) return UnaryOp.Len;
    if (this.is("!")) {
      this.report(this.current().location, "Unexpected '!'; did you mean 'not'?");
      return UnaryOp.Not;
    }
    return undefined;
  }

  private binaryOp(limit: number): BinaryOp | undefined {
    const token = this.current();
    if (token.kind === "keyword") {
      if (token.text === "and") return BinaryOp.And;
      if (token.text === "or") return BinaryOp.Or;
      return undefined;
    }
    if (token.kind !== "symbol") return undefined;
    const op = BINARY_OPS.get(token.text);
    if (op !== undefined) return op;
    const entry = CONFUSABLE_BINARY_OPS.get(token.text);
    if (entry && BINARY_PRIORITY[entry[0]]!.left > limit) {
      this.report(token.location, `Unexpected '${token.text}'; did you mean '${entry[1]}'?`);
      return entry[0];
    }
    return undefined;
  }

  parseExpr(limit = 0): AstExpr {
    if (this.returnFunction === this.currentFunction() && this.current().kind === "mark" && this.current().location.begin.line > this.previousLocation().end.line) this.next();
    const oldRecursionCount = this.recursionCounter;
    this.incrementRecursionCounter("expression");
    const start = this.current().location;
    let expr: AstExpr;
    const uop = this.unaryOp();
    if (uop !== undefined) {
      const atValue = this.valuePos === this.pos;
      this.next();
      if (atValue) this.valuePos = this.pos;
      const subexpr = this.parseExpr(UNARY_PRIORITY);
      expr = new AstExprUnary(Location.span(start, subexpr.location), uop, subexpr);
    } else {
      expr = this.parseAssertionExpr();
    }
    let op = this.binaryOp(limit);
    while (op !== undefined && BINARY_PRIORITY[op]!.left > limit) {
      this.next();
      const next = this.parseExpr(BINARY_PRIORITY[op]!.right);
      expr = new AstExprBinary(Location.span(start, next.location), op, expr, next);
      op = this.binaryOp(limit);
      this.incrementRecursionCounter("expression");
    }
    this.recursionCounter = oldRecursionCount;
    return expr;
  }

  private parseNameExpr(context?: string, malformed?: MalformedConstruct): AstExpr {
    const name = this.parseNameOpt(context, malformed);
    if (!name) return new AstExprError(this.current().location, [], this.errors.length - 1);
    const local = this.localMap.get(name.name);
    if (local) {
      if (local.functionDepth < this.typeFunctionDepth) return this.reportExprError(this.current().location, [], `Type function cannot reference outer local '${local.name}'`);
      return new AstExprLocal(name.location, local, local.functionDepth !== this.functionStack.length - 1);
    }
    return new AstExprGlobal(name.location, name.name);
  }

  private parsePrefixExpr(): AstExpr {
    if (this.is("(")) {
      const start = this.current().location.begin;
      const matchParen = this.current();
      this.next();
      const expr = this.parseExpr();
      let end = this.current().location.end;
      if (!this.is(")")) {
        const suggestion = this.is("=") ? "; did you mean to use '{' when defining a table?" : "";
        this.expectMatchAndConsumeFail(")", matchParen, suggestion);
        this.abandonedClosers.push({ text: ")" });
        end = this.previousLocation().end;
      } else {
        this.nextExpected();
      }
      return new AstExprGroup(new Location(start, end), expr);
    }
    if (this.current().kind === "new") return this.parseNew();
    return this.parseNameExpr("expression", "expression");
  }

  private parsePrimaryExpr(asStatement: boolean): AstExpr {
    const start = this.current().location.begin;
    let expr = this.parsePrefixExpr();
    const oldRecursionCount = this.recursionCounter;
    for (;;) {
      if (this.is(".")) {
        const opPosition = this.current().location.begin;
        this.next();
        const index = this.parseIndexName(undefined, opPosition, "expression");
        expr = new AstExprIndexName(new Location(start, index.location.end), expr, index.name, index.location, opPosition, ".");
      } else if (this.is("[")) {
        const matchBracket = this.current();
        this.next();
        const index = this.parseExpr();
        const end = this.current().location.end;
        this.expectMatchAndConsume("]", matchBracket);
        expr = new AstExprIndexExpr(new Location(start, end), expr, index);
      } else if (this.is(":")) {
        const opPosition = this.current().location.begin;
        this.next();
        const index = this.parseIndexName("method name", opPosition, "expression");
        const func = new AstExprIndexName(new Location(start, index.location.end), expr, index.name, index.location, opPosition, ":");
        let typeArguments: AstTypeOrPack[] = [];
        if (this.is("<") && this.is("<", this.lookahead())) typeArguments = this.parseTypeInstantiationExpr();
        const call = this.parseFunctionArgs(func, true);
        if (call instanceof AstExprCall && typeArguments.length > 0) call.typeArguments = typeArguments;
        expr = call;
      } else if (this.is("(")) {
        if (!asStatement && expr.location.end.line !== this.current().location.begin.line) {
          this.reportAmbiguousCallError();
          break;
        }
        expr = this.parseFunctionArgs(expr, false);
      } else if (this.is("{") || this.current().kind === "string" || this.current().kind === "rawstring") {
        expr = this.parseFunctionArgs(expr, false);
      } else if (this.is("<") && this.is("<", this.lookahead())) {
        const end = { value: new Location() };
        const typeArguments = this.parseTypeInstantiationExpr(end);
        expr = new AstExprInstantiate(new Location(start, end.value.end), expr, typeArguments);
      } else {
        break;
      }
      this.incrementRecursionCounter("expression");
    }
    this.recursionCounter = oldRecursionCount;
    return expr;
  }

  private parseTypeInstantiationExpr(end?: { value: Location }): AstTypeOrPack[] {
    const begin = this.current();
    this.next();
    const typeOrPacks = this.parseTypeParams();
    if (end) end.value = this.current().location;
    this.expectMatchAndConsume(">", begin);
    return typeOrPacks;
  }

  private parseAssertionExpr(): AstExpr {
    const start = this.current().location;
    const expr = this.parseSimpleExpr();
    if (this.is("::")) {
      this.next();
      const annotation = this.parseType();
      return new AstExprTypeAssertion(Location.span(start, annotation.location), expr, annotation);
    }
    return expr;
  }

  private parseSimpleExpr(): AstExpr {
    const split = this.current().lexemesOf;
    if (split) this.tokens.splice(this.pos, split.count, split.token);
    const start = this.current().location;
    if (this.isAttribute()) {
      const attributes = this.parseAttributes();
      if (!this.is("function")) {
        return this.reportExprError(start, [], `Expected 'function' declaration after attribute, but got ${describe(this.rejected())} instead`, "attribute");
      }
      const matchFunction = this.current();
      this.next();
      return this.parseFunctionBody(false, matchFunction, "", undefined, attributes)[0];
    }
    const token = this.current();
    if (this.is("nil")) {
      this.next();
      return new AstExprConstantNil(start);
    }
    if (this.is("true") || this.is("false")) {
      this.next();
      return new AstExprConstantBool(start, token.text === "true");
    }
    if (this.is("function")) {
      this.next();
      return this.parseFunctionBody(false, token, "", undefined, [])[0];
    }
    if (token.kind === "number") return this.parseNumber();
    if (token.kind === "string" || token.kind === "rawstring") return this.parseString();
    if (token.kind === "interp" && token.node) return this.parseInterpString();
    if (token.kind === "interp" && token.section && token.text.startsWith("`")) return this.parseLexedInterpString();
    if (this.is("...")) {
      this.next();
      if (this.currentFunction().vararg) return new AstExprVarargs(start);
      return this.reportExprError(start, [], "Cannot use '...' outside of a vararg function");
    }
    if (this.is("{")) return this.parseTableConstructor();
    if (this.is("if")) return this.parseIfElseExpr();
    if (token.kind === "sparkdown") {
      this.next();
      if (token.node?.name === STORY_TEXT_LITERAL) return this.parseStoryText(token);
      return sparkdownExpression(token, this.visibleLocals());
    }
    if (token.kind === "flowArgument") {
      this.next();
      return new AstExprSparkdownFlowArgument(start);
    }
    return this.parsePrimaryExpr(false);
  }

  private parseNew(): AstExpr {
    const token = this.current();
    this.next();
    const node = token.node;
    const classNode = node ? findDescendant(node, "LuauNewClassName") : undefined;
    const className = classNode ? this.ctx.text.slice(classNode.from, classNode.to) : "";
    const kindNode = node ? findDescendant(node, "LuauNewKindName") : undefined;
    const kindName = kindNode ? this.ctx.text.slice(kindNode.from, kindNode.to) : "";
    const classLocation = classNode
      ? new Location(this.ctx.index.position(classNode.from), this.ctx.index.position(classNode.to))
      : new Location(token.location.end, token.location.end);
    if (this.is("(")) {
      const matchParen = this.current();
      this.next();
      const args: AstExpr[] = [];
      if (!this.is(")")) this.parseExprList(args);
      const end = this.current().location;
      this.expectMatchAndConsume(")", matchParen);
      return new AstExprSparkdownNew(Location.span(token.location, end), className, classLocation, args, true, kindName);
    }
    return new AstExprSparkdownNew(token.location, className, classLocation, [], false, kindName);
  }

  private parseFunctionArgs(func: AstExpr, self: boolean): AstExpr {
    if (this.is("(")) {
      const argStart = this.current().location.end;
      if (func.location.end.line !== this.current().location.begin.line) this.reportAmbiguousCallError();
      const matchParen = this.current();
      this.next();
      const args: AstExpr[] = [];
      const reports = this.reports;
      if (!this.is(")")) this.parseExprList(args);
      const end = this.current().location;
      this.expectMatchAndConsume(")", matchParen);
      const malformed = this.reports > reports;
      return new AstExprCall(Location.span(func.location, end), func, args, self, [], new Location(argStart, end.end), malformed);
    }
    if (this.is("{")) {
      const argStart = this.current().location.end;
      const expr = this.parseTableConstructor();
      const argEnd = this.previousLocation().end;
      return new AstExprCall(Location.span(func.location, expr.location), func, [expr], self, [], new Location(argStart, argEnd));
    }
    if (this.current().kind === "string" || this.current().kind === "rawstring") {
      const argLocation = this.current().location;
      const expr = this.parseString();
      return new AstExprCall(Location.span(func.location, expr.location), func, [expr], self, [], argLocation);
    }
    if (self && this.current().location.begin.line !== func.location.end.line) {
      return this.reportExprError(func.location, [func], "Expected function call arguments after '('");
    }
    return this.reportExprError(
      new Location(func.location.begin, this.current().location.begin),
      [func],
      `Expected '(', '{' or <string> when parsing function call, got ${describe(this.rejected())}`,
      "expression",
    );
  }

  private reportAmbiguousCallError(): void {
    this.report(
      this.current().location,
      "Ambiguous syntax: this looks like an argument list for a function call, but could also be a start of new statement; use ';' to separate statements",
    );
  }

  private parseTableConstructor(): AstExpr {
    const items: AstExprTableItem[] = [];
    const start = this.current().location;
    const matchBrace = this.current();
    this.expectAndConsume("{", "table literal");
    while (!this.is("}")) {
      const itemStart = this.current().location.begin;
      if (this.is("[")) {
        const matchBracket = this.current();
        this.next();
        const key = this.parseExpr();
        this.expectMatchAndConsume("]", matchBracket);
        this.expectAndConsume("=", "table field");
        const value = this.parseExpr();
        items.push({ kind: TableItemKind.General, key, value });
      } else if (this.isName() && this.is("=", this.lookahead())) {
        const name = this.parseName("table field");
        this.expectAndConsume("=", "table field");
        const key = new AstExprConstantString(name.location, name.name, QuoteStyle.Unquoted);
        const value = this.parseExpr();
        if (value instanceof AstExprFunction) value.debugname = name.name;
        items.push({ kind: TableItemKind.Record, key, value });
      } else {
        const expr = this.parseExpr();
        items.push({ kind: TableItemKind.List, key: undefined, value: expr });
      }
      if (this.is(",") || this.is(";")) this.next();
      else if ((this.is("[") || this.isName()) && this.current().location.begin.line > this.previousLocation().end.line && this.current().location.begin.column === itemStart.column) {
        this.report(this.current().location, "Expected ',' after table constructor element");
      }
      else if (!this.is("}")) break;
    }
    let end = this.current().location;
    if (!this.expectMatchAndConsume("}", matchBrace)) end = this.previousLocation();
    return new AstExprTable(Location.span(start, end), items);
  }

  private expectInIfElse(text: "then" | "else", start: Location): boolean {
    const reported = this.errors.length;
    const found = this.expectAndConsume(text, "if then else expression");
    if (this.errors.length > reported) this.errors[reported]!.ifElse = start;
    return found;
  }

  private parseIfElseExpr(): AstExpr {
    const start = this.current().location;
    this.next();
    const condition = this.parseExpr();
    const hasThen = this.expectInIfElse("then", start);
    const trueExpr = this.parseValue();
    let falseExpr: AstExpr;
    let hasElse: boolean;
    if (this.is("elseif")) {
      const oldRecursionCount = this.recursionCounter;
      this.incrementRecursionCounter("expression");
      hasElse = true;
      falseExpr = this.parseIfElseExpr();
      this.recursionCounter = oldRecursionCount;
    } else {
      hasElse = this.expectInIfElse("else", start);
      falseExpr = this.parseValue();
    }
    return new AstExprIfElse(Location.span(start, falseExpr.location), condition, hasThen, trueExpr, hasElse, falseExpr);
  }

  private parseNameOpt(context?: string, malformed?: MalformedConstruct): Name | undefined {
    if (!this.isName()) {
      const rejected = this.rejected();
      const atName = rejected.kind === "attribute" && rejected.text.length > 1 && !ATTRIBUTES.has(rejected.text.slice(1));
      const got = atName ? `'${rejected.text}': ${AT_NAME_RULE}` : describe(rejected);
      const message = context !== undefined ? `Expected identifier when parsing ${context}, got ${got}` : `Expected identifier, got ${got}`;
      this.report(this.current().location, message, this.nameMalformed(malformed));
      if (!atName) return undefined;
    }
    const result = { name: this.current().text, location: this.current().location };
    this.next();
    return result;
  }

  private nameMalformed(malformed?: MalformedConstruct): MalformedConstruct | undefined {
    const colon = this.is(":") || (this.is("::") && !this.isAnnotationColon());
    if (colon && malformed === "expression" && this.pos === this.valuePos) return undefined;
    if (this.is("::")) return "annotation";
    return malformed;
  }

  private parseName(context?: string, malformed?: MalformedConstruct): Name {
    const name = this.parseNameOpt(context, malformed);
    if (name) return name;
    const location = this.current().location;
    return { name: ERROR_NAME, location: new Location(location.begin, location.begin) };
  }

  private parseIndexName(context: string | undefined, previous: Position, malformed: MalformedConstruct): Name {
    const name = this.parseNameOpt(context, malformed);
    if (name) return name;
    if (this.current().kind === "keyword" && this.current().location.begin.line === previous.line) {
      const result = { name: this.current().text, location: this.current().location };
      this.next();
      if (BLOCK_DELIMITERS.has(result.name)) this.expectedPos = this.pos - 1;
      else this.errorPos = this.pos;
      return result;
    }
    const location = this.current().location;
    return { name: ERROR_NAME, location: new Location(location.begin, location.begin) };
  }

  private parseNumber(): AstExpr {
    const token = this.current();
    this.next();
    let text = token.text;
    let last = token;
    while ((this.current().kind === "name" || this.current().kind === "keyword" || this.current().kind === "number") && this.current().from === last.to) {
      last = this.current();
      text += last.text;
      this.next();
    }
    const location = Location.span(token.location, last.location);
    const value = numberValue(text);
    if (value === undefined) return this.reportExprError(location, [], MALFORMED_NUMBER);
    return new AstExprConstantNumber(location, value);
  }

  private charArray(token: Token): string | undefined {
    if (token.kind === "rawstring") return rawValue(token.text);
    return quotedValue(token.text.slice(1, token.text.length - 1));
  }

  private locationOf(from: number, to: number): Location {
    return new Location(this.ctx.index.position(from), this.ctx.index.position(to));
  }

  private parseString(): AstExpr {
    const token = this.current();
    this.next();
    const report = token.text.startsWith("`") ? this.reportStringError.bind(this) : this.reportExprError.bind(this);
    if (!isFinished(token)) return report(token.location, [], "Malformed string; did you forget to finish it?");
    if (token.kind === "string" && token.text.startsWith('"') && token.node && hasInterpolation(token.node)) {
      return this.parseSparkdownString(token);
    }
    const style = token.kind === "rawstring" ? QuoteStyle.QuotedRaw : QuoteStyle.QuotedSimple;
    const value = this.charArray(token);
    if (value === undefined) return report(token.location, [], "String literal contains malformed escape sequence");
    return new AstExprConstantString(token.location, value, style);
  }

  private stringParts(
    token: Token,
    interpolation: string,
    after?: Token,
  ): { strings: string[]; expressions: AstExpr[]; unclosed: boolean; segment: Location; rest?: Token[]; ended?: Location } | undefined {
    const node = token.node!;
    const strings: string[] = [];
    const expressions: AstExpr[] = [];
    const text = this.ctx.text;
    let at = token.from + 1;
    let section = token.from;
    const close = token.to - 1;
    const children = stringPartNodes(node, interpolation);
    const luau = interpolation === BACKTICK_INTERPOLATION;
    for (const [i, child] of children.entries()) {
      const isShorthand = CALL_SHORTHANDS.has(child.name);
      const value = quotedValue(text.slice(at, child.from));
      if (value === undefined) {
        if (!luau) return undefined;
        const end = child.from + (isShorthand ? 2 : 1);
        expressions.push(this.reportStringError(this.locationOf(token.from, end), [], "Interpolated string literal contains malformed escape sequence"));
        const { body } = this.interpolationTokens(child, isShorthand);
        const rest = this.stringRest(token, body, children.slice(i));
        return { strings, expressions, unclosed: false, segment: this.locationOf(section, end), rest };
      }
      strings.push(value);
      const segment = this.locationOf(section, child.from + (isShorthand ? 2 : 1));
      const brokenNext = luau && i === children.length - 1 && !hasClosingBacktick(text, node);
      const part = this.interpolation(child, isShorthand, segment, after, luau, brokenNext, token);
      expressions.push(part.expr);
      if (part.continued) {
        strings.push(...part.continued.strings);
        expressions.push(...part.continued.expressions);
      }
      if (part.stray) {
        const rest = this.stringRest(token, part.stray, part.continued ? [] : children.slice(i));
        const ended = part.continued?.end !== undefined ? this.locationOf(token.from, part.continued.end) : undefined;
        return { strings, expressions, unclosed: false, segment, rest, ended };
      }
      if (part.empty) {
        const rest = this.stringRest(token, [], children.slice(i)).slice(1);
        return { strings, expressions, unclosed: false, segment, rest };
      }
      if (!part.closed) {
        strings.push("");
        return { strings, expressions, unclosed: true, segment };
      }
      at = child.to;
      section = child.to - (isShorthand ? 2 : 1);
    }
    const value = quotedValue(text.slice(at, Math.max(at, close)));
    if (value === undefined) {
      if (!luau) return undefined;
      if (hasClosingBacktick(text, node)) {
        const message = children.length === 0 ? "String literal contains malformed escape sequence" : "Interpolated string literal contains malformed escape sequence";
        expressions.push(this.reportStringError(token.location, [], message));
        return { strings, expressions, unclosed: false, segment: this.locationOf(section, token.to), rest: [] };
      }
    }
    strings.push(value ?? "");
    return { strings, expressions, unclosed: false, segment: this.locationOf(section, token.to) };
  }

  private stringRest(token: Token, stray: Token[], parts: SyntaxNodeLike[]): Token[] {
    const at = (t: Token): Token => ({ ...t, source: token.source, unread: true, authoredIsland: token.authoredIsland });
    const rest: Token[] = stray.map(at);
    for (const [i, part] of parts.entries()) {
      const shorthand = CALL_SHORTHANDS.has(part.name);
      const { body, closed } = this.interpolationTokens(part, shorthand);
      if (i > 0) rest.push(...body.map(at));
      if (!closed) break;
      const next = parts[i + 1];
      const from = part.to - (shorthand ? 2 : 1);
      const to = next ? next.from + (CALL_SHORTHANDS.has(next.name) ? 2 : 1) : token.to;
      const text = this.ctx.text.slice(from, to);
      const section = at({ kind: "interp", text, from, to, location: this.locationOf(from, to), source: token.source });
      if (!next && !hasClosingBacktick(this.ctx.text, token.node!)) section.broken = true;
      rest.push(section);
    }
    return rest;
  }

  private interpLexemes(token: Token): Token[] | undefined {
    const node = token.node;
    if (token.kind !== "interp" || !node) return undefined;
    const parts = stringPartNodes(node, BACKTICK_INTERPOLATION);
    if (parts.length === 0) return undefined;
    const first = parts[0]!;
    const shorthand = CALL_SHORTHANDS.has(first.name);
    const { body, opened } = this.interpolationTokens(first, shorthand);
    if (!opened) return undefined;
    const to = first.from + (shorthand ? 2 : 1);
    const rest = this.stringRest(token, body, parts);
    const end = rest[rest.length - 1]?.to ?? to;
    if (end < token.to) {
      const tokenizer = new Tokenizer(this.ctx.text, this.ctx.index);
      tokenizer.lex(end, token.to);
      rest.push(...tokenizer.tokens.map((t) => ({ ...t, source: token.source, unread: true as const, authoredIsland: token.authoredIsland })));
    }
    const begin: Token = {
      ...token,
      node: undefined,
      text: this.ctx.text.slice(token.from, to),
      to,
      location: this.locationOf(token.from, to),
      unread: true,
      lexemesOf: { token, count: rest.length + 1 },
    };
    return [begin, ...rest];
  }

  private interpolationTokens(node: SyntaxNodeLike, shorthand: boolean): { body: Token[]; opened: boolean; closed: boolean; closers: Token[] } {
    const tokenizer = new Tokenizer(this.ctx.text, this.ctx.index);
    tokenizer.readChildren(node);
    const inner = tokenizer.tokens;
    const braces = shorthand ? 2 : 1;
    const isBrace = (token: Token | undefined, brace: string) => token?.kind === "symbol" && token.text === brace;
    const opened = inner.slice(0, braces).every((t) => isBrace(t, "{"));
    const closers = inner.length - braces >= braces ? inner.slice(inner.length - braces) : [];
    const closed = closers.length === braces && closers.every((t) => isBrace(t, "}"));
    const body = inner.slice(opened ? braces : 0, closed ? inner.length - braces : inner.length);
    return { body, opened, closed, closers };
  }

  private interpolation(
    node: SyntaxNodeLike,
    shorthand: boolean,
    segment?: Location,
    after?: Token,
    luau = false,
    brokenNext = false,
    string?: { from: number; to: number },
  ): { expr: AstExpr; closed: boolean; stray?: Token[]; empty?: true; continued?: ContinuedString } {
    const { body, opened, closed, closers } = this.interpolationTokens(node, shorthand);
    const location = new Location(this.ctx.index.position(node.from), this.ctx.index.position(node.to));
    const end = closed ? Location.span(closers[0]!.location, closers[closers.length - 1]!.location) : new Location(location.end, location.end);
    const broken = (token: Token | undefined) => (token?.kind === "string" || token?.kind === "interp") && !isFinished(token);
    const own = <T>(report: () => T): T => {
      if (!luau) return report();
      this.stringError = true;
      try {
        return report();
      } finally {
        this.stringError = false;
      }
    };
    if (segment && !closed && broken(body[0])) {
      return { expr: own(() => this.reportExprError(segment, [], "Malformed interpolated string; did you forget to add a '`'?")), closed };
    }
    if (body.length === 0 && opened && closed && !shorthand && luau && segment) {
      const message = brokenNext ? "Malformed interpolated string; did you forget to add a '`'?" : "Malformed interpolated string, expected expression inside '{}'";
      return { expr: own(() => this.reportExprError(segment, [], message, "expression")), closed, empty: true };
    }
    let stray: Token[] | undefined;
    let continued: ContinuedString | undefined;
    const expr = this.withTokens(body, end, () => {
      if (body.length === 0) return own(() => this.reportExprError(location, [], "Malformed interpolated string, expected expression inside '{}'"));
      const e = this.parseExpr();
      const inner = this.current();
      if (luau && segment && inner.kind === "interp" && inner.node && stringPartNodes(inner.node, BACKTICK_INTERPOLATION).length > 0) {
        if (string) {
          const tokenizer = new Tokenizer(this.ctx.text, this.ctx.index);
          tokenizer.lex(inner.from, string.to, [0]);
          const lexed = tokenizer.tokens.map((t): Token => ({ ...t, source: inner.source, unread: true, authoredIsland: inner.authoredIsland }));
          const stringEnd = this.locationOf(string.to, string.to);
          this.withTokens(lexed, stringEnd, () => {
            const value = this.parseLexedInterpString(this.locationOf(string.from, string.from), true);
            const ended = value instanceof AstExprInterpString;
            continued = ended ? { strings: value.strings, expressions: value.expressions, end: this.tokens[this.pos - 1]!.to } : { strings: [], expressions: [value] };
            stray = this.tokens.slice(this.pos);
          });
          return e;
        }
      }
      if (!closed && segment && !broken(this.current()) && (this.current().kind !== "eof" || after)) {
        const found = this.current().kind === "eof" ? after! : this.current();
        if (luau && this.current().kind !== "eof") {
          stray = body.slice(this.pos);
          return own(() => this.reportExprError(segment, [], `Malformed interpolated string, got ${describe(found)}`));
        }
        own(() => this.report(segment, `Malformed interpolated string, got ${describe(found)}`));
      } else if (!closed) own(() => this.report(this.current().location, "Malformed interpolated string; did you forget to add a '}'?"));
      else if (this.current().kind !== "eof" && luau && segment) {
        stray = body.slice(this.pos);
        return own(() => this.reportExprError(segment, [], `Malformed interpolated string, got ${describe(this.current())}`));
      } else if (this.current().kind !== "eof") own(() => this.report(this.current().location, `Malformed interpolated string, got ${describe(this.current())}`));
      return e;
    });
    if (stray) return { expr, closed, stray, continued };
    if (!opened) return { expr: own(() => this.reportExprError(location, [expr], "Malformed interpolated string")), closed };
    return { expr: shorthand ? new AstExprSparkdownCallShorthand(location, expr) : expr, closed };
  }

  private parseLexedInterpString(start = this.current().location, continued = false): AstExpr {
    const begin = { location: start };
    let nested = continued;
    const strings: string[] = [];
    const expressions: AstExpr[] = [];
    const isSection = (token: Token) => token.kind === "interp" && token.section === true;
    const isBroken = (token: Token) => token.broken === true || (!token.section && (token.kind === "string" || token.kind === "interp") && !isFinished(token));
    for (;;) {
      const section = this.current();
      const value = quotedValue(section.text.slice(1, section.text.length - 1));
      this.next();
      if (value === undefined) {
        return this.reportStringError(Location.span(begin.location, section.location), expressions, "Interpolated string literal contains malformed escape sequence");
      }
      strings.push(value);
      if (!section.text.endsWith("{")) return new AstExprInterpString(Location.span(begin.location, section.location), strings, expressions);
      const found = this.current();
      if (isBroken(found)) {
        this.next();
        return this.reportStringError(section.location, expressions, "Malformed interpolated string; did you forget to add a '`'?");
      }
      if (isSection(found) && found.text.startsWith("}")) {
        this.next();
        return this.reportStringError(section.location, expressions, "Malformed interpolated string, expected expression inside '{}'");
      }
      expressions.push(this.parseExpr());
      const next = this.current();
      if (isSection(next) && next.broken) {
        this.next();
        const missing = nested && !closingBraceFollows(this.unitTokens, next.to) ? "}" : "`";
        return this.reportStringError(next.location, expressions, `Malformed interpolated string; did you forget to add a '${missing}'?`);
      }
      if (isBroken(next)) {
        this.next();
        return this.reportStringError(section.location, expressions, "Malformed interpolated string; did you forget to add a '}'?");
      }
      if (next.kind === "eof") return this.reportStringError(this.previousLocation(), expressions, "Malformed interpolated string; did you forget to add a '}'?");
      if (!isSection(next)) return this.reportStringError(section.location, expressions, `Malformed interpolated string, got ${describe(next)}`);
      if (next.text.startsWith("`")) nested = true;
    }
  }

  private parseStoryText(token: Token): AstExpr {
    const node = token.node!;
    const text = this.ctx.text;
    const interpolations = stringPartNodes(node, STORY_TEXT_INTERPOLATION);
    const open = interpolations.findIndex((child) => !this.interpolationTokens(child, false).closed);
    const expressions = interpolations.slice(0, open < 0 ? undefined : open).map((child) => this.interpolation(child, false).expr);
    const end = findChildByName(node, `${STORY_TEXT_LITERAL}_end`);
    const unclosed = open < 0 ? undefined : interpolations[open]!;
    const closed = (end !== null && end !== undefined && text.slice(end.from, end.to).includes("`")) || (unclosed !== undefined && text.slice(unclosed.from, node.to).includes("`"));
    if (!closed) this.reportStringError(token.location, expressions, "Malformed story text; did you forget to add a '`'?");
    if (unclosed) {
      const written = text.slice(unclosed.from, unclosed.to);
      const backtick = written.indexOf("`");
      const to = unclosed.from + (backtick < 0 ? written : written.slice(0, backtick)).trimEnd().length;
      this.reportStringError(this.locationOf(unclosed.from, to), expressions, "Malformed interpolated string; did you forget to add a '}'?");
      return new AstExprError(token.location, expressions, this.errors.length - 1);
    }
    if (!closed) return new AstExprError(token.location, expressions, this.errors.length - 1);
    const source: SparkdownSource = { name: node.name, from: node.from, to: node.to, node };
    return new AstExprSparkdownStoryText(token.location, expressions, source);
  }

  private parseSparkdownString(token: Token): AstExpr {
    const luauValue = quotedValue(token.text.slice(1, token.text.length - 1));
    this.sparkdownDepth++;
    const parts = (() => {
      try {
        return this.stringParts(token, DOUBLE_QUOTED_INTERPOLATION);
      } finally {
        this.sparkdownDepth--;
      }
    })();
    if (!parts || luauValue === undefined) return this.reportExprError(token.location, [], "String literal contains malformed escape sequence");
    if (parts.unclosed) return new AstExprError(token.location, parts.expressions, this.errors.length - 1);
    return new AstExprSparkdownInterpString(token.location, parts.strings, parts.expressions, luauValue);
  }

  private parseInterpString(): AstExpr {
    const token = this.current();
    this.next();
    const parts = this.stringParts(token, BACKTICK_INTERPOLATION, this.current());
    if (!parts) return this.reportStringError(token.location, [], "Interpolated string literal contains malformed escape sequence");
    if (parts.rest) {
      this.tokens.splice(this.pos, 0, ...parts.rest);
      if (parts.ended) return new AstExprInterpString(parts.ended, parts.strings, parts.expressions);
      return parts.expressions[parts.expressions.length - 1]!;
    }
    if (parts.unclosed) return new AstExprError(token.location, parts.expressions, this.errors.length - 1);
    if (!token.node || !hasClosingBacktick(this.ctx.text, token.node)) {
      if (parts.expressions.length === 0) return this.reportStringError(token.location, [], "Malformed string; did you forget to finish it?");
      return this.reportStringError(parts.segment, parts.expressions, "Malformed interpolated string; did you forget to add a '`'?");
    }
    if (parts.expressions.length === 0) return new AstExprConstantString(token.location, parts.strings[0]!, QuoteStyle.QuotedSimple);
    return new AstExprInterpString(token.location, parts.strings, parts.expressions);
  }
}

interface ContinuedString {
  strings: string[];
  expressions: AstExpr[];
  end?: number;
}

function closingBraceFollows(tokens: readonly Token[], at: number): boolean {
  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tokens[mid]!.from < at) lo = mid + 1;
    else hi = mid;
  }
  const next = tokens[lo];
  return !!next && next.from < next.to && next.text.startsWith("}");
}

function hasClosingBacktick(text: string, node: SyntaxNodeLike): boolean {
  const end = findChildByName(node, "LuauInterpolatedString_end");
  return !!end && /`/.test(text.slice(end.from, end.to));
}

function isFinished(token: Pick<Token, "kind" | "text">): boolean {
  const text = token.text;
  if (token.kind === "rawstring") {
    const open = /^\[=*\[/.exec(text)?.[0];
    return open !== undefined && text.length >= open.length * 2 && text.endsWith(open.replace(/\[/g, "]"));
  }
  if (text.length < 2 || text[text.length - 1] !== text[0]) return false;
  let backslashes = 0;
  for (let i = text.length - 2; i > 0 && text[i] === "\\"; i--) backslashes++;
  return backslashes % 2 === 0;
}

function stringPartNodes(node: SyntaxNodeLike, interpolation: string, found: SyntaxNodeLike[] = []): SyntaxNodeLike[] {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === interpolation || CALL_SHORTHANDS.has(child.name)) found.push(child);
    else stringPartNodes(child, interpolation, found);
  }
  return found;
}

function hasInterpolation(node: SyntaxNodeLike): boolean {
  return stringPartNodes(node, DOUBLE_QUOTED_INTERPOLATION).length > 0;
}

function sparkdownExpression(token: Token, visibleLocals?: ReadonlyMap<string, AstLocal>): AstExpr {
  const node = token.node!;
  const source: SparkdownSource = { name: node.name, from: node.from, to: node.to, node };
  switch (node.name) {
    case "LuauDivertTargetLiteral":
    case "LuauSparkdownExplicitDivertTargetLiteral":
      return new AstExprSparkdownDivertTarget(token.location, token.text.replace(/^->/, "").replace(/\s+/g, ""), source);
    case "LuauRegexLiteral": {
      const match = /^@\/([\s\S]*)\/([A-Za-z]*)$/.exec(token.text);
      return new AstExprSparkdownRegex(token.location, match?.[1] ?? token.text.slice(2), match?.[2] ?? "", source);
    }
    case "LuauConditionalAlternatorBlock":
    case "LuauConditionalAlternatorLineStart":
    case "LuauSparkdownExplicitConditionalAlternatorBlock":
      return new AstExprSparkdownConditionalAlternator(token.location, source, visibleLocals);
    default:
      return new AstExprSparkdownSequentialAlternator(token.location, source, visibleLocals);
  }
}

function typeList(types: AstType[], tailType: AstTypePack | undefined): AstTypeList {
  return tailType ? { types, tailType } : { types };
}

function isEnoughValues(values: AstExpr[], expected: number): boolean {
  const last = values[values.length - 1];
  if (last instanceof AstExprCall || last instanceof AstExprVarargs) return true;
  return values.length >= expected;
}

function findDescendant(node: SyntaxNodeLike, name: string): SyntaxNodeLike | undefined {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (isExplicitRuleName(child.name, name)) return child;
    const found = findDescendant(child, name);
    if (found) return found;
  }
  return undefined;
}

function findAll(node: SyntaxNodeLike, name: string, outsideAnnotations = false, found: SyntaxNodeLike[] = []): SyntaxNodeLike[] {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (isExplicitRuleName(child.name, name)) found.push(child);
    else if (!outsideAnnotations || !isExplicitRuleName(child.name, "LuauTypeAnnotationOperation")) findAll(child, name, outsideAnnotations, found);
  }
  return found;
}

function readUnit(
  kind: LuauAstUnit["kind"],
  tokenizer: Tokenizer,
  nodes: TreeNodeRef[],
  recordDepth: number,
  start: Position,
  options: ReadOptions = {},
  eofAt?: number,
): LuauAstUnit {
  let index = tokenizer.index;
  let lines: number[] | undefined;
  let retainedEnd: Position | undefined;
  for (const span of tokenizer.returnTriviaSpans) {
    const end = tokenizer.index.position(span.to);
    if (!retainedEnd || end.gt(retainedEnd)) retainedEnd = end;
  }
  if (options.unitLines) {
    lines = unitLinesOf(kind, tokenizer, start, eofAt === undefined ? undefined : tokenizer.index.position(eofAt).line);
    const unitIndex = new UnitLineIndex(index, lines);
    const toUnit = (location: Location) => new Location(unitIndex.unitPosition(location.begin), unitIndex.unitPosition(location.end));
    for (const token of tokenizer.tokens) token.location = toUnit(token.location);
    for (const comment of tokenizer.hotcomments) comment.location = toUnit(comment.location);
    if (retainedEnd) retainedEnd = unitIndex.unitPosition(retainedEnd);
    start = unitIndex.unitPosition(start);
    index = unitIndex;
  }
  const ctx: ReadContext = { text: tokenizer.text, index };
  const lastEnd = tokenizer.tokens.at(-1)?.location.end;
  const cutEof = tokenizer.wholePastCut?.token === tokenizer.tokens.at(-1) ? tokenizer.wholePastCut?.cut : undefined;
  const eof = eofAt !== undefined ? index.position(eofAt)
    : cutEof !== undefined ? index.position(cutEof)
    : retainedEnd && (!lastEnd || retainedEnd.gt(lastEnd)) ? retainedEnd : undefined;
  const parser = new Parser(tokenizer.tokens, ctx, new Location(start, start), eof);
  for (const span of tokenizer.returnTriviaSpans) parser.recordSourceDependency(span.from, span.to);
  parser.recordDepth = recordDepth;
  parser.storyFunctions = kind === "flow" ? 2 : kind === "file" ? 0 : 1;
  parser.eofOnNextLine = options.eofOnNextLine === true;
  let root: AstStatBlock;
  try {
    root = parser.parseChunk();
  } catch (caught) {
    parser.errors.push(parser.fatalError(caught));
    parser.statements.length = 0;
    root = new AstStatBlock(new Location(start, start), []);
  }
  const tokens = tokenizer.tokens;
  const statements: LuauStatementSource[] = parser.statements.map(({ statement, first, end }) => {
    const seen = new Set<number>();
    for (let i = first; i < end; i++) {
      const source = tokens[i]?.source ?? -1;
      if (source >= 0) seen.add(source);
    }
    return { statement, nodes: [...seen].sort((a, b) => a - b).map((i) => nodes[i]!) };
  });
  const unit: LuauAstUnit = { kind, root, errors: parser.errors, hotcomments: tokenizer.hotcomments, statements, unreadStatements: parser.unreadStatements };
  if (lines) {
    unit.lines = lines;
    unit.key = unitKey(tokenizer, start, eof, parser.sourceDependencies, parser.errors);
  }
  return unit;
}

function unitLinesOf(kind: LuauAstUnit["kind"], tokenizer: Tokenizer, start: Position, eofLine?: number): number[] {
  const found = new Set<number>([start.line]);
  if (eofLine !== undefined) found.add(eofLine);
  const cover = (location: Location) => {
    for (let line = location.begin.line; line <= location.end.line; line++) found.add(line);
  };
  for (const token of tokenizer.tokens) if (token.kind !== "break" || token.authoredEnd) cover(token.location);
  for (const comment of tokenizer.hotcomments) cover(comment.location);
  for (const location of tokenizer.returnSourceLines) cover(location);
  const lines = [...found].sort((a, b) => a - b);
  if (kind !== "file") return lines;
  const first = lines[0]!;
  return Array.from({ length: lines[lines.length - 1]! - first + 1 }, (_, i) => first + i);
}

function unitKey(tokenizer: Tokenizer, start: Position, eof: Position | undefined, sourceDependencies: ReadonlySet<string>, errors: readonly LuauSyntaxError[]): string {
  const parts: string[] = [`start ${start}`, `eof ${eof ?? "-"}`];
  const islandEnds = new Set<string>();
  for (const token of tokenizer.tokens) if (token.kind === "break" && token.authoredEnd) islandEnds.add(`${token.location.begin}`);
  for (const error of errors) if (islandEnds.has(`${error.location.begin}`)) parts.push(`error at island end ${error.location.begin}`);
  for (const token of tokenizer.tokens) {
    if (token.kind === "break") {
      parts.push("break");
      continue;
    }
    parts.push(`${token.kind}${token.unread ? " unread" : ""} ${token.location.begin}-${token.location.end} ${token.text}`);
    if (token.malformedName) parts.push(`malformed ${token.malformedName.location.begin}-${token.malformedName.location.end} ${token.malformedName.text}`);
    if (token.node) parts.push(nodeShape(token.node));
  }
  for (const comment of tokenizer.hotcomments) parts.push(`--! ${comment.header} ${comment.location.begin}-${comment.location.end} ${comment.content}`);
  for (const dependency of sourceDependencies) parts.push(`source ${dependency}`);
  return parts.join("\n");
}

function nodeShape(node: SyntaxNodeLike): string {
  const out: string[] = [node.name];
  const walk = (parent: SyntaxNodeLike) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      out.push(`${child.name}@${child.from - node.from}-${child.to - node.from}`);
      walk(child);
    }
  };
  walk(node);
  return out.join(" ");
}

function ref(node: SyntaxNodeLike): TreeNodeRef {
  return { name: node.name, from: node.from, to: node.to };
}

interface Vararg {
  dots: SyntaxNodeLike;
  annotation: SyntaxNodeLike | undefined;
  type: string;
}

type ParameterReading =
  | { node: SyntaxNodeLike; whole: true; vararg: Vararg | undefined }
  | { node: SyntaxNodeLike; whole: false; names: SyntaxNodeLike[]; vararg: Vararg | undefined };

type FlowPart = { node: SyntaxNodeLike } | { branch: SyntaxNodeLike; parameters: ParameterReading | undefined; sceneLocals: string[] };

interface Flow {
  header: SyntaxNodeLike;
  sceneHeader?: SyntaxNodeLike;
  sceneVararg?: Vararg;
  parameters: ParameterReading | undefined;
  body: FlowPart[];
  varargs: Vararg[];
  variadic: boolean;
  end?: SyntaxNodeLike;
}

const COMMENT_NODE = /^Luau(?!(?:SparkdownExplicit)?TargetTypeCastAfterComment$)\w*Comment$/;

export function readLuauUnits(tree: Tree, documentText: string, options: ReadOptions = {}): LuauAstUnits {
  const index = lineIndex(documentText);

  const isWhole = (node: SyntaxNodeLike): boolean => {
    const tokenizer = new Tokenizer(documentText, index);
    tokenizer.read(node);
    const parser = new Parser(tokenizer.tokens, { text: documentText, index }, new Location());
    try {
      return parser.readsAsParameterList();
    } catch (caught) {
      parser.fatalError(caught);
      return false;
    }
  };

  const varargOf = (parameters: SyntaxNodeLike): Vararg | undefined => {
    const dots = findAll(parameters, "LuauVariadicParameter", true)[0];
    if (!dots) return undefined;
    let annotation = dots.nextSibling;
    while (annotation && (NEUTRAL.test(annotation.name) || COMMENT_NODE.test(annotation.name))) annotation = annotation.nextSibling;
    if (!annotation || !isExplicitRuleName(annotation.name, "LuauTypeAnnotationOperation")) return { dots, annotation: undefined, type: "" };
    return { dots, annotation, type: documentText.slice(annotation.from, annotation.to).replace(/^\s*:/, "").trim() };
  };

  const readParameters = (header: SyntaxNodeLike): ParameterReading | undefined => {
    const node = findDescendant(header, "LuauFunctionParameters");
    if (!node) return undefined;
    if (isWhole(node)) return { node, whole: true, vararg: varargOf(node) };
    const dots = findDescendant(node, "LuauVariadicParameter");
    return { node, whole: false, names: findAll(node, "LuauFunctionParameter"), vararg: dots ? { dots, annotation: undefined, type: "" } : undefined };
  };

  const preludeNodes: SyntaxNodeLike[] = [];
  const flows: Flow[] = [];
  const open: Flow[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (FLOW_HEADERS.has(node.name)) {
      const enclosing = open[open.length - 1];
      if (enclosing && node.name === "Branch") {
        const scene = enclosing;
        const parameters = readParameters(node);
        const own = scene.variadic ? scene.varargs[0] : undefined;
        const branchVararg = parameters?.vararg;
        const roots = rootLocalsOf(tree, (from, to) => documentText.slice(from, to));
        const sceneLocals = scene.sceneHeader ? [] : roots.flowLocals(scene.header.from);
        const flow: Flow = {
          header: node,
          sceneHeader: scene.sceneHeader ?? scene.header,
          parameters: scene.parameters,
          body: parameters || sceneLocals.length ? [{ branch: node, parameters, sceneLocals }] : [],
          varargs: branchVararg ? [branchVararg] : own ? [own] : [],
          variadic: own !== undefined && branchVararg === undefined,
          ...(own && branchVararg ? { sceneVararg: own } : {}),
        };
        flows.push(flow);
        open.push(flow);
      } else {
        const parameters = readParameters(node);
        const own = parameters?.vararg;
        const flow: Flow = { header: node, parameters, body: [], varargs: own ? [own] : [], variadic: own !== undefined };
        flows.push(flow);
        open.push(flow);
      }
    } else if (node.name === "LuauEndKeyword") {
      const closed = open.pop();
      if (closed && !open.includes(closed)) closed.end = node;
    } else if (node.name === "LuauFunctionDefinition" && (open.length === 0 || scopeOf(node, (from, to) => documentText.slice(from, to)) !== "local")) {
      preludeNodes.push(node);
    } else if (LUAU_STATEMENTS.has(node.name) || node.name === "LuauFunctionDefinition") {
      const flow = open[open.length - 1];
      if (flow) flow.body.push({ node });
      else preludeNodes.push(node);
    }
  }

  const preludeTokenizer = new Tokenizer(documentText, index);
  preludeNodes.forEach((node, i) => {
    preludeTokenizer.source = i;
    preludeTokenizer.read(node);
  });
  insertStoryBreaks(preludeTokenizer, tree, documentText.length);
  const preludeStart = preludeNodes[0] ? new Position(index.lineAt(preludeNodes[0].from), 0) : new Position(0, 0);
  const prelude = readUnit("prelude", preludeTokenizer, preludeNodes.map(ref), 1, preludeStart, options);

  const units: LuauAstUnit[] = [];
  for (const flow of flows) {
    const unit = readFlow(flow, tree, documentText, index, options);
    if (unit) units.push(unit);
  }
  return { prelude, flows: units };
}

function insertStoryBreaks(tokenizer: Tokenizer, tree: Tree, end?: number): void {
  const tokens: Token[] = [];
  let previous: Token | undefined;
  const last = tokenizer.tokens[tokenizer.tokens.length - 1];
  const after: Token[] = end !== undefined && last ? [{ kind: "eof", text: "", from: end, to: end, location: tokenizer.location(end, end), source: last.source }] : [];
  for (const token of [...tokenizer.tokens, ...after]) {
    if (previous && previous.to > previous.from && previous.to < token.from && (previous.source >= 0 || token.source >= 0)) {
      const at = storyBetween(tree, tokenizer.text, previous.to, token.from);
      if (at !== undefined) {
        const word = luauNameAtStart(tokenizer.text.slice(at, token.from)) ?? tokenizer.text[at]!;
        tokens.push({ kind: "break", text: word, from: at, to: at + word.length, location: tokenizer.location(previous.to, previous.to), source: -1, story: true });
      }
    }
    if (token.kind !== "eof") tokens.push(token);
    previous = token;
  }
  const islands = tokenizer.storyIslandEnds;
  const merged: Token[] = [];
  let lastStoryBreak = -1;
  let next = 0;
  const endIsland = (island: (typeof islands)[number]) => {
    if (island.continued) return;
    if (lastStoryBreak >= island.from) {
      const shared = merged[merged.length - 1];
      if (island.loop && shared?.authoredEnd && shared.from === island.end) shared.loopHeaderEnd = true;
      return;
    }
    merged.push({ kind: "break", text: "", from: island.end, to: island.end, location: tokenizer.location(island.end, island.end), source: merged[merged.length - 1]?.source ?? island.source, story: true, authoredEnd: true, storyStatementEnd: true, ...(island.loop ? { loopHeaderEnd: true as const } : {}), ...(island.unclosed ? { unclosedEnd: true as const } : {}) });
    lastStoryBreak = island.end;
  };
  for (const token of tokens) {
    while (next < islands.length && token.from >= islands[next]!.end) {
      const island = islands[next++]!;
      if (token.authoredEnd && token.from === island.end) continue;
      endIsland(island);
    }
    merged.push(token);
    if (token.kind === "break" && token.story) lastStoryBreak = token.from;
  }
  while (next < islands.length) endIsland(islands[next++]!);
  tokenizer.tokens.length = 0;
  appendAll(tokenizer.tokens, merged);
}

function storyBetween(tree: Tree, text: string, from: number, to: number): number | undefined {
  for (let at = from; at < to; ) {
    if (/\s/.test(text[at]!)) {
      at++;
      continue;
    }
    let node: SyntaxNodeLike | null = tree.resolveInner(at, 1);
    while (node && isNeutral(node)) node = node.parent;
    if (!node || !node.name.startsWith("Luau")) return at;
    at = Math.max(at + 1, node.to);
  }
  return undefined;
}

function writeAnyParameters(tokenizer: Tokenizer, names: SyntaxNodeLike[]): void {
  names.forEach((name, i) => {
    if (i > 0) tokenizer.synthetic("symbol", ",", name.from);
    tokenizer.push("name", name.from, name.to);
    tokenizer.synthetic("symbol", ":", name.to);
    tokenizer.synthetic("name", "any", name.to);
  });
}

function readFlow(flow: Flow, tree: Tree, documentText: string, index: LineIndex, options: ReadOptions): LuauAstUnit | undefined {
  const tokenizer = new Tokenizer(documentText, index);
  const nodes: TreeNodeRef[] = [];
  const opening = flow.sceneHeader ?? flow.header;
  const headerText = documentText.slice(opening.from, opening.to);
  const headerAt = opening.from + headerText.length - headerText.trimStart().length;

  tokenizer.synthetic("keyword", "local", headerAt);
  tokenizer.synthetic("keyword", "function", headerAt);
  tokenizer.synthetic("name", "__flow", headerAt);

  const agreed = new Set(flow.varargs.map((vararg) => vararg.type)).size === 1;
  const parameters = flow.parameters;
  const own = flow.variadic ? flow.varargs[0] : undefined;
  const branchVararg = flow.variadic ? undefined : flow.varargs[0];
  let cut = Number.POSITIVE_INFINITY;
  if (flow.sceneVararg) {
    let separator = flow.sceneVararg.dots.prevSibling;
    while (separator && separator.name !== "LuauCommaSeparator") separator = separator.prevSibling;
    cut = separator ? separator.from : flow.sceneVararg.dots.from;
  }
  const named =
    parameters &&
    (parameters.whole
      ? findAll(parameters.node, "LuauFunctionParameter", true).some((name) => name.from < cut)
      : parameters.names.length > 0);

  if (parameters?.whole) {
    const list = new Tokenizer(documentText, index);
    list.read(parameters.node);
    let tokens = list.tokens;
    if (flow.sceneVararg) {
      const close = parameters.node.to - 1;
      tokens = tokens.filter((t) => t.from < cut || t.from >= close);
    }
    if (own?.annotation && !agreed) {
      const annotation = own.annotation;
      tokens = tokens.filter((t) => t.from < annotation.from || t.from >= annotation.to);
    }
    if (branchVararg) tokens = tokens.slice(0, -1);
    tokenizer.tokens.push(...tokens);
  } else if (parameters) {
    tokenizer.synthetic("symbol", "(", parameters.node.from);
    writeAnyParameters(tokenizer, parameters.names);
    if (flow.variadic) {
      if (parameters.names.length) tokenizer.synthetic("symbol", ",", parameters.node.to);
      tokenizer.synthetic("symbol", "...", parameters.node.to);
    }
    if (!branchVararg) tokenizer.synthetic("symbol", ")", parameters.node.to);
  } else {
    tokenizer.synthetic("symbol", "(", headerAt);
    if (!branchVararg) tokenizer.synthetic("symbol", ")", headerAt);
  }
  if (branchVararg) {
    if (named) tokenizer.synthetic("symbol", ",", branchVararg.dots.from);
    tokenizer.read(branchVararg.dots);
    if (branchVararg.annotation && agreed) tokenizer.read(branchVararg.annotation);
    tokenizer.synthetic("symbol", ")", branchVararg.dots.to);
  }

  let statements = 0;
  for (const part of flow.body) {
    if ("node" in part) {
      tokenizer.source = nodes.length;
      nodes.push(ref(part.node));
      const before = tokenizer.tokens.length;
      tokenizer.read(part.node);
      if (tokenizer.tokens.length > before) statements++;
      tokenizer.source = -1;
    } else {
      tokenizer.source = nodes.length;
      nodes.push(ref(part.branch));
      declareSceneLocals(tokenizer, part.branch, part.sceneLocals, documentText);
      const before = tokenizer.tokens.length;
      if (part.parameters) declareBranchParameters(tokenizer, part.branch, part.parameters, documentText);
      if (tokenizer.tokens.length > before) statements++;
      tokenizer.source = -1;
    }
  }
  if (statements === 0) return undefined;

  if (flow.end) {
    const [from, to] = trimmedRange(documentText, flow.end.from, flow.end.to);
    tokenizer.push("keyword", from, to);
    tokenizer.tokens[tokenizer.tokens.length - 1]!.story = true;
  } else {
    const last = tokenizer.tokens[tokenizer.tokens.length - 1]!;
    let at = last.to;
    for (const island of tokenizer.storyIslandEnds) if (island.unclosed && island.end > at) at = island.end;
    tokenizer.synthetic("keyword", "end", at);
  }
  insertStoryBreaks(tokenizer, tree);
  const start = new Position(index.lineAt(opening.from), 0);
  const unit = readUnit("flow", tokenizer, nodes, 2, start, options);
  unit.header = ref(flow.header);
  return unit;
}

function declareSceneLocals(tokenizer: Tokenizer, header: SyntaxNodeLike, names: string[], documentText: string): void {
  if (!names.length) return;
  const text = documentText.slice(header.from, header.to);
  const start = header.from + text.length - text.trimStart().length;
  tokenizer.synthetic("keyword", "local", start);
  names.forEach((name, i) => {
    if (i > 0) tokenizer.synthetic("symbol", ",", start);
    tokenizer.synthetic("name", name, start);
    tokenizer.synthetic("symbol", ":", start);
    tokenizer.synthetic("name", "any", start);
  });
  tokenizer.synthetic("symbol", ";", start);
}

function declareBranchParameters(tokenizer: Tokenizer, header: SyntaxNodeLike, parameters: ParameterReading, documentText: string): void {
  const text = documentText.slice(header.from, header.to);
  const start = header.from + text.length - text.trimStart().length;
  if (!parameters.whole) {
    if (!parameters.names.length) return;
    tokenizer.synthetic("keyword", "local", start);
    writeAnyParameters(tokenizer, parameters.names);
    return;
  }
  let end = parameters.node.to - 1;
  if (parameters.vararg) {
    let separator = parameters.vararg.dots.prevSibling;
    while (separator && separator.name !== "LuauCommaSeparator") separator = separator.prevSibling;
    end = separator ? separator.from : parameters.vararg.dots.from;
  }
  const named = findAll(parameters.node, "LuauFunctionParameter", true).filter((name) => name.from < end);
  if (!named.length) return;
  const list = new Tokenizer(documentText, tokenizer.index);
  list.read(parameters.node);
  tokenizer.synthetic("keyword", "local", start);
  tokenizer.tokens.push(...list.tokens.filter((t) => t.from > parameters.node.from && t.to <= end).map((t) => ({ ...t, source: tokenizer.source })));
  tokenizer.synthetic("symbol", "=", end);
  named.forEach((name, i) => {
    if (i > 0) tokenizer.synthetic("symbol", ",", name.to);
    tokenizer.tokens.push({ kind: "flowArgument", text: "", from: name.from, to: name.to, location: tokenizer.location(name.from, name.to), source: tokenizer.source });
  });
}

export function readLuauRunFile(tree: Tree, documentText: string, options: ReadOptions = {}): LuauAstUnit | undefined {
  const index = lineIndex(documentText);
  let wrapper: SyntaxNodeLike | null = null;
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === "LuauFunctionDefinition") {
      wrapper = node;
      break;
    }
  }
  const wrapped = wrapper && findChildByName(wrapper, "LuauFunctionDefinition_content");
  const body = wrapped && findChildByName(wrapped, "LuauFunctionBody");
  if (!wrapper || !body) return undefined;
  const tokenizer = new Tokenizer(documentText, index);
  tokenizer.luauThroughout = true;
  const nodes: TreeNodeRef[] = [];
  readBodyStatements(tokenizer, nodes, body);
  const fileEnd = documentText.endsWith(RUN_WRAPPER_SUFFIX) ? documentText.length - RUN_WRAPPER_SUFFIX.length : undefined;
  if (fileEnd !== undefined && wrapper.to < fileEnd) {
    tokenizer.lex(body.to, wrapper.to);
    let at = wrapper.to;
    for (let node = wrapper.nextSibling; node && node.from < fileEnd; node = node.nextSibling) {
      if (node.from > at) tokenizer.lex(at, node.from);
      tokenizer.source = nodes.length;
      nodes.push(ref(node));
      if (node.to <= fileEnd && (node.name.startsWith("Luau") || isNeutral(node))) tokenizer.read(node);
      else tokenizer.lex(node.from, Math.min(node.to, fileEnd));
      tokenizer.source = -1;
      at = Math.max(at, node.to);
    }
    if (fileEnd > at) tokenizer.lex(at, fileEnd);
  }
  if (fileEnd !== undefined) {
    const inFile = tokenizer.tokens.filter((token) => token.from < fileEnd);
    tokenizer.tokens.length = 0;
    appendAll(tokenizer.tokens, inFile);
  }
  return readUnit("file", tokenizer, nodes, 1, new Position(index.lineAt(body.from) + 1, 0), options, fileEnd);
}

export function readLuauFile(tree: Tree, documentText: string, options: ReadOptions = {}): LuauAstUnit {
  const tokenizer = new Tokenizer(documentText, lineIndex(documentText));
  tokenizer.luauThroughout = true;
  const nodes: TreeNodeRef[] = [];
  readBodyStatements(tokenizer, nodes, tree.topNode);
  return readUnit("file", tokenizer, nodes, 1, new Position(0, 0), options, documentText.length);
}

function readBodyStatements(tokenizer: Tokenizer, nodes: TreeNodeRef[], parent: SyntaxNodeLike): void {
  let at = parent.from;
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.from > at) tokenizer.lex(at, child.from);
    if (WRAPPER.test(child.name)) {
      readBodyStatements(tokenizer, nodes, child);
    } else {
      tokenizer.source = nodes.length;
      nodes.push(ref(child));
      tokenizer.read(child);
      tokenizer.source = -1;
    }
    at = Math.max(at, child.to);
  }
  if (parent.to > at) tokenizer.lex(at, parent.to);
}

const WRAPPER = /_(begin|content|end)(_c\d+)*$/;

export function readLuauBlock(nodes: readonly SyntaxNodeLike[], documentText: string, afterType = false, options: ReadOptions = {}): LuauAstUnit {
  const index = lineIndex(documentText);
  const tokenizer = new Tokenizer(documentText, index);
  const refs: TreeNodeRef[] = [];
  const at = nodes[0]?.from;
  if (afterType && at !== undefined) {
    tokenizer.synthetic("name", "type", at);
    tokenizer.synthetic("name", "_", at);
    tokenizer.synthetic("symbol", "=", at);
    tokenizer.synthetic("name", "any", at);
  }
  for (const node of nodes) {
    tokenizer.source = refs.length;
    refs.push(ref(node));
    tokenizer.read(node);
  }
  tokenizer.source = -1;
  const first = tokenizer.tokens[0];
  const unit = readUnit("block", tokenizer, refs, 1, first ? first.location.begin : new Position(0, 0), options);
  if (!afterType || at === undefined) return unit;
  return { ...unit, statements: unit.statements.slice(1) };
}

export function readLuauStatementCandidate(
  node: SyntaxNodeLike,
  documentText: string,
  from: number,
  to: number,
  options: ReadOptions = {},
): Pick<LuauAstUnit, "root" | "errors"> {
  const index = lineIndex(documentText);
  const tokenizer = new Tokenizer(documentText, index);
  tokenizer.luauThroughout = true;
  const firstChildren = new Map<SyntaxNodeLike, SyntaxNodeLike>();
  let root = node;
  while ((root.from > from || root.to < to) && !isTopLevelNode(root)) {
    const parent = root.parent!;
    firstChildren.set(parent, root);
    root = parent;
  }
  const statements = [root];
  for (let next = root.nextSibling; next && statements.at(-1)!.to < to; next = next.nextSibling) statements.push(next);
  if (from < node.from || from > node.to || to < from || to > Math.min(statements.at(-1)!.to, documentText.length)) {
    throw new Error("Statement diagnostic span lies outside its document tree");
  }
  const read = (current: SyntaxNodeLike): void => {
    if (current.to <= from || current.from >= to) return;
    if (current.from >= from && current.to <= to && !WRAPPER.test(current.name)) {
      if (current.name.startsWith("Luau") && !isErrorNode(current)) tokenizer.read(current);
      else tokenizer.lex(current.from, current.to);
      return;
    }
    let at = Math.max(from, current.from);
    for (let child = firstChildren.get(current) ?? current.firstChild; child; child = child.nextSibling) {
      if (child.from >= to) break;
      if (child.to <= from) continue;
      if (child.from > at) tokenizer.lex(at, Math.min(to, child.from));
      read(child);
      at = Math.max(at, Math.min(to, child.to));
    }
    if (at < Math.min(to, current.to)) tokenizer.lex(at, Math.min(to, current.to));
  };
  let at = from;
  for (const statement of statements) {
    if (statement.from > at) tokenizer.lex(at, Math.min(to, statement.from));
    read(statement);
    at = Math.max(at, Math.min(to, statement.to));
  }
  const result = readUnit("block", tokenizer, [], 1, index.position(from), options, to);
  return { root: result.root, errors: result.errors };
}

const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const plainName = (text: string): boolean => PLAIN_NAME.test(text) && !KEYWORDS.has(text);

function plainNumber(text: string, location: Location): AstExprConstantNumber | null {
  const value = numberValue(text);
  return value === undefined ? null : new AstExprConstantNumber(location, value);
}

function plainNegation(node: SyntaxNodeLike, documentText: string, at: (begin: number, end: number) => Location): AstExpr | null {
  const content = findChildByName(node, "LuauArithmeticOperation_content");
  const parts: SyntaxNodeLike[] = [];
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (readsNoValueToken(child, documentText)) continue;
    parts.push(child);
  }
  const [operator, operand] = parts;
  if (parts.length !== 2 || operator!.name !== "LuauArithmeticOperator" || !isNumber(operand!)) return null;
  const [opFrom, opTo] = trimmedRange(documentText, operator!.from, operator!.to);
  if (documentText.slice(opFrom, opTo) !== "-") return null;
  const [numberFrom, numberTo] = trimmedRange(documentText, operand!.from, operand!.to);
  const number = plainNumber(documentText.slice(numberFrom, numberTo), at(numberFrom, numberTo));
  return number ? new AstExprUnary(at(opFrom, numberTo), UnaryOp.Minus, number) : null;
}

export function readLuauPlainValue<N extends SyntaxNodeLike>(nodes: readonly N[], documentText: string): { expr: AstExpr; node: N } | null {
  let value: N | undefined;
  for (const node of nodes) {
    if (readsNoValueToken(node, documentText)) continue;
    if (value) return null;
    value = node;
  }
  const expr = value ? plainValue(value, documentText) : null;
  return value && expr ? { expr, node: value } : null;
}

function plainValue(node: SyntaxNodeLike, documentText: string): AstExpr | null {
  const [from, to] = trimmedRange(documentText, node.from, node.to);
  if (from === to) return null;
  const index = lineIndex(documentText);
  const at = (begin: number, end: number) => new Location(index.position(begin), index.position(end));
  const text = documentText.slice(from, to);
  if (isNumber(node)) return plainNumber(text, at(from, to));
  if (isQuotedString(node)) {
    const token = { kind: "string" as const, text };
    if (!isFinished(token) || (node.name === "LuauDoubleQuotedString" && hasInterpolation(node))) return null;
    const value = quotedValue(text.slice(1, text.length - 1));
    return value === undefined ? null : new AstExprConstantString(at(from, to), value, QuoteStyle.QuotedSimple);
  }
  if (node.name === "LuauBoolean") {
    if (text !== "true" && text !== "false") return null;
    return new AstExprConstantBool(at(from, to), text === "true");
  }
  if (node.name === "LuauArithmeticOperation") return plainNegation(node, documentText, at);
  if (node.name === "LuauAccessPath") return plainReference(node, documentText, from, to, at);
  return null;
}

function plainReference(
  node: SyntaxNodeLike,
  documentText: string,
  from: number,
  to: number,
  at: (begin: number, end: number) => Location,
): AstExpr | null {
  const content = findChildByName(node, "LuauAccessPath_content");
  const parts: SyntaxNodeLike[] = [];
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name !== "LuauAccessPart" || parts.length === 2) return null;
    parts.push(child);
  }
  const [base, access] = parts;
  const kind = base && findDescendant(base, "LuauVariableName");
  const accessor = access && findChildByName(access, "LuauPropertyAccessor");
  const operator = accessor && findDescendant(accessor, "LuauAccessorOperator");
  const name = accessor && findDescendant(accessor, "LuauPropertyName");
  if (!kind || !operator || !name) return null;
  if (kind.from !== from || operator.from !== kind.to || name.from !== operator.to || name.to !== to) return null;
  const kindText = documentText.slice(kind.from, kind.to);
  const nameText = documentText.slice(name.from, name.to);
  if (documentText.slice(operator.from, operator.to) !== "." || !plainName(kindText) || !plainName(nameText)) return null;
  const global = new AstExprGlobal(at(kind.from, kind.to), kindText);
  return new AstExprIndexName(at(from, to), global, nameText, at(name.from, name.to), at(operator.from, operator.to).begin, ".");
}

export function readLuauExpression(nodes: SyntaxNodeLike | readonly SyntaxNodeLike[], documentText: string): { expr: AstExpr; errors: LuauSyntaxError[] } {
  const index = lineIndex(documentText);
  const tokenizer = new Tokenizer(documentText, index);
  const list: readonly SyntaxNodeLike[] = Array.isArray(nodes) ? nodes : [nodes as SyntaxNodeLike];
  for (const node of list) tokenizer.read(node);
  const last = list[list.length - 1];
  if (tokenizer.tokens.length === 0 && last) tokenizer.synthetic("eof", "", last.to);
  return parseLoneTokens(tokenizer, documentText, index);
}

const NO_LOCATION = new Location();

class AheadTokenizer extends Tokenizer {
  constructor(text: string, tokens: Token[]) {
    super(text, new LineIndex("", [0]));
    (this as { tokens: Token[] }).tokens = tokens;
    this.interpBraces = [...(tokens[tokens.length - 1]?.openInterpolations ?? [])];
  }

  override location(): Location {
    return NO_LOCATION;
  }

  override lexOne(i: number, to: number): number {
    const count = this.tokens.length;
    const end = super.lexOne(i, to);
    const last = this.tokens[this.tokens.length - 1];
    if (last && this.tokens.length > count && this.interpBraces.length > 0) last.openInterpolations = [...this.interpBraces];
    return end;
  }
}

interface Ahead {
  readonly text: string;
  readonly tokenizer: AheadTokenizer;
  at: number;
  readonly resumes: number[];
}

const RESUME_GAP = 64;

let lastAhead: Ahead | undefined;

const LEX_LOOKAHEAD = 64;

function aheadOf(documentText: string): Ahead {
  const last = lastAhead;
  if (last?.text === documentText) return last;
  let kept: Token[] = [];
  let resumes: number[] = [];
  const edit = editTo(aheadEdit, documentText);
  aheadEdit = undefined;
  if (last && edit) {
    const limit = edit.from - LEX_LOOKAHEAD - 1;
    kept = last.tokenizer.tokens;
    kept.length = countUpTo(kept, (token) => token.to, limit);
    resumes = last.resumes;
    resumes.length = countUpTo(resumes, (offset) => offset, limit);
  }
  const at = Math.max(kept[kept.length - 1]?.to ?? 0, resumes[resumes.length - 1] ?? 0);
  const ahead: Ahead = { text: documentText, tokenizer: new AheadTokenizer(documentText, kept), at, resumes };
  lastAhead = ahead;
  return ahead;
}

function countUpTo<T>(items: readonly T[], offset: (item: T) => number, limit: number): number {
  let count = 0;
  let hi = items.length;
  while (count < hi) {
    const mid = (count + hi) >> 1;
    if (offset(items[mid]!) <= limit) count = mid + 1;
    else hi = mid;
  }
  return count;
}

function lexAhead(documentText: string, target: number): Token[] {
  const ahead = aheadOf(documentText);
  const tokens = ahead.tokenizer.tokens;
  const resumes = ahead.resumes;
  const end = documentText.length;
  while (ahead.at < end) {
    const last = tokens[tokens.length - 1];
    if (last && last.from >= target) break;
    const count = tokens.length;
    ahead.at = ahead.tokenizer.lexOne(ahead.at, end);
    if (tokens.length === count && ahead.at < end && ahead.at - Math.max(last?.to ?? 0, resumes[resumes.length - 1] ?? 0) >= RESUME_GAP) {
      resumes.push(ahead.at);
    }
  }
  return tokens;
}

function firstFrom(tokens: readonly Token[], from: number): number {
  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tokens[mid]!.from < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function lexLuauDocumentForTesting(documentText: string): readonly { kind: string; text: string; from: number; to: number }[] {
  const tokenizer = new AheadTokenizer(documentText, []);
  tokenizer.lex(0, documentText.length);
  return tokenizer.tokens;
}

export function nextLuauToken(from: number, documentText: string, to = documentText.length): { text: string; from: number } | null {
  const tokens = lexAhead(documentText, from);
  const token = tokens[firstFrom(tokens, from)];
  if (!token || token.from >= to || token.kind === "eof") return null;
  return { text: token.kind === "name" || token.kind === "keyword" ? token.text : token.text[0]!, from: token.from };
}

export function isLuauNameAt(from: number, documentText: string): boolean {
  const tokens = lexAhead(documentText, from);
  const token = tokens[firstFrom(tokens, from)];
  return token?.from === from && token.kind === "name";
}

export interface LuauTrivia {
  tokens: { from: number; to: number; text: string }[];
  comments: { from: number; to: number; line: boolean }[];
}

export function readLuauTrivia(documentText: string, from: number, to: number): LuauTrivia {
  const tokenizer = new Tokenizer(documentText, lineIndex(documentText));
  tokenizer.lex(from, to);
  const tokens = tokenizer.tokens.map(({ from, to, text }) => ({ from, to, text }));
  const comments: LuauTrivia["comments"] = [];
  let at = from;
  for (let index = 0; index <= tokens.length; index++) {
    const gapEnd = tokens[index]?.from ?? to;
    while (at < gapEnd) {
      if (documentText.startsWith("--", at)) {
        const end = skipComment(documentText, at, gapEnd);
        comments.push({ from: at, to: end, line: !/^--\[=*\[/.test(documentText.slice(at, at + 64)) });
        at = end;
      } else {
        at += 1;
      }
    }
    at = tokens[index]?.to ?? to;
  }
  return { tokens, comments };
}

export function readLuauExpressionAfter(from: number, documentText: string, to?: number): { expr: AstExpr; errors: LuauSyntaxError[] } {
  const index = lineIndex(documentText);
  const tokenizer = new Tokenizer(documentText, index);
  const tokens = lexAhead(documentText, Math.max(from, to ?? Infinity));
  const start = firstFrom(tokens, from);
  const place = (token: Token): Token => ({ ...token, location: tokenizer.location(token.from, token.to) });
  if (to === undefined) {
    for (let at = start; at < tokens.length; at++) tokenizer.tokens.push(place(tokens[at]!));
  } else {
    for (let at = start; at < tokens.length && tokens[at]!.from < to; at++) {
      const token = tokens[at]!;
      if (token.to <= to) tokenizer.tokens.push(place(token));
      else {
        tokenizer.lex(token.from, to, tokens[at - 1]?.openInterpolations);
        break;
      }
    }
    tokenizer.synthetic("eof", "", to);
  }
  if (tokenizer.tokens.length === 0) tokenizer.synthetic("eof", "", documentText.length);
  return parseLoneTokens(tokenizer, documentText, index);
}

export function luauPositionOffset(position: Pick<Position, "line" | "column">, documentText: string): number {
  return (lineIndex(documentText).starts[position.line] ?? documentText.length) + position.column;
}

export function readLuauMethod(node: SyntaxNodeLike, documentText: string): ReturnType<typeof parseLoneTokens> {
  const index = lineIndex(documentText);
  const tokenizer = new Tokenizer(documentText, index);
  const name = findDescendant(node, "LuauFunctionName");
  const parameters = findDescendant(node, "LuauFunctionParameters");
  tokenizer.synthetic("keyword", "function", parameters?.from ?? name?.to ?? node.from, true);
  const readWithoutName = (around: SyntaxNodeLike): void =>
    tokenizer.readChildren(around, (child) => {
      if (!name || child.to <= name.from || child.from >= name.to) return false;
      if (child.from !== name.from || child.to !== name.to) readWithoutName(child);
      return true;
    });
  readWithoutName(node);
  return parseLoneTokens(tokenizer, documentText, index);
}

export function readLuauStatements(nodes: readonly SyntaxNodeLike[], documentText: string): ReturnType<typeof parseLoneTokens> {
  const index = lineIndex(documentText);
  const tokenizer = new Tokenizer(documentText, index);
  const from = nodes[0]?.from ?? 0;
  tokenizer.synthetic("keyword", "function", from, true);
  tokenizer.synthetic("symbol", "(", from);
  tokenizer.synthetic("symbol", ")", from);
  for (const node of nodes) tokenizer.read(node);
  tokenizer.synthetic("keyword", "end", nodes[nodes.length - 1]?.to ?? from);
  return parseLoneTokens(tokenizer, documentText, index);
}

function parseLoneTokens(
  tokenizer: Tokenizer,
  documentText: string,
  index: LineIndex,
): { expr: AstExpr; errors: LuauSyntaxError[]; unreadStatements: readonly { from: number; to: number }[] } {
  const first = tokenizer.tokens[0];
  const start = first ? first.location : new Location();
  const parser = new Parser(tokenizer.tokens, { text: documentText, index }, new Location(start.begin, start.begin));
  let expr: AstExpr;
  try {
    expr = parser.parseLoneExpression();
  } catch (caught) {
    const error = parser.fatalError(caught);
    parser.errors.push(error);
    expr = new AstExprError(error.location, [], parser.errors.length - 1);
  }
  return { expr, errors: parser.errors, unreadStatements: parser.unreadStatements };
}
