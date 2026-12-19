import { type LuauBytes, LuauByteWriter, luauStringText, textBytes } from "../../program/luauBytes";

export function stringLiteralValue(text: string, raw: boolean): string {
  return luauStringText(stringLiteralBytes(text, raw));
}

export function stringLiteralBytes(text: string, raw: boolean): LuauBytes {
  const body = stripQuotes(text.trim());
  if (!raw) return luauEscapedBytes(body);
  const value = body.replace(/\r\n|\r/g, "\n");
  return { bytes: textBytes(value.startsWith("\n") ? value.slice(1) : value), raw: false };
}

export function processLuauEscapes(s: string): string {
  return luauStringText(luauEscapedBytes(s));
}

const SIMPLE_BYTE_ESCAPES: Readonly<Record<string, number>> = {
  a: 0x07,
  b: 0x08,
  f: 0x0c,
  n: 0x0a,
  r: 0x0d,
  t: 0x09,
  v: 0x0b,
  "\n": 0x0a,
};

const LITERAL_ESCAPES = new Set(["'", '"', "\\", "{"]);

function consumeLuauEscape(s: string, i: number, out: LuauByteWriter): number {
  const next = s[i + 1]!;
  const byte = SIMPLE_BYTE_ESCAPES[next];
  if (byte !== undefined) {
    out.escape(byte);
    return i + 2;
  }
  if (LITERAL_ESCAPES.has(next)) {
    out.text(next);
    return i + 2;
  }
  if (next === "z") {
    let at = i + 2;
    while (at < s.length && /[ \t-\r]/.test(s[at]!)) at++;
    return at;
  }
  if (next === "x") {
    const hex = s.slice(i + 2, i + 4);
    if (/^[0-9a-fA-F]{2}$/.test(hex)) {
      out.escape(parseInt(hex, 16));
      return i + 4;
    }
    out.text(next);
    return i + 2;
  }
  if (next === "u") {
    const m = s.slice(i + 2).match(/^\{([0-9a-fA-F]+)\}/);
    if (m) {
      const code = parseInt(m[1]!, 16);
      out.codePoint(code > 0x10ffff ? 0xfffd : code);
      return i + 2 + m[0]!.length;
    }
    out.text(next);
    return i + 2;
  }
  if (/\d/.test(next)) {
    const m = s.slice(i + 1).match(/^\d{1,3}/);
    const code = m ? parseInt(m[0]!, 10) : 256;
    if (m && code <= 255) {
      out.escape(code);
      return i + 1 + m[0]!.length;
    }
  }
  const point = s.codePointAt(i + 1)!;
  out.codePoint(point);
  return i + (point > 0xffff ? 3 : 2);
}

export function luauEscapedBytes(s: string): LuauBytes {
  const out = new LuauByteWriter();
  let i = 0;
  while (i < s.length) {
    if (s[i] !== "\\") {
      const point = s.codePointAt(i)!;
      out.codePoint(point);
      i += point > 0xffff ? 2 : 1;
      continue;
    }
    if (i + 1 >= s.length) {
      out.text("\\");
      break;
    }
    i = consumeLuauEscape(s, i, out);
  }
  return out.finish();
}

export function stripQuotes(text: string): string {
  if (text.length < 2) return text;
  const first = text[0];
  const last = text[text.length - 1];
  if (
    (first === '"' && last === '"') ||
    (first === "'" && last === "'") ||
    (first === "`" && last === "`")
  ) {
    return text.slice(1, -1);
  }
  if (first === "[") {
    const m = text.match(/^\[(=*)\[([\s\S]*?)\]\1\]$/);
    if (m) return m[2]!;
  }
  return text;
}

const ULLONG_MAX = (1n << 64n) - 1n;

export function integerLiteralOverflows(text: string): boolean {
  const prefix = text.slice(0, 2).toLowerCase();
  if (prefix !== "0b" && prefix !== "0x") return false;
  const digits = text.slice(2);
  const valid = prefix === "0b" ? /^[01]+$/ : /^[0-9a-fA-F]+$/;
  return valid.test(digits) && BigInt(`${prefix}${digits}`) > ULLONG_MAX;
}

export function numberLiteralValue(text: string): number {
  const prefix = text.slice(0, 2).toLowerCase();
  if (integerLiteralOverflows(text)) return Number(ULLONG_MAX);
  if (prefix === "0b") {
    const digits = text.slice(2);
    const binary =
      digits.length > 0 && [...digits].every((d) => d === "0" || d === "1");
    if (binary) return parseInt(digits, 2);
  }
  return Number(text);
}

export const MALFORMED_NUMBER = "Malformed number";

export const UNSUPPORTED_INTEGER = "Luau 64-bit integer literals are not supported in Sparkdown";
