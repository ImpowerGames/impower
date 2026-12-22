import { LuaPatternError, luaPatternToJs } from "../../program/stdlib/LuaPatterns";
import { AstExpr, AstExprCall, AstExprConstantBool, AstExprConstantString, AstExprGlobal, AstExprGroup, AstExprIndexName } from "../typecheck/luau/Ast";

const NUL = String.fromCharCode(0);
const PACK_SIZE_READ_LIMIT = Math.floor((2147483647 - 9) / 10);
const PACK_OPTIONS = "<>=!bBhHlLjJTiIfdnczsxX ";
const PACK_UNSIZED = "<>=!zX ";
const PACK_SIZED_PREFIXES = "!iIcs";
const PATTERN_MAGIC = "^$()%.[]*+-?)";
const PATTERN_CLASSES = "acdglpsuwxz";

function strchr(set: string, ch: string | undefined): boolean {
  return ch !== undefined && (ch === NUL || set.includes(ch));
}

function isAlpha(ch: string | undefined): boolean {
  return ch !== undefined && ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z"));
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

function checkStringFormat(data: string): string | undefined {
  const flags = "-+ #0";
  const options = "cdiouxXeEfgGqs*";
  for (let i = 0; i < data.length; ++i) {
    if (data[i] !== "%") continue;
    i++;
    if (i < data.length && data[i] === "%") continue;
    while (i < data.length && strchr(flags, data[i])) i++;
    if (i < data.length && isDigit(data[i])) i++;
    if (i < data.length && isDigit(data[i])) i++;
    if (i < data.length && data[i] === ".") {
      i++;
      if (i < data.length && isDigit(data[i])) i++;
      if (i < data.length && isDigit(data[i])) i++;
    }
    if (i === data.length) return "unfinished format specifier";
    if (!strchr(options, data[i])) return "invalid format specifier: must be a string format specifier or %";
  }
  return undefined;
}

function readPackSize(data: string, start: number, isStringSize: boolean): { next: number; error?: string } {
  let i = start;
  let v = 0;
  while (i + 1 < data.length && isDigit(data[i + 1]) && v <= PACK_SIZE_READ_LIMIT) {
    v = v * 10 + (data.charCodeAt(i + 1) - 48);
    i++;
  }
  if (i + 1 < data.length && isDigit(data[i + 1])) return { next: i, error: "size specifier is too large" };
  if (!isStringSize && (v === 0 || v > 16)) return { next: i, error: "integer size must be in range [1,16]" };
  return { next: i };
}

function checkStringPack(data: string, fixed: boolean): string | undefined {
  for (let i = 0; i < data.length; ++i) {
    const ch = data[i]!;
    if (!strchr(PACK_OPTIONS, ch)) return "unexpected character; must be a pack specifier or space";
    if (ch === "c" && (i + 1 === data.length || !isDigit(data[i + 1]))) return "fixed-sized string format must specify the size";
    if (ch === "X" && (i + 1 === data.length || strchr(PACK_UNSIZED, data[i + 1]))) return "X must be followed by a size specifier";
    if (fixed && (ch === "z" || ch === "s") && data[i - 1] !== "X") return "pack specifier must be fixed-size";
    if (PACK_SIZED_PREFIXES.includes(ch) && i + 1 < data.length && isDigit(data[i + 1])) {
      const sized = readPackSize(data, i, ch === "c");
      if (sized.error) return sized.error;
      i = sized.next;
    }
  }
  return undefined;
}

function checkStringMatchSet(data: string): string | undefined {
  for (let i = 0; i < data.length; ++i) {
    if (data[i] === "%") {
      i++;
      if (i === data.length) return "unfinished character class";
      if (isDigit(data[i])) {
        return "sets can not contain capture references";
      } else if (isAlpha(data[i])) {
        if (!PATTERN_CLASSES.includes(data[i]!.toLowerCase())) return "invalid character class, must refer to a defined class or its inverse";
      } else if (!strchr(PATTERN_MAGIC, data[i])) {
        return "expected a magic character after %";
      }
      if (i + 1 < data.length && data[i + 1] === "-") return "character range can't include character sets";
    } else if (data[i] === "-") {
      if (i + 1 < data.length && data[i + 1] === "%") return "character range can't include character sets";
    }
  }
  return undefined;
}

function checkMatchEscape(
  data: string,
  index: number,
  totalCaptures: number,
  openCaptures: readonly number[],
): { next: number; error?: string } {
  const i = index + 1;
  if (i === data.length) return { next: i, error: "unfinished character class" };
  const ch = data[i]!;
  if (isDigit(ch)) {
    if (ch === "0") return { next: i, error: "invalid capture reference, must be 1-9" };
    const captureIndex = data.charCodeAt(i) - 48;
    if (captureIndex > totalCaptures) return { next: i, error: "invalid capture reference, must refer to a valid capture" };
    if (openCaptures.includes(captureIndex)) return { next: i, error: "invalid capture reference, must refer to a closed capture" };
    return { next: i };
  }
  if (isAlpha(ch)) {
    if (ch === "b") {
      if (i + 2 >= data.length) return { next: i, error: "missing brace characters for balanced match" };
      return { next: i + 2 };
    }
    if (ch === "f") {
      if (i + 1 >= data.length || data[i + 1] !== "[") return { next: i, error: "missing set after a frontier pattern" };
      return { next: i };
    }
    if (!PATTERN_CLASSES.includes(ch.toLowerCase())) return { next: i, error: "invalid character class, must refer to a defined class or its inverse" };
    return { next: i };
  }
  if (!strchr(PATTERN_MAGIC, ch)) return { next: i, error: "expected a magic character after %" };
  return { next: i };
}

function scanMatchSet(data: string, start: number): { next: number; error?: string } {
  let j = start + 1;
  if (j < data.length && data[j] === "^") j++;
  if (j < data.length && data[j] === "]") j++;
  while (j < data.length && data[j] !== "]") {
    if (j + 1 < data.length && data[j] === "%") j++;
    j++;
  }
  if (j === data.length) return { next: j, error: "expected ] at the end of the string to close a set" };
  const error = checkStringMatchSet(data.slice(start + 1, j));
  return error ? { next: j, error } : { next: j };
}

function checkStringMatch(data: string): { error: string } | { captures: number } {
  const openCaptures: number[] = [];
  let totalCaptures = 0;
  for (let i = 0; i < data.length; ++i) {
    if (data[i] === "%") {
      const escaped = checkMatchEscape(data, i, totalCaptures, openCaptures);
      if (escaped.error) return { error: escaped.error };
      i = escaped.next;
    } else if (data[i] === "[") {
      const set = scanMatchSet(data, i);
      if (set.error) return { error: set.error };
      i = set.next;
    } else if (data[i] === "(") {
      totalCaptures++;
      openCaptures.push(totalCaptures);
    } else if (data[i] === ")") {
      if (openCaptures.length === 0) return { error: "unexpected ) without a matching (" };
      openCaptures.pop();
    }
  }
  if (openCaptures.length > 0) return { error: "expected ) at the end of the string to close a capture" };
  return { captures: totalCaptures };
}

function checkStringReplace(data: string, captures: number): string | undefined {
  for (let i = 0; i < data.length; ++i) {
    if (data[i] !== "%") continue;
    i++;
    if (i === data.length) return "unfinished replacement";
    if (data[i] !== "%" && !isDigit(data[i])) return "unexpected replacement character; must be a digit or %";
    if (isDigit(data[i]) && captures >= 0 && data.charCodeAt(i) - 48 > captures && !(captures === 0 && data[i] === "1")) return "invalid capture index, must refer to pattern capture";
  }
  return undefined;
}

function checkDateFormat(data: string): string | undefined {
  const options = "aAbBcdhHIjmMpSUwWxXyYzZ";
  for (let i = 0; i < data.length; ++i) {
    if (data[i] !== "%") continue;
    i++;
    if (i === data.length) return "unfinished replacement";
    if (data[i] !== "%" && !strchr(options, data[i])) return "unexpected replacement character; must be a date format specifier or %";
    if (data[i] === NUL) return "date format can not contain null characters";
  }
  return undefined;
}

function runtimeRunsPattern(pattern: string): boolean {
  try {
    luaPatternToJs(pattern);
    return true;
  } catch (e) {
    if (e instanceof LuaPatternError) return false;
    throw e;
  }
}

function capturesOf(pattern: string): number {
  const result = checkStringMatch(pattern);
  return "error" in result ? -1 : result.captures;
}

export function lintFormatStringCall(
  node: AstExprCall,
  runtimeValue: (literal: AstExprConstantString) => string,
  report: (literal: AstExprConstantString, message: string) => void,
): void {
  const func = node.func;
  if (!(func instanceof AstExprIndexName)) return;
  const check = (kind: string, literal: AstExpr | undefined, validate: (data: string) => string | undefined) => {
    if (!(literal instanceof AstExprConstantString)) return;
    const error = validate(literal.value);
    if (error && validate(runtimeValue(literal))) report(literal, `Invalid ${kind}: ${error}`);
  };
  if (node.self) {
    const self = func.expr instanceof AstExprGroup ? func.expr.expr : func.expr;
    if (self instanceof AstExprConstantString) matchStringCall(func.index, self, node.args, runtimeValue, report, check);
    return;
  }
  if (!(func.expr instanceof AstExprGlobal)) return;
  if (func.expr.name === "string") {
    if (node.args.length > 0) matchStringCall(func.index, node.args[0]!, node.args.slice(1), runtimeValue, report, check);
  } else if (func.expr.name === "os" && func.index === "date" && node.args.length > 0) {
    check("date format", node.args[0], checkDateFormat);
  }
}

function matchStringCall(
  name: string,
  self: AstExpr,
  args: AstExpr[],
  runtimeValue: (literal: AstExprConstantString) => string,
  report: (literal: AstExprConstantString, message: string) => void,
  check: (kind: string, literal: AstExpr | undefined, validate: (data: string) => string | undefined) => void,
): void {
  const matchPattern = (pat: AstExpr | undefined) => {
    if (!(pat instanceof AstExprConstantString)) return -1;
    const result = checkStringMatch(pat.value);
    if (!("error" in result)) return result.captures;
    if (!runtimeRunsPattern(runtimeValue(pat))) report(pat, `Invalid match pattern: ${result.error}`);
    return -1;
  };
  if (name === "format") {
    check("format string", self, checkStringFormat);
  } else if (name === "pack" || name === "packsize" || name === "unpack") {
    check("pack format", self, (data) => checkStringPack(data, name === "packsize"));
  } else if ((name === "match" || name === "gmatch") && args.length > 0) {
    matchPattern(args[0]);
  } else if (name === "find" && args.length > 0 && args.length <= 2) {
    matchPattern(args[0]);
  } else if (name === "find" && args.length >= 3) {
    const mode = args[2];
    if (mode instanceof AstExprConstantBool && !mode.value) matchPattern(args[0]);
  } else if (name === "gsub" && args.length > 1) {
    const pat = args[0];
    const captures = matchPattern(pat);
    const rep = args[1];
    if (!(rep instanceof AstExprConstantString)) return;
    const error = checkStringReplace(rep.value, captures);
    if (!error) return;
    const runtimeCaptures = captures >= 0 && pat instanceof AstExprConstantString ? capturesOf(runtimeValue(pat)) : -1;
    if (checkStringReplace(runtimeValue(rep), runtimeCaptures)) report(rep, `Invalid match replacement: ${error}`);
  }
}
