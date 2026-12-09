import {
  type LuauBytes,
  LuauByteWriter,
  luauStringText,
  textBytes,
} from "../../program/luauBytes";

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

export function luauEscapedBytes(s: string): LuauBytes {
  const out = new LuauByteWriter();
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c !== "\\") {
      const point = s.codePointAt(i)!;
      out.codePoint(point);
      i += point > 0xffff ? 2 : 1;
      continue;
    }
    if (i + 1 >= s.length) {
      out.text("\\");
      break;
    }
    const next = s[i + 1]!;
    switch (next) {
      case "a":
        out.escape(0x07);
        i += 2;
        break;
      case "b":
        out.escape(0x08);
        i += 2;
        break;
      case "f":
        out.escape(0x0c);
        i += 2;
        break;
      case "n":
        out.escape(0x0a);
        i += 2;
        break;
      case "r":
        out.escape(0x0d);
        i += 2;
        break;
      case "t":
        out.escape(0x09);
        i += 2;
        break;
      case "v":
        out.escape(0x0b);
        i += 2;
        break;
      case "'":
      case '"':
      case "\\":
      case "{":
        out.text(next);
        i += 2;
        break;
      case "z": {
        i += 2;
        while (i < s.length && /[ \t-\r]/.test(s[i]!)) i++;
        break;
      }
      case "x": {
        const hex = s.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out.escape(parseInt(hex, 16));
          i += 4;
        } else {
          out.text(next);
          i += 2;
        }
        break;
      }
      case "u": {
        const m = s.slice(i + 2).match(/^\{([0-9a-fA-F]+)\}/);
        if (m) {
          const code = parseInt(m[1]!, 16);
          out.codePoint(code > 0x10ffff ? 0xfffd : code);
          i += 2 + m[0]!.length;
        } else {
          out.text(next);
          i += 2;
        }
        break;
      }
      case "\n":
        out.escape(0x0a);
        i += 2;
        break;
      default: {
        if (/\d/.test(next)) {
          const m = s.slice(i + 1).match(/^\d{1,3}/);
          if (m) {
            const code = parseInt(m[0]!, 10);
            if (code <= 255) {
              out.escape(code);
              i += 1 + m[0]!.length;
              break;
            }
          }
        }
        const point = s.codePointAt(i + 1)!;
        out.codePoint(point);
        i += point > 0xffff ? 3 : 2;
      }
    }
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
