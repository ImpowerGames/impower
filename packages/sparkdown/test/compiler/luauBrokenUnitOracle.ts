import { readFileSync } from "node:fs";
import { lineOf, luauCode, luauTokens, TextLines, type LuauToken } from "./luauBrokenUnitTokens";
import { officialSyntaxErrors } from "./officialSyntax";

export type UnitKind = "function" | "statement" | "method" | "block";

export interface LuauError {
  offset: number;
  message: string;
}

const BEFORE_OPERAND = new Set([
  "=", "(", ",", "{", "[", "+", "-", "*", "/", "//", "%", "^", "..", "==", "~=", "<", ">", "<=", ">=", "#",
  "+=", "-=", "*=", "/=", "//=", "%=", "^=", "..=", "return", "and", "or", "not", "if", "elseif", "while", "until", "in",
]);

export const beforeOperand = (token: LuauToken | undefined) => token !== undefined && BEFORE_OPERAND.has(token.text);

function withParameterLists(luau: string): string {
  const tokens = luauCode(luau);
  let out = "";
  let at = 0;
  tokens.forEach((token, i) => {
    if (token.text !== "function") return;
    let last = i + 1;
    if (tokens[last]?.kind !== "name") return;
    while (/^[.:]$/.test(tokens[last + 1]?.text ?? "") && tokens[last + 2]?.kind === "name") last += 2;
    const end = tokens[last]!.to;
    const next = tokens[last + 1];
    if (next && !luau.slice(end, next.from).includes("\n")) return;
    if (next && /^[(<]$/.test(next.text)) return;
    out += `${luau.slice(at, end)}()`;
    at = end;
  });
  return out + luau.slice(at);
}

const readLuau = (luau: string) => officialSyntaxErrors(withParameterLists(luau));

const METHOD_KEYWORD = "function";
const blank = (text: string) => text.replace(/[^\n]/g, " ");

export function luauText(text: string, from: number, to: number, kind: UnitKind): string {
  let before = blank(text.slice(0, from));
  if (kind === "method") {
    const at = before.lastIndexOf(" ".repeat(METHOD_KEYWORD.length));
    if (at < 0) throw new Error("no room for the method's `function` before it");
    before = before.slice(0, at) + METHOD_KEYWORD + before.slice(at + METHOD_KEYWORD.length);
  }
  return before + asLuau(text.slice(from, to));
}

export const asLuau = (statement: string) => statement.replace(/^(\s*)&/, "$1 ").replace(/^(\s*)store\b/, "$1local");

export function luauErrors(luau: string, from: number, kind: UnitKind): LuauError[] {
  const lines = new TextLines(luau);
  const lineAt = (offset: number) => lineOf(luau, offset).line + 1;
  const [header, keyword] = kind === "method" ? [lineAt(from), lineAt(luau.lastIndexOf(METHOD_KEYWORD, from - 1))] : [0, 0];
  const errors = readLuau(luau).map(({ message, location }) => ({
    offset: lines.offsetOfBytes(location.begin.line, location.begin.column),
    message: kind === "method" ? message.replace(new RegExp(`'function' at line ${keyword}\\b`), `'function' at line ${header}`) : message,
  }));
  return endingAtTokens(luau, from, errors);
}

export function endingAtTokens(text: string, from: number, errors: readonly LuauError[]): LuauError[] {
  if (!errors.some((error) => error.message.includes("got <eof>"))) return [...errors];
  const code = luauCode(text, from);
  return errors.map((error) => {
    if (!error.message.includes("got <eof>")) return error;
    const isInside = code.some((token) => token.from < error.offset && error.offset < token.to);
    return isInside ? error : { ...error, offset: code.findLast((token) => token.to <= error.offset)?.to ?? error.offset };
  });
}

const OPENERS = new Set(["function", "then", "do", "else", "elseif", "repeat"]);
const STRAY_WORD = /^Expected .*, got '(else|elseif|until)'/;
const PARSE_STOPS = /^Reached error limit|^Exceeded allowed recursion depth/;
const SURPLUS_END = "Expected <eof>, got 'end'";
const ENDS_ITS_BLOCK = new Set(["return", "break", "continue"]);
const CONTINUES_NAME = /^(?:[.:,=([{"'`]|::|[-+*/%^.]=|\/\/=|\.\.=)/;

function withoutBlockEnders(luau: string): string {
  const tokens = luauCode(luau);
  let out = "";
  let at = 0;
  tokens.forEach((token, i) => {
    if (!ENDS_ITS_BLOCK.has(token.text) || /^[.:]$/.test(tokens[i - 1]?.text ?? "")) return;
    if (token.text === "continue" && CONTINUES_NAME.test(tokens[i + 1]?.text ?? "")) return;
    out += luau.slice(at, token.from) + (token.text === "return" ? "_=" : "_=1;");
    at = token.to;
  });
  return out + luau.slice(at);
}

export function openBlocks(luau: string): number | undefined {
  let source = withoutBlockEnders(withParameterLists(luau));
  const most = luauTokens(source).filter((token) => OPENERS.has(token.text)).length + 2;
  const first = source.split("\n").length + 1;
  for (;;) {
    const errors = officialSyntaxErrors(`${source}\n;\n${"end\n".repeat(most)}`);
    if (errors.some((error) => PARSE_STOPS.test(error.message))) return undefined;
    const surplus = errors.find((error) => error.message.startsWith(SURPLUS_END));
    if (surplus) return Math.max(0, surplus.location.begin.line - first);
    const pending = errors.findLast((error) => error.location.begin.line >= first && error.message.includes(", got 'end'"));
    if (pending) return pending.location.begin.line - first;
    const stray = errors.findLast((error) => STRAY_WORD.test(error.message) && error.location.begin.line < first - 1);
    if (!stray) return Infinity;
    const from = new TextLines(source).offsetOfBytes(stray.location.begin.line, stray.location.begin.column);
    const word = STRAY_WORD.exec(stray.message)![1]!;
    source = source.slice(0, from) + blank(word) + source.slice(from + word.length);
  }
}

const BEFORE_STATEMENT = new Set(["then", "do", "else", "repeat", ";"]);

export function writtenBlocks(luau: string): number {
  const tokens = luauCode(luau);
  let open = 0;
  let loopLine = -1;
  tokens.forEach((token, i) => {
    const previous = tokens[i - 1];
    const { line, start } = lineOf(luau, token.from);
    const beginsStatement = !previous || previous.to <= start || BEFORE_STATEMENT.has(previous.text);
    if (token.text === "end") open = Math.max(0, open - 1);
    else if (token.text === "for" || token.text === "while") {
      if (loopLine !== line) open += 1;
      loopLine = line;
    } else if (token.text === "do" && loopLine === line) loopLine = -1;
    else if (token.text === "do" || (token.text === "if" && beginsStatement)) open += 1;
    else if (token.text === "function" && previous?.text !== "function") open += 1;
  });
  return open;
}

export interface Closer {
  from: number;
  to: number;
  open: number[] | undefined;
  isSurplus: boolean;
}

export function closersOf(luau: string, from: number, kind: UnitKind, editedLine: number): Closer[] {
  const closers: Closer[] = [];
  for (const token of luauCode(luau, from)) {
    if (token.text !== "end" || token.to < editedLine) continue;
    const before = luau.slice(0, token.from);
    const isSurplus = openBlocks(before) === 0 && writtenBlocks(before) === 0;
    const through = luau.slice(0, token.to);
    const read = openBlocks(through);
    const open = read === undefined ? undefined : [...new Set([read, writtenBlocks(through)])];
    closers.push({ from: token.from, to: token.to, open, isSurplus });
    if (isSurplus || !open || (isBody(kind) && open.every((count) => count === 0))) break;
  }
  return closers;
}

export const isLeftOpen = (luau: string) => openBlocks(luau) !== 0 && writtenBlocks(luau) !== 0;

export const isBody = (kind: UnitKind) => kind === "function" || kind === "method";

const PARSER = new URL("../luau-conformance/upstream/ast/luau-ast.wasm", import.meta.url);
const PRINTABLE = /[\x20-\x7e]{12,}/g;
const SPOKEN = /^[A-Z][a-z]+ (?:.*[a-z]{2}|%s, got)/;
const FORMAT = /%[sdx]/;

const templates = [...readFileSync(PARSER).toString("latin1").matchAll(PRINTABLE)]
  .map(([text]) => text)
  .filter((text) => SPOKEN.test(text))
  .map((text) => new RegExp(`^${text.split(FORMAT).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "s"));

export const inLuauWords = (message: string) => templates.some((template) => template.test(message));
