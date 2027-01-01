import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { findChildByName } from "../../syntax/cstTraversal";
import {
  AstExpr,
  AstExprConstantString,
  AstExprError,
  AstExprInterpString,
  AstExprSparkdownCallShorthand,
  AstExprSparkdownInterpString,
  AstExprSparkdownStoryText,
  QuoteStyle,
  type SparkdownSource,
} from "../luau/Ast";
import { Location } from "../luau/Location";
import type { LuauParserState } from "./LuauParserState";
import { LuauTokenizer } from "./LuauTokenizer";
import {
  closingBraceFollows,
  describe,
  hasClosingBacktick,
  hasInterpolation,
  isFinished,
  quotedValue,
  stringPartNodes,
} from "./luauLexUtils";
import {
  BACKTICK_INTERPOLATION,
  CALL_SHORTHANDS,
  DOUBLE_QUOTED_INTERPOLATION,
  STORY_TEXT_INTERPOLATION,
  STORY_TEXT_LITERAL,
  type ContinuedString,
  type Token,
} from "./luauReadTypes";
import { parseExpr } from "./readLuauExpressions";
import diagnostics from "../../syntax/luauSyntax.diagnostics.ts";

export function parseString(p: LuauParserState): AstExpr {
  const token = p.current();
  p.next();
  const refuse = token.text.startsWith("`") ? p.reportStringError.bind(p) : p.reportExprError.bind(p);
  if (!isFinished(token)) return refuse(token.location, [], "Malformed string; did you forget to finish it?");
  if (token.kind === "string" && token.text.startsWith('"') && token.node && hasInterpolation(token.node)) {
    return parseSparkdownString(p, token);
  }
  const style = token.kind === "rawstring" ? QuoteStyle.QuotedRaw : QuoteStyle.QuotedSimple;
  const value = p.charArray(token);
  if (value === undefined) return refuse(token.location, [], "String literal contains malformed escape sequence");
  return new AstExprConstantString(token.location, value, style);
}

function interpolationTokens(p: LuauParserState, node: SyntaxNodeLike, shorthand: boolean): { body: Token[]; opened: boolean; closed: boolean; closers: Token[] } {
  const tokenizer = new LuauTokenizer(p.ctx.text, p.ctx.index);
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

function stringRest(p: LuauParserState, token: Token, stray: Token[], parts: SyntaxNodeLike[]): Token[] {
  const at = (t: Token): Token => ({ ...t, source: token.source, unread: true, authoredIsland: token.authoredIsland });
  const rest: Token[] = stray.map(at);
  for (const [i, part] of parts.entries()) {
    const shorthand = CALL_SHORTHANDS.has(part.name);
    const { body, closed } = interpolationTokens(p, part, shorthand);
    if (i > 0) rest.push(...body.map(at));
    if (!closed) break;
    const next = parts[i + 1];
    const from = part.to - (shorthand ? 2 : 1);
    const to = next ? next.from + (CALL_SHORTHANDS.has(next.name) ? 2 : 1) : token.to;
    const text = p.ctx.text.slice(from, to);
    const section = at({ kind: "interp", text, from, to, location: p.locationOf(from, to), source: token.source });
    if (!next && !hasClosingBacktick(p.ctx.text, token.node!)) section.broken = true;
    rest.push(section);
  }
  return rest;
}

export function interpLexemes(p: LuauParserState, token: Token): Token[] | undefined {
  const node = token.node;
  if (token.kind !== "interp" || !node) return undefined;
  const parts = stringPartNodes(node, BACKTICK_INTERPOLATION);
  if (parts.length === 0) return undefined;
  const first = parts[0]!;
  const shorthand = CALL_SHORTHANDS.has(first.name);
  const { body, opened } = interpolationTokens(p, first, shorthand);
  if (!opened) return undefined;
  const to = first.from + (shorthand ? 2 : 1);
  const rest = stringRest(p, token, body, parts);
  const end = rest[rest.length - 1]?.to ?? to;
  if (end < token.to) {
    const tokenizer = new LuauTokenizer(p.ctx.text, p.ctx.index);
    tokenizer.lex(end, token.to);
    rest.push(...tokenizer.tokens.map((t) => ({ ...t, source: token.source, unread: true as const, authoredIsland: token.authoredIsland })));
  }
  const begin: Token = {
    ...token,
    node: undefined,
    text: p.ctx.text.slice(token.from, to),
    to,
    location: p.locationOf(token.from, to),
    unread: true,
    lexemesOf: { token, count: rest.length + 1 },
  };
  return [begin, ...rest];
}

interface InterpolationOptions {
  shorthand: boolean;
  segment?: Location;
  after?: Token;
  luau?: boolean;
  brokenNext?: boolean;
  string?: { from: number; to: number };
}

function parseContinuedBacktick(p: LuauParserState, inner: Token, string: { from: number; to: number }): { continued: ContinuedString; stray: Token[] } {
  const tokenizer = new LuauTokenizer(p.ctx.text, p.ctx.index);
  tokenizer.lex(inner.from, string.to, [0]);
  const lexed = tokenizer.tokens.map((t): Token => ({ ...t, source: inner.source, unread: true, authoredIsland: inner.authoredIsland }));
  const stringEnd = p.locationOf(string.to, string.to);
  let continued!: ContinuedString;
  let stray!: Token[];
  p.withTokens(lexed, stringEnd, string.to, () => {
    const value = parseLexedInterpString(p, p.locationOf(string.from, string.from), true);
    const ended = value instanceof AstExprInterpString;
    continued = ended ? { strings: value.strings, expressions: value.expressions, end: p.tokens[p.pos - 1]!.to } : { strings: [], expressions: [value] };
    stray = p.tokens.slice(p.pos);
  });
  return { continued, stray };
}

function interpolation(
  p: LuauParserState,
  node: SyntaxNodeLike,
  options: InterpolationOptions,
): { expr: AstExpr; closed: boolean; stray?: Token[]; empty?: true; continued?: ContinuedString } {
  const { shorthand, segment, after, luau = false, brokenNext = false, string } = options;
  const { body, opened, closed, closers } = interpolationTokens(p, node, shorthand);
  const location = new Location(p.ctx.index.position(node.from), p.ctx.index.position(node.to));
  const end = closed ? Location.span(closers[0]!.location, closers[closers.length - 1]!.location) : new Location(location.end, location.end);
  const broken = (token: Token | undefined) => (token?.kind === "string" || token?.kind === "interp") && !isFinished(token);
  const own = <T>(refuse: () => T): T => {
    if (!luau) return refuse();
    p.stringError = true;
    try {
      return refuse();
    } finally {
      p.stringError = false;
    }
  };
  if (segment && !closed && broken(body[0])) {
    return { expr: own(() => p.reportExprError(segment, [], "Malformed interpolated string; did you forget to add a '`'?")), closed };
  }
  if (body.length === 0 && opened && closed && !shorthand && luau && segment) {
    const message = brokenNext ? "Malformed interpolated string; did you forget to add a '`'?" : "Malformed interpolated string, expected expression inside '{}'";
    return { expr: own(() => p.reportExprError(segment, [], message, "expression")), closed, empty: true };
  }
  let stray: Token[] | undefined;
  let continued: ContinuedString | undefined;
  const expr = p.withTokens(body, end, closed ? closers[0]!.from : node.to, () => {
    if (body.length === 0) return own(() => p.reportExprError(location, [], "Malformed interpolated string, expected expression inside '{}'"));
    const e = parseExpr(p);
    const inner = p.current();
    if (luau && segment && string && inner.kind === "interp" && inner.node && stringPartNodes(inner.node, BACKTICK_INTERPOLATION).length > 0) {
      ({ continued, stray } = parseContinuedBacktick(p, inner, string));
      return e;
    }
    if (!closed && segment && !broken(inner) && (inner.kind !== "eof" || after)) {
      const found = inner.kind === "eof" ? after! : inner;
      if (luau && inner.kind !== "eof") {
        stray = body.slice(p.pos);
        return own(() => p.reportExprError(segment, [], `Malformed interpolated string, got ${describe(found)}`));
      }
      own(() => p.report(segment, `Malformed interpolated string, got ${describe(found)}`));
    } else if (!closed) {
      own(() => p.report(inner.location, "Malformed interpolated string; did you forget to add a '}'?"));
    } else if (inner.kind !== "eof" && luau && segment) {
      stray = body.slice(p.pos);
      return own(() => p.reportExprError(segment, [], `Malformed interpolated string, got ${describe(inner)}`));
    } else if (inner.kind !== "eof") {
      own(() => p.report(inner.location, `Malformed interpolated string, got ${describe(inner)}`));
    }
    return e;
  });
  if (stray) return { expr, closed, stray, continued };
  if (!opened) return { expr: own(() => p.reportExprError(location, [expr], "Malformed interpolated string")), closed };
  return { expr: shorthand ? new AstExprSparkdownCallShorthand(location, expr) : expr, closed };
}

function stringParts(
  p: LuauParserState,
  token: Token,
  kind: string,
  after?: Token,
): { strings: string[]; expressions: AstExpr[]; unclosed: boolean; segment: Location; rest?: Token[]; ended?: Location } | undefined {
  const node = token.node!;
  const strings: string[] = [];
  const expressions: AstExpr[] = [];
  const text = p.ctx.text;
  let at = token.from + 1;
  let section = token.from;
  const close = token.to - 1;
  const children = stringPartNodes(node, kind);
  const luau = kind === BACKTICK_INTERPOLATION;
  for (const [i, child] of children.entries()) {
    const isShorthand = CALL_SHORTHANDS.has(child.name);
    const value = quotedValue(text.slice(at, child.from));
    if (value === undefined) {
      if (!luau) return undefined;
      const end = child.from + (isShorthand ? 2 : 1);
      expressions.push(p.reportStringError(p.locationOf(token.from, end), [], "Interpolated string literal contains malformed escape sequence"));
      const { body } = interpolationTokens(p, child, isShorthand);
      return { strings, expressions, unclosed: false, segment: p.locationOf(section, end), rest: stringRest(p, token, body, children.slice(i)) };
    }
    strings.push(value);
    const segment = p.locationOf(section, child.from + (isShorthand ? 2 : 1));
    const brokenNext = luau && i === children.length - 1 && !hasClosingBacktick(text, node);
    const part = interpolation(p, child, { shorthand: isShorthand, segment, after, luau, brokenNext, string: token });
    expressions.push(part.expr);
    if (part.continued) {
      strings.push(...part.continued.strings);
      expressions.push(...part.continued.expressions);
    }
    if (part.stray) {
      const rest = stringRest(p, token, part.stray, part.continued ? [] : children.slice(i));
      const ended = part.continued?.end !== undefined ? p.locationOf(token.from, part.continued.end) : undefined;
      return { strings, expressions, unclosed: false, segment, rest, ended };
    }
    if (part.empty) {
      return { strings, expressions, unclosed: false, segment, rest: stringRest(p, token, [], children.slice(i)).slice(1) };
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
      expressions.push(p.reportStringError(token.location, [], message));
      return { strings, expressions, unclosed: false, segment: p.locationOf(section, token.to), rest: [] };
    }
  }
  strings.push(value ?? "");
  return { strings, expressions, unclosed: false, segment: p.locationOf(section, token.to) };
}

export function parseLexedInterpString(p: LuauParserState, start = p.current().location, continued = false): AstExpr {
  const begin = { location: start };
  let nested = continued;
  const strings: string[] = [];
  const expressions: AstExpr[] = [];
  const isSection = (token: Token) => token.kind === "interp" && token.section === true;
  const isBroken = (token: Token) => token.broken === true || (!token.section && (token.kind === "string" || token.kind === "interp") && !isFinished(token));
  for (;;) {
    const section = p.current();
    const value = quotedValue(section.text.slice(1, section.text.length - 1));
    p.next();
    if (value === undefined) {
      return p.reportStringError(Location.span(begin.location, section.location), expressions, "Interpolated string literal contains malformed escape sequence");
    }
    strings.push(value);
    if (!section.text.endsWith("{")) return new AstExprInterpString(Location.span(begin.location, section.location), strings, expressions);
    const found = p.current();
    if (isBroken(found)) {
      p.next();
      return p.reportStringError(section.location, expressions, "Malformed interpolated string; did you forget to add a '`'?");
    }
    if (isSection(found) && found.text.startsWith("}")) {
      p.next();
      return p.reportStringError(section.location, expressions, "Malformed interpolated string, expected expression inside '{}'");
    }
    expressions.push(parseExpr(p));
    const next = p.current();
    if (isSection(next) && next.broken) {
      p.next();
      const missing = nested && !closingBraceFollows(p.unitTokens, next.to) ? "}" : "`";
      return p.reportStringError(next.location, expressions, `Malformed interpolated string; did you forget to add a '${missing}'?`);
    }
    if (isBroken(next)) {
      p.next();
      return p.reportStringError(section.location, expressions, "Malformed interpolated string; did you forget to add a '}'?");
    }
    if (next.kind === "eof") return p.reportStringError(p.previousLocation(), expressions, "Malformed interpolated string; did you forget to add a '}'?");
    if (!isSection(next)) return p.reportStringError(section.location, expressions, `Malformed interpolated string, got ${describe(next)}`);
    if (next.text.startsWith("`")) nested = true;
  }
}

export function parseStoryText(p: LuauParserState, token: Token): AstExpr {
  const node = token.node!;
  const text = p.ctx.text;
  const interpolations = stringPartNodes(node, STORY_TEXT_INTERPOLATION);
  const open = interpolations.findIndex((child) => !interpolationTokens(p, child, false).closed);
  const expressions = interpolations.slice(0, open < 0 ? undefined : open).map((child) => interpolation(p, child, { shorthand: false }).expr);
  const end = findChildByName(node, `${STORY_TEXT_LITERAL}_end`);
  const unclosed = open < 0 ? undefined : interpolations[open]!;
  const closed =
    (end !== null && end !== undefined && text.slice(end.from, end.to).includes("`")) ||
    (unclosed !== undefined && text.slice(unclosed.from, node.to).includes("`"));
  if (!closed) p.reportStringError(token.location, expressions, report(diagnostics["unclosed-story-text"]));
  if (unclosed) {
    const written = text.slice(unclosed.from, unclosed.to);
    const backtick = written.indexOf("`");
    const to = unclosed.from + (backtick < 0 ? written : written.slice(0, backtick)).trimEnd().length;
    p.reportStringError(p.locationOf(unclosed.from, to), expressions, "Malformed interpolated string; did you forget to add a '}'?");
    return new AstExprError(token.location, expressions, p.errors.length - 1);
  }
  if (!closed) return new AstExprError(token.location, expressions, p.errors.length - 1);
  const source: SparkdownSource = { name: node.name, from: node.from, to: node.to, node };
  return new AstExprSparkdownStoryText(token.location, expressions, source);
}

function parseSparkdownString(p: LuauParserState, token: Token): AstExpr {
  const luauValue = quotedValue(token.text.slice(1, token.text.length - 1));
  p.sparkdownDepth++;
  let parts: ReturnType<typeof stringParts>;
  try {
    parts = stringParts(p, token, DOUBLE_QUOTED_INTERPOLATION);
  } finally {
    p.sparkdownDepth--;
  }
  if (!parts || luauValue === undefined) return p.reportExprError(token.location, [], "String literal contains malformed escape sequence");
  if (parts.unclosed) return new AstExprError(token.location, parts.expressions, p.errors.length - 1);
  return new AstExprSparkdownInterpString(token.location, parts.strings, parts.expressions, luauValue);
}

export function parseInterpString(p: LuauParserState): AstExpr {
  const token = p.current();
  p.next();
  const parts = stringParts(p, token, BACKTICK_INTERPOLATION, p.current());
  if (!parts) return p.reportStringError(token.location, [], "Interpolated string literal contains malformed escape sequence");
  if (parts.rest) {
    p.tokens.splice(p.pos, 0, ...parts.rest);
    if (parts.ended) return new AstExprInterpString(parts.ended, parts.strings, parts.expressions);
    return parts.expressions[parts.expressions.length - 1]!;
  }
  if (parts.unclosed) return new AstExprError(token.location, parts.expressions, p.errors.length - 1);
  if (!token.node || !hasClosingBacktick(p.ctx.text, token.node)) {
    if (parts.expressions.length === 0) return p.reportStringError(token.location, [], "Malformed string; did you forget to finish it?");
    return p.reportStringError(parts.segment, parts.expressions, "Malformed interpolated string; did you forget to add a '`'?");
  }
  if (parts.expressions.length === 0) return new AstExprConstantString(token.location, parts.strings[0]!, QuoteStyle.QuotedSimple);
  return new AstExprInterpString(token.location, parts.strings, parts.expressions);
}
