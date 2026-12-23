export interface LuauToken {
  from: number;
  to: number;
  kind: "name" | "keyword" | "number" | "string" | "comment" | "operator";
  text: string;
}

export const RESERVED_WORDS = [
  "and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in",
  "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while",
];
const RESERVED = new Set(RESERVED_WORDS);
const OPERATORS = ["...", "..=", "//=", "..", "==", "~=", "<=", ">=", "//", "::", "->", "+=", "-=", "*=", "/=", "%=", "^="];
const LONGEST_WORD = 256;

function longBracketEnd(text: string, at: number, to: number): number | undefined {
  const open = /^\[(=*)\[/.exec(text.slice(at, at + LONGEST_WORD));
  if (!open) return undefined;
  const close = text.indexOf(`]${open[1]}]`, at + open[0].length);
  return close < 0 || close >= to ? to : close + open[1]!.length + 2;
}

function backtickEnd(text: string, at: number, to: number): number {
  let i = at + 1;
  while (i < to) {
    if (text[i] === "\\") i += 2;
    else if (text[i] === "`") return i + 1;
    else if (text[i] === "\n") return i;
    else if (text[i] === "{") i = interpolationEnd(text, i, to);
    else i += 1;
  }
  return to;
}

function interpolationEnd(text: string, at: number, to: number): number {
  let depth = 0;
  for (let i = at; i < to; ) {
    const token = tokenAt(text, i, to);
    if (token?.text === "{") depth += 1;
    if (token?.text === "}") depth -= 1;
    i = token ? token.to : i + 1;
    if (depth === 0) return i;
  }
  return to;
}

function quotedEnd(text: string, at: number, to: number): number {
  let i = at + 1;
  while (i < to) {
    if (text.startsWith("\\z", i)) {
      i += 2;
      while (i < to && /\s/.test(text[i]!)) i += 1;
    } else if (text[i] === "\\") i += 2;
    else if (text[i] === text[at]) return i + 1;
    else if (text[i] === "\n") return i;
    else i += 1;
  }
  return to;
}

function tokenAt(text: string, at: number, to: number): LuauToken | undefined {
  const token = (kind: LuauToken["kind"], end: number): LuauToken => {
    const last = Math.min(end, to);
    return { kind, from: at, to: last, text: text.slice(at, last) };
  };
  const char = text[at]!;
  if (/\s/.test(char)) return undefined;
  if (text.startsWith("--", at)) {
    const lineBreak = text.indexOf("\n", at);
    return token("comment", longBracketEnd(text, at + 2, to) ?? (lineBreak < 0 ? to : lineBreak));
  }
  const long = char === "[" ? longBracketEnd(text, at, to) : undefined;
  if (long !== undefined) return token("string", long);
  if (char === '"' || char === "'") return token("string", quotedEnd(text, at, to));
  if (char === "`") return token("string", backtickEnd(text, at, to));
  const rest = text.slice(at, at + LONGEST_WORD);
  const word = /^[A-Za-z_]\w*/.exec(rest);
  if (word) return token(RESERVED.has(word[0]) ? "keyword" : "name", at + word[0].length);
  const number = /^(?:0[xX][\da-fA-F_]*|0[bB][01_]*|(?:\d[\d_]*(?:\.(?!\.)[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?)\w*/.exec(rest);
  if (number) return token("number", at + number[0].length);
  return token("operator", at + (OPERATORS.find((operator) => text.startsWith(operator, at))?.length ?? 1));
}

export function luauTokens(text: string, from = 0, to = text.length): LuauToken[] {
  const tokens: LuauToken[] = [];
  for (let at = from; at < to; ) {
    const token = tokenAt(text, at, to);
    if (token) tokens.push(token);
    at = token ? token.to : at + 1;
  }
  return tokens;
}

export const luauCode = (text: string, from = 0, to = text.length) => luauTokens(text, from, to).filter((token) => token.kind !== "comment");

export function lineOf(text: string, offset: number): { start: number; end: number; line: number } {
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  const end = text.indexOf("\n", offset);
  return { start, end: end < 0 ? text.length : end, line: text.slice(0, start).split("\n").length - 1 };
}

export class TextLines {
  private readonly starts = [0];

  constructor(readonly text: string) {
    for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) this.starts.push(i + 1);
  }

  offset({ line, character }: { line: number; character: number }): number {
    return (this.starts[line] ?? this.text.length) + character;
  }

  offsetOfBytes(line: number, column: number): number {
    let at = this.starts[line] ?? this.text.length;
    const end = this.starts[line + 1] ?? this.text.length;
    for (let bytes = 0; at < end && bytes < column; ) {
      const code = this.text.codePointAt(at)!;
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      at += code > 0xffff ? 2 : 1;
    }
    return at;
  }

  position(offset: number): { line: number; character: number } {
    const { start, line } = lineOf(this.text, offset);
    return { line, character: offset - start };
  }

  describe(offset: number): string {
    const { line, character } = this.position(offset);
    return `${line + 1}:${character + 1}`;
  }
}
