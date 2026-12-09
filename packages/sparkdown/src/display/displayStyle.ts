import { tagMarks } from "./shorthandTags";

const SCAN_OPEN_POINT = 0xe000;
const SCAN_CLOSE_POINT = 0xe001;
const SPAN_CLOSE_POINT = 0xe002;
const TAG_POINT = 0xe004;
const SPAN_KIND_BASE = 0xe010;
const LENGTH_DIGIT_BASE = 0xe020;
const LENGTH_DIGITS = 32;
const TAG_BYTE_BASE = 0xe100;
const TAG_BYTES = 256;

export const SCAN_OPEN = String.fromCharCode(SCAN_OPEN_POINT);
export const SCAN_CLOSE = String.fromCharCode(SCAN_CLOSE_POINT);
export const SPAN_CLOSE = String.fromCharCode(SPAN_CLOSE_POINT);
export const TAG = String.fromCharCode(TAG_POINT);

const SPAN_MARK_CHARACTERS = ["`"];

const range = (from: number, count: number) =>
  `${String.fromCharCode(from)}-${String.fromCharCode(from + count - 1)}`;
const STYLE_CODE_CLASS = `[${range(SCAN_OPEN_POINT, 5)}${range(SPAN_KIND_BASE, SPAN_MARK_CHARACTERS.length)}${range(LENGTH_DIGIT_BASE, LENGTH_DIGITS)}${range(TAG_BYTE_BASE, TAG_BYTES)}]`;
const STYLE_CODE = new RegExp(STYLE_CODE_CLASS);
const STYLE_CODES = new RegExp(STYLE_CODE_CLASS, "g");
const TAG_CODE = new RegExp(`${TAG}[${range(TAG_BYTE_BASE, TAG_BYTES)}]*`, "g");

export function tagCode(content: string): string {
  let code = TAG;
  for (const byte of new TextEncoder().encode(content)) {
    code += String.fromCharCode(TAG_BYTE_BASE + byte);
  }
  return code;
}

const tagByte = (character: string | undefined): number => {
  const point = character?.charCodeAt(0) ?? -1;
  return point >= TAG_BYTE_BASE && point < TAG_BYTE_BASE + TAG_BYTES
    ? point - TAG_BYTE_BASE
    : -1;
};

export function readTagCode(
  characters: ArrayLike<string>,
  index: number,
): { content: string; next: number } | undefined {
  if (characters[index] !== TAG) return undefined;
  const bytes: number[] = [];
  let next = index + 1;
  for (let byte = tagByte(characters[next]); byte >= 0; byte = tagByte(characters[next])) {
    bytes.push(byte);
    next++;
  }
  return { content: new TextDecoder().decode(Uint8Array.from(bytes)), next };
}

export function isTagCodeCharacter(character: string): boolean {
  return character === TAG || tagByte(character) >= 0;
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
  return text.length > 0 && [...text].every((c) => c === SCAN_OPEN || c === SCAN_CLOSE);
}

type WrittenToken =
  | { kind: "text"; text: string }
  | { kind: "tag"; content: string }
  | { kind: "raw"; mark: string }
  | { kind: "rawClose" }
  | { kind: "value"; brace: string };

interface OpenEntry {
  name: string;
  marks: string;
  raw?: boolean;
  at?: number;
  content?: string;
}

const WORD_CHARACTER = /[0-9\p{L}]/u;

const tagName = (content: string) => /^[^\s=]*/.exec(content)![0].toLowerCase();

const readEntry = (entry: string): OpenEntry => {
  if (!entry.startsWith(TAG)) return { name: "", marks: entry, raw: true };
  const end = entry.indexOf(TAG, 1);
  return { name: entry.slice(1, end), marks: entry.slice(end + 1) };
};

const writeEntry = (entry: OpenEntry) => (entry.raw ? entry.marks : `${TAG}${entry.name}${TAG}${entry.marks}`);

function writtenTokens(text: string, longest: number): WrittenToken[] {
  const tokens: WrittenToken[] = [];
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    const tag = readTagCode(text, i);
    if (tag) {
      tokens.push({ kind: "tag", content: tag.content });
      i = tag.next;
      continue;
    }
    const opened = readSpanOpen(text, i, longest);
    if (opened) {
      tokens.push({ kind: "raw", mark: opened.mark });
      i = opened.next;
      continue;
    }
    if (c === SPAN_CLOSE) {
      tokens.push({ kind: "rawClose" });
    } else if (c === SCAN_OPEN || c === SCAN_CLOSE) {
      tokens.push({ kind: "value", brace: c === SCAN_OPEN ? "{" : "}" });
    } else if (!isStyleCode(c)) {
      tokens.push({ kind: "text", text: c });
    }
    i++;
  }
  return tokens;
}

const PAIRED_MARK = null;

function shorthandMarks(tokens: WrittenToken[], open: OpenEntry[]): (string | undefined)[] {
  const marks: (string | undefined)[] = [];
  const stack: { name: string; mark: string | undefined }[] = open
    .filter((entry) => !entry.raw)
    .map((entry) => ({ name: entry.name, mark: entry.marks[0] }));
  tokens.forEach((token, at) => {
    if (token.kind !== "tag") return;
    if (!token.content.startsWith("/")) {
      const mark = tagMarks(token.content)?.marks[0];
      stack.push({ name: tagName(token.content), mark });
      marks[at] = mark;
      return;
    }
    const name = tagName(token.content.slice(1));
    const index = stack.findLastIndex((entry) => entry.name === name);
    if (index >= 0) marks[at] = stack.splice(index, 1)[0]!.mark;
  });
  return marks;
}

function textBeside(
  tokens: WrittenToken[],
  marks: (string | undefined)[],
  from: number,
  step: 1 | -1,
  pair?: number,
): string | null | undefined {
  const at = from + step;
  if (at === pair) return PAIRED_MARK;
  if (at < 0 || at >= tokens.length) return undefined;
  const token = tokens[at]!;
  if (token.kind === "text") return token.text;
  if (token.kind === "value") return token.brace;
  if (token.kind === "tag") return marks[at] ?? (step > 0 ? "<" : ">");
  return "`";
}

function readsBackAsSpan(
  tokens: WrittenToken[],
  marks: (string | undefined)[],
  open: number,
  close: number | undefined,
  spanMarks: string,
  textGoesOn: boolean,
): boolean {
  const mark = spanMarks[0]!;
  const outside = (character: string | null | undefined) =>
    !character || !(WORD_CHARACTER.test(character) || character === mark);
  const inside = (character: string | null | undefined) =>
    character === undefined ? textGoesOn : character !== PAIRED_MARK && !/\s/.test(character) && character !== mark;
  const first = textBeside(tokens, marks, open, 1, close);
  const after = close === undefined ? undefined : textBeside(tokens, marks, close, 1);
  return (
    outside(textBeside(tokens, marks, open, -1)) &&
    inside(first) &&
    !(mark === "-" && first === ">") &&
    !(mark === "/" && first === "*") &&
    !closesEarly(tokens, marks, open, close ?? tokens.length, spanMarks) &&
    (close === undefined ||
      (inside(textBeside(tokens, marks, close, -1, open)) && outside(after) && !(mark === "-" && after === ">")))
  );
}

function closesEarly(
  tokens: WrittenToken[],
  marks: (string | undefined)[],
  open: number,
  close: number,
  spanMarks: string,
): boolean {
  const mark = spanMarks[0]!;
  const isMark = (at: number) => {
    const token = tokens[at];
    return token?.kind === "text" && token.text === mark;
  };
  let valueDepth = 0;
  let rawDepth = 0;
  for (let at = open + 1; at < close; at++) {
    const token = tokens[at]!;
    if (token.kind === "value") valueDepth = Math.max(0, valueDepth + (token.brace === "{" ? 1 : -1));
    if (token.kind === "raw") rawDepth += 1;
    if (token.kind === "rawClose") rawDepth = Math.max(0, rawDepth - 1);
    if (valueDepth > 0 || rawDepth > 0 || !isMark(at) || isMark(at - 1)) continue;
    let end = at;
    while (end < close && isMark(end)) end++;
    const previous = tokens[at - 1];
    const escaped = previous?.kind === "text" && previous.text === "\\";
    const before = textBeside(tokens, marks, at, -1, open);
    const following = end < close ? textBeside(tokens, marks, end - 1, 1) : undefined;
    const closes =
      !escaped &&
      end - at === spanMarks.length &&
      typeof before === "string" &&
      !/\s/.test(before) &&
      !(following && (WORD_CHARACTER.test(following) || following === mark || (mark === "-" && following === ">")));
    if (closes) return true;
    at = end - 1;
  }
  return false;
}

export function writtenText(
  text: string,
  carried?: string[],
  longest = Infinity,
): string {
  if (!STYLE_CODE.test(text)) return text;
  const open = carried ?? [];
  const tokens = writtenTokens(text, longest);
  const written = new Map<number, string>();
  const entries = open.map(readEntry);
  const marks = shorthandMarks(tokens, entries);
  const settle = (entry: OpenEntry, close: number | undefined, overlaps = false) => {
    if (entry.at === undefined || !entry.marks) return;
    const nested = entries.some((other) => other !== entry && !other.raw && other.marks[0] === entry.marks[0]);
    if (overlaps || nested || !readsBackAsSpan(tokens, marks, entry.at, close, entry.marks, carried !== undefined)) {
      entry.marks = "";
      marks[entry.at] = undefined;
      if (close !== undefined) marks[close] = undefined;
    }
    written.set(entry.at, entry.marks || `<${entry.content}>`);
  };
  tokens.forEach((token, at) => {
    if (token.kind === "raw") {
      entries.push({ name: "", marks: token.mark, raw: true });
      written.set(at, token.mark);
    } else if (token.kind === "rawClose") {
      const span = entries.findLastIndex((entry) => entry.raw);
      written.set(at, span >= 0 ? entries.splice(span, 1)[0]!.marks : "");
    } else if (token.kind === "tag" && token.content.startsWith("/")) {
      const name = tagName(token.content.slice(1));
      const index = entries.findLastIndex((entry) => !entry.raw && entry.name === name);
      const entry = index >= 0 ? entries[index] : undefined;
      if (entry) settle(entry, at, entries.slice(index + 1).some((other) => other.marks));
      if (index >= 0) entries.splice(index, 1);
      written.set(at, entry?.marks || `<${token.content}>`);
    } else if (token.kind === "tag") {
      const marks = tagMarks(token.content)?.marks ?? "";
      entries.push({ name: tagName(token.content), marks, at, content: token.content });
      if (!marks) written.set(at, `<${token.content}>`);
    }
  });
  for (const entry of entries) settle(entry, undefined);
  open.length = 0;
  for (const entry of entries) open.push(writeEntry({ name: entry.name, marks: entry.marks, raw: entry.raw }));
  return tokens.map((token, at) => (token.kind === "text" ? token.text : token.kind === "value" ? "" : (written.get(at) ?? ""))).join("");
}

export function trimStyledBounds(
  text: string,
  { start = true, end = true }: { start?: boolean; end?: boolean } = {},
): { from: number; to: number } {
  const visible = (c: string) =>
    c !== SCAN_OPEN && c !== SCAN_CLOSE && !/\s/.test(c);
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
