import type { SyntaxNode } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName } from "../../syntax/cstTraversal";
import { isExplicitRuleName } from "../../syntax/ruleNames";
import {
  AstExpr,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprSparkdownConditionalAlternator,
  AstExprSparkdownDivertTarget,
  AstExprSparkdownRegex,
  AstExprSparkdownSequentialAlternator,
  AstExprTable,
  AstExprVarargs,
  AstLocal,
  AstType,
  AstTypePack,
  TableItemKind,
  type AstTypeList,
  type SparkdownSource,
} from "../luau/Ast";
import { Location, Position } from "../luau/Location";
import { COMMENT, isSparkdownExpression, NEUTRAL } from "./LuauUnitNodes";
import {
  BACKTICK_INTERPOLATION,
  CALL_SHORTHANDS,
  DOUBLE_QUOTED_INTERPOLATION,
  INTERPOLATED_STRING,
  RAW_STRING,
  type LineIndexLike,
  type Token,
} from "./luauReadTypes";

export class LineIndex implements LineIndexLike {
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

export class UnitLineIndex extends LineIndex {
  constructor(
    index: LineIndexLike,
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

const IF_EXPRESSION_RULES = ["LuauTernaryExpression", "LuauTernaryElseifClause", "LuauElseOperator"];

export function isIfExpressionKeyword(node: SyntaxNodeLike | undefined): boolean {
  let rule = node?.parent;
  while (rule && rule.name.includes("_")) rule = rule.parent;
  return !!rule && IF_EXPRESSION_RULES.some((name) => isExplicitRuleName(rule!.name, name));
}

function nameTest(pattern: RegExp): (node: SyntaxNodeLike) => boolean {
  const results: (boolean | undefined)[] = [];
  return (node) => {
    const id = (node as Partial<SyntaxNode>).type?.id;
    return id === undefined ? pattern.test(node.name) : (results[id] ??= pattern.test(node.name));
  };
}

const ERROR_NODES: ReadonlySet<string> = new Set(["ERROR_UNRECOGNIZED", "ERROR_INCOMPLETE"]);
export const isErrorNode = (node: SyntaxNodeLike): boolean => ERROR_NODES.has(node.name);
export const isQuotedString = nameTest(/^Luau(DoubleQuoted|SingleQuoted)String$/);
export const readsFromTree = (node: SyntaxNodeLike): boolean =>
  isQuotedString(node) ||
  node.name === RAW_STRING ||
  node.name === INTERPOLATED_STRING ||
  node.name === "LuauNewExpression" ||
  isSparkdownExpression(node) ||
  node.name === "LuauAssignmentOperation";
export const isNumber = nameTest(/^LuauNumeric\w+$/);
export const isComment = nameTest(COMMENT);
export const isNeutral = nameTest(NEUTRAL);
export const isWhitespace = nameTest(/^(Newline|OptionalWhitespace|RequiredWhitespace|ExtraWhitespace|Whitespace)$/);

export function isUnfinishedLongComment(node: SyntaxNodeLike, text: string): boolean {
  const long = /^--\[(=*)\[/.exec(text.slice(node.from, node.to));
  return long !== null && text.indexOf(`]${long[1]}]`, node.from + long[0].length) < 0;
}

export const readsNoValueToken = (node: SyntaxNodeLike, text: string): boolean =>
  isWhitespace(node) || (isComment(node) && !isUnfinishedLongComment(node, text));

export function readsNoTokens(node: SyntaxNode): boolean {
  return !node.type.isError && !node.name.startsWith("Luau") && (!isNeutral(node) || isWhitespace(node));
}

export function trimmedRange(text: string, from: number, to: number): [number, number] {
  while (from < to && /\s/.test(text[from]!)) from++;
  while (to > from && /\s/.test(text[to - 1]!)) to--;
  return [from, to];
}

export function returnSuffixSpan(text: string, index: LineIndexLike, from: number): { to: number; triviaEnd: number; unfinished?: number } {
  let to = index.lineEnd(index.lineAt(from));
  let at = from;
  while (at < to) {
    if (/\s/.test(text[at]!) || text[at] === ";") {
      at++;
      continue;
    }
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

export function sectionEnd(text: string, at: number, to: number): { end: number; opens: boolean; finished: boolean } {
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

export function appendAll<T>(target: T[], items: readonly T[]): void {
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

export function describe(token: Token): string {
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

export function describeKind(token: Token): string {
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

export const utf8Encoder = new TextEncoder();

export function byteString(bytes: ArrayLike<number>): string {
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

const isHexByte = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
const hexByteValue = (c: number) => (c <= 57 ? c - 48 : (c | 0x20) - 87);

function decodeUnicodeEscape(bytes: Uint8Array, start: number, out: number[]): number | undefined {
  let i = start;
  if (i + 3 > bytes.length || bytes[i] !== 0x7b) return undefined;
  i++;
  if (bytes[i] === 0x7d) return undefined;
  let code = 0;
  for (let j = 0; j < 16; j++) {
    if (i === bytes.length) return undefined;
    if (bytes[i] === 0x7d) break;
    if (!isHexByte(bytes[i]!)) return undefined;
    code = (16 * code + hexByteValue(bytes[i]!)) >>> 0;
    i++;
  }
  if (i === bytes.length || bytes[i] !== 0x7d) return undefined;
  const encoded = utf8(code);
  if (!encoded) return undefined;
  out.push(...encoded);
  return i + 1;
}

function decodeEscape(bytes: Uint8Array, escape: number, start: number, out: number[]): number | undefined {
  let i = start;
  if (escape === 0x0a) {
    out.push(0x0a);
    return i;
  }
  if (escape === 0x0d) {
    out.push(0x0a);
    return bytes[i] === 0x0a ? i + 1 : i;
  }
  if (escape === 0) return undefined;
  if (escape === 0x78) {
    if (i + 2 > bytes.length || !isHexByte(bytes[i]!) || !isHexByte(bytes[i + 1]!)) return undefined;
    out.push(hexByteValue(bytes[i]!) * 16 + hexByteValue(bytes[i + 1]!));
    return i + 2;
  }
  if (escape === 0x7a) {
    while (i < bytes.length && (bytes[i] === 0x20 || (bytes[i]! >= 0x09 && bytes[i]! <= 0x0d))) i++;
    return i;
  }
  if (escape === 0x75) return decodeUnicodeEscape(bytes, i, out);
  if (escape >= 0x30 && escape <= 0x39) {
    let code = escape - 0x30;
    for (let j = 0; j < 2 && i < bytes.length && bytes[i]! >= 0x30 && bytes[i]! <= 0x39; j++) {
      code = 10 * code + (bytes[i++]! - 0x30);
    }
    if (code > 0xff) return undefined;
    out.push(code);
    return i;
  }
  out.push(unescape(String.fromCharCode(escape)));
  return i;
}

export function quotedValue(raw: string): string | undefined {
  const bytes = utf8Encoder.encode(raw);
  const out: number[] = [];
  for (let i = 0; i < bytes.length; ) {
    if (bytes[i] !== 0x5c) {
      out.push(bytes[i++]!);
      continue;
    }
    if (i + 1 === bytes.length) return undefined;
    const next = decodeEscape(bytes, bytes[i + 1]!, i + 2, out);
    if (next === undefined) return undefined;
    i = next;
  }
  return byteString(out);
}

export function rawValue(text: string): string {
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

export function numberValue(text: string): number | undefined {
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

export function isConstantLiteral(expr: AstExpr): boolean {
  return expr instanceof AstExprConstantNil || expr instanceof AstExprConstantBool || expr instanceof AstExprConstantNumber || expr instanceof AstExprConstantString;
}

export function isLiteralTable(expr: AstExpr): boolean {
  if (!(expr instanceof AstExprTable)) return false;
  for (const item of expr.items) {
    if (item.kind === TableItemKind.General) return false;
    if (!isConstantLiteral(item.value) && !isLiteralTable(item.value)) return false;
  }
  return true;
}

export function deprecatedArgsErrors(attrLoc: Location, args: AstExpr[]): [Location, string][] {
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

export function closingBraceFollows(tokens: readonly Token[], at: number): boolean {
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

export function hasClosingBacktick(text: string, node: SyntaxNodeLike): boolean {
  const end = findChildByName(node, "LuauInterpolatedString_end");
  return !!end && /`/.test(text.slice(end.from, end.to));
}

export function isFinished(token: Pick<Token, "kind" | "text">): boolean {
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

export function stringPartNodes(node: SyntaxNodeLike, interpolation: string, found: SyntaxNodeLike[] = []): SyntaxNodeLike[] {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === interpolation || CALL_SHORTHANDS.has(child.name)) found.push(child);
    else stringPartNodes(child, interpolation, found);
  }
  return found;
}

export function hasInterpolation(node: SyntaxNodeLike): boolean {
  return stringPartNodes(node, DOUBLE_QUOTED_INTERPOLATION).length > 0;
}

export function sparkdownExpression(token: Token, visibleLocals?: ReadonlyMap<string, AstLocal>): AstExpr {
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

export function typeList(types: AstType[], tailType: AstTypePack | undefined): AstTypeList {
  return tailType ? { types, tailType } : { types };
}

export function isEnoughValues(values: AstExpr[], expected: number): boolean {
  const last = values[values.length - 1];
  if (last instanceof AstExprCall || last instanceof AstExprVarargs) return true;
  return values.length >= expected;
}

export function findDescendant(node: SyntaxNodeLike, name: string): SyntaxNodeLike | undefined {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (isExplicitRuleName(child.name, name)) return child;
    const found = findDescendant(child, name);
    if (found) return found;
  }
  return undefined;
}

export function findAll(node: SyntaxNodeLike, name: string, outsideAnnotations = false, found: SyntaxNodeLike[] = []): SyntaxNodeLike[] {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (isExplicitRuleName(child.name, name)) found.push(child);
    else if (!outsideAnnotations || !isExplicitRuleName(child.name, "LuauTypeAnnotationOperation")) findAll(child, name, outsideAnnotations, found);
  }
  return found;
}
