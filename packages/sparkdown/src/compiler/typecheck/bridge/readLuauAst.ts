import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import {
  AstExpr,
  AstExprConstantBool,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprIndexName,
  AstExprTypeAssertion,
  AstExprUnary,
  QuoteStyle,
  UnaryOp,
  type AstLocal,
  type AstType,
} from "../luau/Ast";
import { Location, type Position } from "../luau/Location";
import { LuauParserState } from "./LuauParserState";
import { LuauTokenizer } from "./LuauTokenizer";
import { LUAU_SCOPE_MODIFIERS } from "./LuauUnitNodes";
import {
  AheadTokenizer,
  firstTokenFrom,
  lexAheadOnce,
  lineIndexFor,
  LuauDocumentCache,
} from "./luauDocumentCache";
import {
  appendAll,
  findDescendant,
  hasInterpolation,
  isFinished,
  isNumber,
  isQuotedString,
  numberValue,
  quotedValue,
  readsNoValueToken,
  skipComment,
  trimmedRange,
  type LineIndex,
} from "./luauLexUtils";
import {
  KEYWORDS,
  type LuauSyntaxError,
  type LuauTrivia,
  type ReadOptions,
  type Token,
} from "./luauReadTypes";
import { parseLoneExpressionOrError } from "./readLuauExpressions";

export { armParts, contentNodes, continuesValue } from "./alternatorParts";
export { armsBeside, isAlternatorExpr } from "./readAlternatorArms";
export { LuauDocumentCache } from "./luauDocumentCache";
export { UNSEPARATED_ELEMENTS } from "./readLuauExpressions";
export {
  LOCAL_BY_NAME,
  LOCAL_MAYBE,
  LOCAL_OUT_OF_SCOPE,
  type BindingPaths,
  type BodyLocals,
} from "./bodyLocals";
export { readsNoTokens, skipComment } from "./luauLexUtils";
export {
  AlternatorArmBlock,
  ArmBlock,
  ERROR_NAME,
  statementAt,
  type AlternatorArm,
  type AlternatorPart,
  type AlternatorStatements,
  type AlternatorValue,
  type AstExprAlternator,
  type LuauAstUnit,
  type LuauAstUnits,
  type LuauStatementSource,
  type LuauSyntaxError,
  type LuauTrivia,
  type MalformedConstruct,
  type ReadOptions,
  type StoryArm,
  type TreeNodeRef,
} from "./luauReadTypes";
export {
  movedUnit,
  readLuauBlock,
  readLuauStoryStatements,
  readLuauFile,
  readLuauRunFile,
  readLuauStatementCandidate,
  readLuauUnits,
} from "./readLuauUnits";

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

function plainValue(node: SyntaxNodeLike, documentText: string, cache?: LuauDocumentCache): AstExpr | null {
  const [from, to] = trimmedRange(documentText, node.from, node.to);
  if (from === to) return null;
  const index = lineIndexFor(documentText, cache);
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

export function readLuauPlainValue<N extends SyntaxNodeLike>(
  nodes: readonly N[],
  documentText: string,
  cache?: LuauDocumentCache,
): { expr: AstExpr; node: N } | null {
  let value: N | undefined;
  for (const node of nodes) {
    if (readsNoValueToken(node, documentText)) continue;
    if (value) return null;
    value = node;
  }
  const expr = value ? plainValue(value, documentText, cache) : null;
  return value && expr ? { expr, node: value } : null;
}

function parseLoneTokens(
  tokenizer: LuauTokenizer,
  documentText: string,
  index: LineIndex,
  options: Pick<ReadOptions, "arms"> = {},
): { expr: AstExpr; errors: LuauSyntaxError[]; unreadStatements: readonly { from: number; to: number }[]; readTo: number } {
  const first = tokenizer.tokens[0];
  const start = first ? first.location : new Location();
  const parser = new LuauParserState(tokenizer.tokens, { text: documentText, index }, new Location(start.begin, start.begin));
  if (options.arms) {
    parser.armTokenizer = () => new LuauTokenizer(documentText, index);
    parser.armReading = options.arms;
  }
  const expr = parseLoneExpressionOrError(parser);
  const readTo = parser.lookahead().kind === "eof" ? documentText.length : parser.lookahead().to;
  return { expr, errors: parser.errors, unreadStatements: parser.unreadStatements, readTo };
}

export function readLuauExpression(
  nodes: SyntaxNodeLike | readonly SyntaxNodeLike[],
  documentText: string,
  cache?: LuauDocumentCache,
  options: Pick<ReadOptions, "arms"> = {},
  index: LineIndex = lineIndexFor(documentText, cache),
): { expr: AstExpr; errors: LuauSyntaxError[] } {
  const tokenizer = new LuauTokenizer(documentText, index);
  const list: readonly SyntaxNodeLike[] = Array.isArray(nodes) ? nodes : [nodes as SyntaxNodeLike];
  for (const node of list) tokenizer.read(node);
  const last = list[list.length - 1];
  if (tokenizer.tokens.length === 0 && last) tokenizer.synthetic("eof", "", last.to);
  return parseLoneTokens(tokenizer, documentText, index, options);
}

function readAnnotated(annotation: SyntaxNodeLike, documentText: string, index: LineIndex): { expr: AstExpr; errors: LuauSyntaxError[] } {
  const tokenizer = new LuauTokenizer(documentText, index);
  tokenizer.synthetic("keyword", "nil", annotation.from);
  tokenizer.synthetic("symbol", "::", annotation.from);
  const type = new LuauTokenizer(documentText, index);
  type.read(annotation);
  appendAll(tokenizer.tokens, type.tokens.slice(1));
  return parseLoneTokens(tokenizer, documentText, index);
}

export function readLuauTypeErrors(annotation: SyntaxNodeLike, documentText: string, index: LineIndex): LuauSyntaxError[] {
  return readAnnotated(annotation, documentText, index).errors;
}

export function readLuauType(annotation: SyntaxNodeLike, documentText: string, index: LineIndex): AstType | undefined {
  const { expr, errors } = readAnnotated(annotation, documentText, index);
  return errors.length === 0 && expr instanceof AstExprTypeAssertion ? expr.annotation : undefined;
}

export function isWholeLuauType(annotation: SyntaxNodeLike, documentText: string, index: LineIndex): boolean {
  return readLuauTypeErrors(annotation, documentText, index).length === 0;
}

export function lexLuauDocumentForTesting(documentText: string): readonly { kind: string; text: string; from: number; to: number }[] {
  const tokenizer = new AheadTokenizer(documentText, []);
  tokenizer.lex(0, documentText.length);
  return tokenizer.tokens;
}

export function nextLuauToken(
  from: number,
  documentText: string,
  to = documentText.length,
  cache?: LuauDocumentCache,
): { text: string; from: number } | null {
  const tokens = lexAheadOnce(documentText, from, cache);
  const token = tokens[firstTokenFrom(tokens, from)];
  if (!token || token.from >= to || token.kind === "eof") return null;
  return { text: token.kind === "name" || token.kind === "keyword" ? token.text : token.text[0]!, from: token.from };
}

export function isLuauNameAt(from: number, documentText: string, cache?: LuauDocumentCache): boolean {
  const tokens = lexAheadOnce(documentText, from, cache);
  const token = tokens[firstTokenFrom(tokens, from)];
  return token?.from === from && token.kind === "name";
}

export function readLuauTrivia(documentText: string, from: number, to: number, cache?: LuauDocumentCache): LuauTrivia {
  const tokenizer = new LuauTokenizer(documentText, lineIndexFor(documentText, cache));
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

export function readLuauExpressionAfter(
  from: number,
  documentText: string,
  to?: number,
  cache?: LuauDocumentCache,
): { expr: AstExpr; errors: LuauSyntaxError[]; readTo: number } {
  const index = lineIndexFor(documentText, cache);
  const tokenizer = new LuauTokenizer(documentText, index);
  const tokens = lexAheadOnce(documentText, Math.max(from, to ?? Infinity), cache);
  const start = firstTokenFrom(tokens, from);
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
  const reading = parseLoneTokens(tokenizer, documentText, index);
  return { ...reading, readTo: Math.min(reading.readTo, to ?? documentText.length) };
}

export function luauPositionOffset(
  position: Pick<Position, "line" | "column">,
  documentText: string,
  cache?: LuauDocumentCache,
): number {
  return (lineIndexFor(documentText, cache).starts[position.line] ?? documentText.length) + position.column;
}

export function luauOffsetPosition(
  offset: number,
  documentText: string,
  cache?: LuauDocumentCache,
): Position {
  return lineIndexFor(documentText, cache).position(offset);
}

export function readLuauMethod(
  node: SyntaxNodeLike,
  documentText: string,
  cache?: LuauDocumentCache,
  options: Pick<ReadOptions, "arms"> = {},
): ReturnType<typeof parseLoneTokens> {
  const index = lineIndexFor(documentText, cache);
  const tokenizer = new LuauTokenizer(documentText, index);
  const name = findDescendant(node, "LuauFunctionName");
  const parameters = findDescendant(node, "LuauFunctionParameters");
  if (node.name === "LuauMethodDefinition") tokenizer.synthetic("keyword", "function", parameters?.from ?? name?.to ?? node.from, true);
  const readWithoutName = (around: SyntaxNodeLike): void =>
    tokenizer.readChildren(around, (child) => {
      if (!name || child.to <= name.from || child.from >= name.to) return false;
      if (child.from !== name.from || child.to !== name.to) readWithoutName(child);
      return true;
    });
  readWithoutName(node);
  const { tokens } = tokenizer;
  const at = tokens.findIndex(({ kind, text }) => kind === "keyword" && text === "function");
  if (at >= 0) tokens[at]!.method = name ? documentText.slice(name.from, name.to) : "";
  if (at > 0 && LUAU_SCOPE_MODIFIERS.has(tokens[at - 1]!.text)) tokens.splice(at - 1, 1);
  return parseLoneTokens(tokenizer, documentText, index, options);
}

const HEADER_PARTS = nodeNameSet(["LuauGenericsDeclaration", "LuauFunctionParameters", "LuauFunctionReturnType"]);

export function readLuauHeader(node: SyntaxNodeLike, documentText: string, index: LineIndex): { expr: AstExpr; errors: LuauSyntaxError[] } {
  const tokenizer = new LuauTokenizer(documentText, index);
  tokenizer.synthetic("keyword", "function", node.from, true);
  const content = findChildByName(node, "LuauFunctionDefinition_content") ?? findChildByName(node, "LuauMethodDefinition_content");
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) if (HEADER_PARTS.has(child.name)) tokenizer.read(child);
  tokenizer.synthetic("keyword", "end", tokenizer.tokens.at(-1)!.to);
  return parseLoneTokens(tokenizer, documentText, index);
}

export function readLuauMemberFunction(node: SyntaxNodeLike, name: SyntaxNodeLike, documentText: string, index: LineIndex): AstExpr {
  const tokenizer = new LuauTokenizer(documentText, index);
  tokenizer.readDefinition = () => [];
  tokenizer.read(node);
  const { tokens } = tokenizer;
  const at = tokens.findIndex((token) => token.to > token.from && token.from === name.from);
  if (node.name === "LuauMethodDefinition") tokens[at] = { ...tokens[at]!, kind: "keyword", text: "function" };
  else tokens.splice(at, 1);
  return parseLoneTokens(tokenizer, documentText, index).expr;
}

export function readLuauParameters(
  node: SyntaxNodeLike,
  documentText: string,
  cache?: LuauDocumentCache,
): readonly AstLocal[] {
  const index = lineIndexFor(documentText, cache);
  const tokenizer = new LuauTokenizer(documentText, index);
  tokenizer.synthetic("keyword", "function", node.from, true);
  tokenizer.read(node);
  tokenizer.synthetic("keyword", "end", node.to);
  const { expr } = parseLoneTokens(tokenizer, documentText, index);
  return expr instanceof AstExprFunction ? expr.args : [];
}

export function readLuauStatements(
  nodes: readonly SyntaxNodeLike[],
  documentText: string,
  cache?: LuauDocumentCache,
  options: Pick<ReadOptions, "arms"> = {},
): ReturnType<typeof parseLoneTokens> {
  const index = lineIndexFor(documentText, cache);
  const tokenizer = new LuauTokenizer(documentText, index);
  const from = nodes[0]?.from ?? 0;
  tokenizer.synthetic("keyword", "function", from, true);
  tokenizer.synthetic("symbol", "(", from);
  tokenizer.synthetic("symbol", ")", from);
  for (const node of nodes) tokenizer.read(node);
  tokenizer.synthetic("keyword", "end", nodes[nodes.length - 1]?.to ?? from);
  return parseLoneTokens(tokenizer, documentText, index, options);
}
