import type { DirectiveBracket, DirectiveKind } from "../compiler/utils/readDirective";

export const SCANNED_MARKS: readonly string[] = ["^", "*", "_", "~~", "::"];

const SCAN_OPEN_POINT = 0xe000;
const SCAN_CLOSE_POINT = 0xe001;
const SPAN_CLOSE_POINT = 0xe002;
const SPAN_END_POINT = 0xe003;
const TAG_POINT = 0xe004;
const DIRECTIVE_POINT = 0xe005;
const SINGLE_CODES = 6;
const SPAN_KIND_BASE = 0xe010;
const LENGTH_DIGIT_BASE = 0xe020;
const LENGTH_DIGITS = 32;
const TAG_BYTE_BASE = 0xe100;
const TAG_BYTES = 256;

export const SCAN_OPEN = String.fromCharCode(SCAN_OPEN_POINT);
export const SCAN_CLOSE = String.fromCharCode(SCAN_CLOSE_POINT);
export const SPAN_CLOSE = String.fromCharCode(SPAN_CLOSE_POINT);
export const SPAN_END = String.fromCharCode(SPAN_END_POINT);
export const TAG = String.fromCharCode(TAG_POINT);
export const DIRECTIVE = String.fromCharCode(DIRECTIVE_POINT);

const SPAN_MARK_CHARACTERS = ["*", "_", "^", "~", ":", "`"];

const range = (from: number, count: number) =>
  `${String.fromCharCode(from)}-${String.fromCharCode(from + count - 1)}`;
const STYLE_CODE_CLASS = `[${range(SCAN_OPEN_POINT, SINGLE_CODES)}${range(SPAN_KIND_BASE, SPAN_MARK_CHARACTERS.length)}${range(LENGTH_DIGIT_BASE, LENGTH_DIGITS)}${range(TAG_BYTE_BASE, TAG_BYTES)}]`;
const STYLE_CODE = new RegExp(STYLE_CODE_CLASS);
const STYLE_CODES = new RegExp(STYLE_CODE_CLASS, "g");
const TAG_CODE = new RegExp(`${TAG}[${range(TAG_BYTE_BASE, TAG_BYTES)}]*`, "g");

const byteCode = (marker: string, content: string): string => {
  let code = marker;
  for (const byte of new TextEncoder().encode(content)) {
    code += String.fromCharCode(TAG_BYTE_BASE + byte);
  }
  return code;
};

export function tagCode(content: string): string {
  return byteCode(TAG, content);
}

const tagByte = (character: string | undefined): number => {
  const point = character?.charCodeAt(0) ?? -1;
  return point >= TAG_BYTE_BASE && point < TAG_BYTE_BASE + TAG_BYTES
    ? point - TAG_BYTE_BASE
    : -1;
};

const readByteCode = (
  marker: string,
  characters: ArrayLike<string>,
  index: number,
): { content: string; next: number } | undefined => {
  if (characters[index] !== marker) return undefined;
  const bytes: number[] = [];
  let next = index + 1;
  for (let byte = tagByte(characters[next]); byte >= 0; byte = tagByte(characters[next])) {
    bytes.push(byte);
    next++;
  }
  return { content: new TextDecoder().decode(Uint8Array.from(bytes)), next };
};

export function readTagCode(
  characters: ArrayLike<string>,
  index: number,
): { content: string; next: number } | undefined {
  return readByteCode(TAG, characters, index);
}

export function isTagCodeCharacter(character: string): boolean {
  return character === TAG || tagByte(character) >= 0;
}

export type CarriedClauseValue = string | number | true | null;

export type CarriedClauses = Record<string, CarriedClauseValue>;

export interface CarriedWith {
  name: string;
  clauses: CarriedClauses;
}

export interface CarriedDirective {
  written: string;
  bracket: DirectiveBracket;
  kind: DirectiveKind;
  control?: string;
  target?: string;
  names: string[];
  destination?: string;
  clauses: CarriedClauses;
  with?: CarriedWith[];
}

export function directiveCode(directive: CarriedDirective): string {
  return byteCode(DIRECTIVE, JSON.stringify(directive));
}

export function readDirectiveCode(
  characters: ArrayLike<string>,
  index: number,
): { directive: CarriedDirective; next: number } | undefined {
  const code = readByteCode(DIRECTIVE, characters, index);
  if (!code?.content) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(code.content);
  } catch {
    return undefined;
  }
  return isCarriedDirective(value) ? { directive: value, next: code.next } : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isOptionalString = (value: unknown) =>
  value === undefined || typeof value === "string";

const isCarriedWith = (value: unknown) =>
  isRecord(value) && typeof value["name"] === "string" && isRecord(value["clauses"]);

function isCarriedDirective(value: unknown): value is CarriedDirective {
  return (
    isRecord(value) &&
    typeof value["written"] === "string" &&
    (value["bracket"] === "image" || value["bracket"] === "audio") &&
    typeof value["kind"] === "string" &&
    isOptionalString(value["control"]) &&
    isOptionalString(value["target"]) &&
    isOptionalString(value["destination"]) &&
    Array.isArray(value["names"]) &&
    value["names"].every((name) => typeof name === "string") &&
    isRecord(value["clauses"]) &&
    (value["with"] === undefined ||
      (Array.isArray(value["with"]) && value["with"].every(isCarriedWith)))
  );
}

export function carriedDirectives(text: string): CarriedDirective[] {
  const directives: CarriedDirective[] = [];
  for (let at = text.indexOf(DIRECTIVE); at >= 0; at = text.indexOf(DIRECTIVE, at + 1)) {
    const code = readDirectiveCode(text, at);
    if (code) directives.push(code.directive);
  }
  return directives;
}

function splitDirectiveCodes(text: string): { codes: string; rest: string } {
  if (!text.includes(DIRECTIVE)) return { codes: "", rest: text };
  let codes = "";
  let rest = "";
  for (let i = 0; i < text.length; ) {
    const code = readDirectiveCode(text, i);
    if (code) {
      codes += text.slice(i, code.next);
      i = code.next;
      while (text[i] === " " || text[i] === "\t") i++;
    } else {
      rest += text[i];
      i++;
    }
  }
  return { codes, rest };
}

export function stripDirectiveCodes(text: string): string {
  return splitDirectiveCodes(text).rest;
}

export function directiveCodes(text: string): string {
  return splitDirectiveCodes(text).codes;
}

export function stripTagCodes(text: string): string {
  return text.includes(TAG) ? text.replace(TAG_CODE, "") : text;
}

export function spanOpen(mark: string): string {
  const kind = SPAN_MARK_CHARACTERS.indexOf(mark[0] ?? "");
  if (kind < 0) {
    throw new Error(`Not a span mark: ${JSON.stringify(mark)}`);
  }
  let digits = "";
  for (let length = mark.length; digits === "" || length > 0; ) {
    digits =
      String.fromCharCode(LENGTH_DIGIT_BASE + (length % LENGTH_DIGITS)) +
      digits;
    length = Math.floor(length / LENGTH_DIGITS);
  }
  return String.fromCharCode(SPAN_KIND_BASE + kind) + digits;
}

const lengthDigit = (character: string | undefined): number => {
  const point = character?.charCodeAt(0) ?? -1;
  return point >= LENGTH_DIGIT_BASE && point < LENGTH_DIGIT_BASE + LENGTH_DIGITS
    ? point - LENGTH_DIGIT_BASE
    : -1;
};

export function readSpanOpen(
  characters: ArrayLike<string>,
  index: number,
  longest = Infinity,
): { mark: string; next: number } | undefined {
  const kind =
    (characters[index]?.charCodeAt(0) ?? -1) - SPAN_KIND_BASE;
  const character = SPAN_MARK_CHARACTERS[kind];
  if (kind < 0 || !character) return undefined;
  let next = index + 1;
  let length = 0;
  for (let digit = lengthDigit(characters[next]); digit >= 0; ) {
    length = length * LENGTH_DIGITS + digit;
    next++;
    digit = lengthDigit(characters[next]);
  }
  if (length > longest) return undefined;
  return { mark: character.repeat(length), next };
}

export interface SpanStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  centered: boolean;
  wavy: boolean;
  shaky: boolean;
  raw: boolean;
}

export function spanStyle(marks: readonly string[]): SpanStyle {
  const has = (test: (mark: string) => boolean) => marks.some(test);
  const boldItalic = has((m) => m.startsWith("***"));
  return {
    bold: boldItalic || has((m) => m === "**"),
    italic: boldItalic || has((m) => m === "*"),
    underline: has((m) => m.startsWith("_")),
    centered: has((m) => m.startsWith("^")),
    wavy: has((m) => m.startsWith("~~")),
    shaky: has((m) => m.startsWith("::")),
    raw: has((m) => m.startsWith("`")),
  };
}

export function isStyleCode(character: string): boolean {
  return character.length === 1 && STYLE_CODE.test(character);
}

export function hasStyleCodes(text: string): boolean {
  return STYLE_CODE.test(text);
}

export function stripStyleCodes(text: string): string {
  return STYLE_CODE.test(text) ? text.replace(STYLE_CODES, "") : text;
}

export function writesNothing(text: string): boolean {
  return text.length > 0 && [...text].every((c) => c === SCAN_OPEN || c === SCAN_CLOSE || c === SPAN_END);
}

export function writtenText(
  text: string,
  open: string[] = [],
  longest = Infinity,
): string {
  if (!STYLE_CODE.test(text)) return text;
  let out = "";
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    const tag = readTagCode(text, i);
    if (tag) {
      out += `<${tag.content}>`;
      i = tag.next;
      continue;
    }
    const directive = readDirectiveCode(text, i);
    if (directive) {
      out += directive.directive.written;
      i = directive.next;
      continue;
    }
    const opened = readSpanOpen(text, i, longest);
    if (opened) {
      open.push(opened.mark);
      out += opened.mark;
      i = opened.next;
      continue;
    }
    if (c === SPAN_CLOSE) {
      out += open.pop() ?? "";
    } else if (c === SPAN_END) {
      open.pop();
    } else if (!isStyleCode(c)) {
      out += c;
    }
    i++;
  }
  return out;
}

export function trimStyledBounds(
  text: string,
  { start = true, end = true }: { start?: boolean; end?: boolean } = {},
): { from: number; to: number } {
  const visible = (c: string) =>
    c !== SCAN_OPEN &&
    c !== SCAN_CLOSE &&
    c !== SPAN_END &&
    c !== DIRECTIVE &&
    tagByte(c) < 0 &&
    !/\s/.test(c);
  let from = 0;
  let to = text.length;
  if (start) {
    while (from < to && !visible(text[from]!)) from++;
  }
  if (end) {
    while (to > from && !visible(text[to - 1]!)) to--;
  }
  return { from, to };
}

export function trimStyled(
  text: string,
  options: { start?: boolean; end?: boolean } = {},
): string {
  if (!STYLE_CODE.test(text)) {
    const { start = true, end = true } = options;
    return start && end ? text.trim() : start ? text.trimStart() : text.trimEnd();
  }
  const { from, to } = trimStyledBounds(text, options);
  const codes = (part: string) => [...part].filter(isStyleCode).join("");
  return codes(text.slice(0, from)) + text.slice(from, to) + codes(text.slice(to));
}

export function scanned(text: string): string {
  return SCAN_OPEN + stripStyleCodes(text) + SCAN_CLOSE;
}
