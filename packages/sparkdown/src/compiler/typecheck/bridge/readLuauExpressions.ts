import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { MALFORMED_NUMBER } from "../../syntax/literals";
import { pictureReferenceParts, type PictureReferenceParts } from "../../syntax/luauTreeHelpers";
import { OUTSIDE_VARARG_MESSAGE } from "../../types/diagnosticTypes";
import {
  AstAttr,
  AstAttrType,
  AstExpr,
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprError,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprInstantiate,
  AstExprLocal,
  AstExprSparkdownFlowArgument,
  AstExprSparkdownNew,
  AstExprSparkdownPicture,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstExprVarargs,
  AstLocal,
  AstTypePack,
  BinaryOp,
  QuoteStyle,
  TableItemKind,
  UnaryOp,
  type AstExprTableItem,
  type AstTypeOrPack,
} from "../luau/Ast";
import { Location, Position } from "../luau/Location";
import type { LuauParserState } from "./LuauParserState";
import diagnostics from "../../syntax/luauSyntax.diagnostics.ts";
import {
  describe,
  findDescendant,
  isConstantLiteral,
  isLiteralTable,
  numberValue,
} from "./luauLexUtils";
import {
  ATTRIBUTES,
  BINARY_OPS,
  BINARY_PRIORITY,
  BLOCK_DELIMITERS,
  CONFUSABLE_BINARY_OPS,
  ERROR_NAME,
  MISWRITTEN_STORY_TEXT,
  STORY_TEXT_LITERAL,
  UNARY_PRIORITY,
  type Binding,
  type MalformedConstruct,
  type Name,
  type Token,
} from "./luauReadTypes";
import { readSparkdownExpression } from "./readAlternatorArms";
import { parseBlock } from "./readLuauStatements";
import { parseInterpString, parseLexedInterpString, parseStoryText, parseString } from "./readLuauStrings";
import {
  parseGenericTypeList,
  parseOptionalReturnType,
  parseOptionalType,
  parseType,
  parseTypeParams,
  parseVariadicArgumentTypePack,
} from "./readLuauTypes";

export const UNSEPARATED_ELEMENTS = "Expected ',' after table constructor element";

export function parseLoneExpressionOrError(p: LuauParserState): AstExpr {
  try {
    return parseLoneExpression(p);
  } catch (caught) {
    const error = p.fatalError(caught);
    p.errors.push(error);
    return new AstExprError(error.location, [], p.errors.length - 1);
  }
}

function parseLoneExpression(p: LuauParserState): AstExpr {
  const expr = parseExpr(p);
  if (p.current().kind !== "eof") p.report(p.rejected().location, `Expected the end of the expression, got ${describe(p.current())}`);
  return expr;
}

export function parseAttributes(p: LuauParserState): AstAttr[] {
  const attributes: AstAttr[] = [];
  while (p.isAttribute()) {
    const at = p.current();
    p.next();
    if (at.kind === "attribute") {
      const text = at.text.slice(1);
      if (text.length === 0 && MISWRITTEN_STORY_TEXT.test(p.ctx.text.slice(at.to, at.to + 80))) {
        p.report(at.location, report(diagnostics["miswritten-story-text"]), "attribute");
        attributes.push(new AstAttr(at.location, AstAttrType.Unknown, [], text));
        continue;
      }
      attributes.push(new AstAttr(at.location, p.validateAttribute(at.location, text, attributes, []) ?? AstAttrType.Unknown, [], text));
      continue;
    }
    const begin = new Position(at.location.begin.line, at.location.begin.column + 1);
    const open: Token = { ...at, kind: "symbol", text: "[", from: at.from + 1, location: new Location(begin, at.location.end) };
    p.attributeListDepth++;
    try {
      parseAttributeList(p, at, open, attributes);
    } finally {
      p.attributeListDepth--;
    }
  }
  return attributes;
}

function parseAttributeList(p: LuauParserState, at: Token, open: Token, attributes: AstAttr[]): void {
  if (p.is("]")) {
    const loc = Location.span(at.location, p.current().location);
    p.report(loc, "Attribute list cannot be empty");
    attributes.push(new AstAttr(loc, AstAttrType.Unknown, [], ERROR_NAME));
  } else {
    for (;;) {
      const name = parseName(p, "attribute name");
      if (p.is("(") || p.is("{") || p.current().kind === "string" || p.current().kind === "rawstring") {
        const [args, argsLocation] = parseCallList(p);
        for (const arg of args) {
          if (!isConstantLiteral(arg) && !isLiteralTable(arg)) p.report(argsLocation, "Only literals can be passed as arguments for attributes");
        }
        const type = p.validateAttribute(name.location, name.name, attributes, args);
        attributes.push(new AstAttr(Location.span(name.location, argsLocation), type ?? AstAttrType.Unknown, args, name.name));
      } else {
        attributes.push(new AstAttr(name.location, p.validateAttribute(name.location, name.name, attributes, []) ?? AstAttrType.Unknown, [], name.name));
      }
      if (!p.is(",")) break;
      p.next();
    }
  }
  p.expectMatchAndConsume("]", open);
}

function parseCallList(p: LuauParserState): [AstExpr[], Location] {
  if (p.is("(")) {
    const matchParen = p.current();
    const argStart = matchParen.location.end;
    p.next();
    const args: AstExpr[] = [];
    if (!p.is(")")) parseExprList(p, args);
    const argEnd = p.current().location.end;
    p.expectMatchAndConsume(")", matchParen);
    return [args, new Location(argStart, argEnd)];
  }
  if (p.is("{")) {
    const argStart = p.current().location.end;
    const expr = parseTableConstructor(p);
    return [[expr], new Location(argStart, p.previousLocation().end)];
  }
  const argLocation = p.current().location;
  return [[parseString(p)], argLocation];
}

export function parseFunctionBody(
  p: LuauParserState,
  hasself: boolean,
  matchFunction: Token,
  debugname: string,
  localName: Name | undefined,
  attributes: AstAttr[],
  isConst = false,
): [AstExprFunction, AstLocal | undefined] {
  const start = attributes[0]?.location ?? matchFunction.location;
  const [generics, genericPacks] = parseGenericTypeList(p, false);
  const matchParen = p.current();
  p.expectAndConsume("(", "function", p.previousLocation().equals(matchFunction.location) ? "expression" : undefined);
  const args: Binding[] = [];
  let vararg = false;
  let varargLocation = new Location();
  let varargAnnotation: AstTypePack | undefined;
  let argLocation: Location | undefined;
  p.stoppingRecoveryAt(")", () => {
    if (!p.is(")")) [vararg, varargLocation, varargAnnotation] = parseBindingList(p, args, true);
    if (p.is("(", matchParen) && p.is(")")) argLocation = new Location(matchParen.location.begin, p.current().location.end);
    p.expectMatchAndConsume(")", matchParen, true);
  });
  const typelist = parseOptionalReturnType(p);

  let funLocal: AstLocal | undefined;
  if (localName) funLocal = p.pushLocal({ name: localName, annotation: undefined, isConst });

  const localsBegin = p.saveLocals();
  p.functionStack.push({ vararg, loopDepth: 0, luau: matchFunction.from < matchFunction.to || matchFunction.written === true });
  let self: AstLocal | undefined;
  if (hasself || matchFunction.method !== undefined) self = p.pushLocal({ name: { name: "self", location: start }, annotation: undefined, isConst: false });
  const vars = args.map((arg) => p.pushLocal(arg));
  const body = parseBlock(p, matchFunction);
  p.functionStack.pop();
  p.restoreLocals(localsBegin);

  const end = p.current().location;
  body.hasEnd = p.expectMatchEndAndConsume("end", matchFunction);

  const node = new AstExprFunction(
    Location.span(start, end),
    attributes,
    generics,
    genericPacks,
    self,
    vars,
    vararg,
    varargLocation,
    body,
    p.functionStack.length,
    matchFunction.method ?? debugname,
    typelist,
    varargAnnotation,
    argLocation,
  );
  return [node, funLocal];
}

export function parseExprList(p: LuauParserState, result: AstExpr[], values = false): void {
  const parse = () => (values ? parseValue(p) : parseExpr(p));
  result.push(parse());
  while (p.is(",")) {
    p.next();
    if (p.is(")")) {
      p.report(p.current().location, "Expected expression after ',' but got ')' instead", "expression");
      break;
    }
    result.push(parse());
  }
}

export function parseValue(p: LuauParserState): AstExpr {
  p.valuePos = p.pos;
  return parseExpr(p);
}

export function parseBinding(p: LuauParserState, isConst = false, declaration = false, first = false): Binding {
  const kind = p.current().kind;
  const atLineEnd = kind === "eof" || kind === "break";
  const missing = p.is(":") ? "annotation" : declaration && (!atLineEnd || (first && !isConst)) ? "declaration" : undefined;
  let name = parseNameOpt(p, "variable name", missing);
  if (!name) name = { name: ERROR_NAME, location: p.current().location };
  const annotation = parseOptionalType(p);
  return { name, annotation, isConst };
}

export function parseBindingList(
  p: LuauParserState,
  result: Binding[],
  allowDot3 = false,
  isConst = false,
  declaration = false,
): [boolean, Location, AstTypePack | undefined] {
  for (;;) {
    if (p.is("...") && allowDot3) {
      const varargLocation = p.current().location;
      p.next();
      let tailAnnotation: AstTypePack | undefined;
      if (p.is(":")) {
        p.next();
        tailAnnotation = parseVariadicArgumentTypePack(p);
      }
      return [true, varargLocation, tailAnnotation];
    }
    result.push(parseBinding(p, isConst, declaration, result.length === 0));
    if (!p.is(",")) break;
    p.next();
  }
  return [false, new Location(), undefined];
}

function unaryOp(p: LuauParserState): UnaryOp | undefined {
  if (p.is("not")) return UnaryOp.Not;
  if (p.is("-")) return UnaryOp.Minus;
  if (p.is("#")) return UnaryOp.Len;
  if (p.is("!")) {
    p.report(p.current().location, "Unexpected '!'; did you mean 'not'?");
    return UnaryOp.Not;
  }
  return undefined;
}

function binaryOp(p: LuauParserState, limit: number): BinaryOp | undefined {
  const token = p.current();
  if (token.kind === "keyword") {
    if (token.text === "and") return BinaryOp.And;
    if (token.text === "or") return BinaryOp.Or;
    return undefined;
  }
  if (token.kind !== "symbol") return undefined;
  const op = BINARY_OPS.get(token.text);
  if (op !== undefined) return op;
  const entry = CONFUSABLE_BINARY_OPS.get(token.text);
  if (entry && BINARY_PRIORITY[entry[0]]!.left > limit) {
    p.report(token.location, `Unexpected '${token.text}'; did you mean '${entry[1]}'?`);
    return entry[0];
  }
  return undefined;
}

export function parseExpr(p: LuauParserState, limit = 0): AstExpr {
  if (p.returnFunction === p.currentFunction() && p.current().kind === "mark" && p.current().location.begin.line > p.previousLocation().end.line) p.next();
  const oldRecursionCount = p.recursionCounter;
  p.incrementRecursionCounter("expression");
  const start = p.current().location;
  let expr: AstExpr;
  const uop = unaryOp(p);
  if (uop !== undefined) {
    const atValue = p.valuePos === p.pos;
    p.next();
    if (atValue) p.valuePos = p.pos;
    const subexpr = parseExpr(p, UNARY_PRIORITY);
    expr = new AstExprUnary(Location.span(start, subexpr.location), uop, subexpr);
  } else {
    expr = parseAssertionExpr(p);
  }
  let op = binaryOp(p, limit);
  while (op !== undefined && BINARY_PRIORITY[op]!.left > limit) {
    p.next();
    const next = parseExpr(p, BINARY_PRIORITY[op]!.right);
    expr = new AstExprBinary(Location.span(start, next.location), op, expr, next);
    op = binaryOp(p, limit);
    p.incrementRecursionCounter("expression");
  }
  p.recursionCounter = oldRecursionCount;
  return expr;
}

export function parseNameExpr(p: LuauParserState, context?: string, malformed?: MalformedConstruct): AstExpr {
  const name = parseNameOpt(p, context, malformed);
  if (!name) return new AstExprError(p.current().location, [], p.errors.length - 1);
  const local = p.localMap.get(name.name);
  if (local && local.functionDepth < p.typeFunctionDepth) {
    return p.reportExprError(p.current().location, [], `Type function cannot reference outer local '${local.name}'`);
  }
  return resolvedName(p, name.name, name.location);
}

function resolvedName(p: LuauParserState, name: string, location: Location): AstExprLocal | AstExprGlobal {
  const local = p.localMap.get(name);
  return local
    ? new AstExprLocal(location, local, local.functionDepth !== p.functionStack.length - 1)
    : new AstExprGlobal(location, name);
}

function parsePrefixExpr(p: LuauParserState): AstExpr {
  if (p.is("(")) {
    const start = p.current().location.begin;
    const matchParen = p.current();
    p.next();
    const expr = parseExpr(p);
    let end = p.current().location.end;
    if (!p.is(")")) {
      const suggestion = p.is("=") ? "; did you mean to use '{' when defining a table?" : "";
      p.expectMatchAndConsumeFail(")", matchParen, suggestion);
      p.abandonedClosers.push({ text: ")" });
      end = p.previousLocation().end;
    } else {
      p.nextExpected();
    }
    return new AstExprGroup(new Location(start, end), expr);
  }
  if (p.current().kind === "new") return parseNew(p);
  return parseNameExpr(p, "expression", "expression");
}

export function parsePrimaryExpr(p: LuauParserState, asStatement: boolean): AstExpr {
  const token = p.current();
  if (startsPicture(token)) {
    p.next();
    return parseSparkdownExpr(p, token);
  }
  const start = p.current().location.begin;
  let expr = parsePrefixExpr(p);
  const oldRecursionCount = p.recursionCounter;
  for (;;) {
    if (p.is(".")) {
      const opPosition = p.current().location.begin;
      p.next();
      const index = parseIndexName(p, undefined, opPosition, "expression");
      expr = new AstExprIndexName(new Location(start, index.location.end), expr, index.name, index.location, opPosition, ".");
    } else if (p.is("[")) {
      const matchBracket = p.current();
      p.next();
      const index = parseExpr(p);
      const end = p.current().location.end;
      p.expectMatchAndConsume("]", matchBracket);
      expr = new AstExprIndexExpr(new Location(start, end), expr, index);
    } else if (p.is(":")) {
      const opPosition = p.current().location.begin;
      p.next();
      const index = parseIndexName(p, "method name", opPosition, "expression");
      const func = new AstExprIndexName(new Location(start, index.location.end), expr, index.name, index.location, opPosition, ":");
      let typeArguments: AstTypeOrPack[] = [];
      if (p.is("<") && p.is("<", p.lookahead())) typeArguments = parseTypeInstantiationExpr(p);
      const call = parseFunctionArgs(p, func, true);
      if (call instanceof AstExprCall && typeArguments.length > 0) call.typeArguments = typeArguments;
      expr = call;
    } else if (p.is("(")) {
      if (!asStatement && expr.location.end.line !== p.current().location.begin.line) {
        reportAmbiguousCallError(p);
        break;
      }
      expr = parseFunctionArgs(p, expr, false);
    } else if (p.is("{") || p.current().kind === "string" || p.current().kind === "rawstring") {
      expr = parseFunctionArgs(p, expr, false);
    } else if (p.is("<") && p.is("<", p.lookahead())) {
      const end = { value: new Location() };
      const typeArguments = parseTypeInstantiationExpr(p, end);
      expr = new AstExprInstantiate(new Location(start, end.value.end), expr, typeArguments);
    } else {
      break;
    }
    p.incrementRecursionCounter("expression");
  }
  p.recursionCounter = oldRecursionCount;
  return expr;
}

function parseTypeInstantiationExpr(p: LuauParserState, end?: { value: Location }): AstTypeOrPack[] {
  const begin = p.current();
  p.next();
  const typeOrPacks = parseTypeParams(p);
  if (end) end.value = p.current().location;
  p.expectMatchAndConsume(">", begin);
  return typeOrPacks;
}

function parseAssertionExpr(p: LuauParserState): AstExpr {
  const start = p.current().location;
  const expr = parseSimpleExpr(p);
  if (p.is("::")) {
    p.next();
    const annotation = parseType(p);
    return new AstExprTypeAssertion(Location.span(start, annotation.location), expr, annotation);
  }
  return expr;
}

function parseSimpleExpr(p: LuauParserState): AstExpr {
  const split = p.current().lexemesOf;
  if (split) p.tokens.splice(p.pos, split.count, split.token);
  const start = p.current().location;
  if (p.isAttribute()) {
    const attributes = parseAttributes(p);
    if (!p.is("function")) {
      return p.reportExprError(start, [], `Expected 'function' declaration after attribute, but got ${describe(p.rejected())} instead`, "attribute");
    }
    const matchFunction = p.current();
    p.next();
    return parseFunctionBody(p, false, matchFunction, "", undefined, attributes)[0];
  }
  const token = p.current();
  if (p.is("nil")) {
    p.next();
    return new AstExprConstantNil(start);
  }
  if (p.is("true") || p.is("false")) {
    p.next();
    return new AstExprConstantBool(start, token.text === "true");
  }
  if (p.is("function")) {
    p.next();
    return parseFunctionBody(p, false, token, "", undefined, [])[0];
  }
  if (token.kind === "number") return parseNumber(p);
  if (token.kind === "string" || token.kind === "rawstring") return parseString(p);
  if (token.kind === "interp" && token.node) return parseInterpString(p);
  if (token.kind === "interp" && token.section && token.text.startsWith("`")) return parseLexedInterpString(p);
  if (p.is("...")) {
    p.next();
    if (p.currentFunction().vararg) return new AstExprVarargs(start);
    return p.reportExprError(start, [], OUTSIDE_VARARG_MESSAGE);
  }
  if (p.is("{")) return parseTableConstructor(p);
  if (p.is("if")) return parseIfElseExpr(p);
  if (token.kind === "sparkdown") {
    p.next();
    return parseSparkdownExpr(p, token);
  }
  if (token.kind === "flowArgument") {
    p.next();
    return new AstExprSparkdownFlowArgument(start);
  }
  return parsePrimaryExpr(p, false);
}

export function startsPicture({ kind, node }: Token): boolean {
  return kind === "sparkdown" && pictureReferenceParts(node ?? null) !== null;
}

function parseSparkdownExpr(p: LuauParserState, token: Token): AstExpr {
  if (token.node?.name === STORY_TEXT_LITERAL) return parseStoryText(p, token);
  const picture = pictureReferenceParts(token.node ?? null);
  return picture ? pictureOf(p, token, picture) : readSparkdownExpression(p, token);
}

function pictureOf(p: LuauParserState, token: Token, parts: PictureReferenceParts): AstExpr {
  const read = (part: SyntaxNodeLike) => p.ctx.text.slice(part.from, part.to);
  const kindLocation = p.locationOf(parts.kind.from, parts.kind.to);
  const nameLocation = p.locationOf(parts.name.from, parts.name.to);
  const name = read(parts.name);
  const base = new AstExprIndexName(token.location, new AstExprGlobal(kindLocation, read(parts.kind)), name, nameLocation, kindLocation.end, ".");
  return new AstExprSparkdownPicture(token.location, base, name, parts.options.map(read), { name: parts.node.name, from: parts.node.from, to: parts.node.to, node: parts.node });
}

function newDefinition(p: LuauParserState, className: string, classLocation: Location, kindName: string, kindLocation?: Location): AstExpr {
  if (!kindLocation) return resolvedName(p, className, classLocation);
  const kind = resolvedName(p, kindName, kindLocation);
  return new AstExprIndexName(Location.span(kindLocation, classLocation), kind, className, classLocation, kindLocation.end, ".");
}

function parseNew(p: LuauParserState): AstExpr {
  const token = p.current();
  p.next();
  const node = token.node;
  const classNode = node ? findDescendant(node, "LuauNewClassName") : undefined;
  const className = classNode ? p.ctx.text.slice(classNode.from, classNode.to) : "";
  const kindNode = node ? findDescendant(node, "LuauNewKindName") : undefined;
  const kindName = kindNode ? p.ctx.text.slice(kindNode.from, kindNode.to) : "";
  const locationOf = (name: { from: number; to: number }) =>
    new Location(p.ctx.index.position(name.from), p.ctx.index.position(name.to));
  const classLocation = classNode
    ? locationOf(classNode)
    : new Location(token.location.end, token.location.end);
  const kindLocation = kindNode ? locationOf(kindNode) : undefined;
  const definition = className ? newDefinition(p, className, classLocation, kindName, kindLocation) : undefined;
  if (p.is("(")) {
    const matchParen = p.current();
    p.next();
    const args: AstExpr[] = [];
    if (!p.is(")")) parseExprList(p, args);
    const end = p.current().location;
    p.expectMatchAndConsume(")", matchParen);
    return new AstExprSparkdownNew(Location.span(token.location, end), className, classLocation, args, true, kindName, kindLocation, definition);
  }
  if (p.is("{") || p.current().kind === "string" || p.current().kind === "rawstring") {
    const argument = p.is("{") ? parseTableConstructor(p) : parseString(p);
    return new AstExprSparkdownNew(Location.span(token.location, argument.location), className, classLocation, [argument], true, kindName, kindLocation, definition);
  }
  return new AstExprSparkdownNew(token.location, className, classLocation, [], false, kindName, kindLocation, definition);
}

function parseFunctionArgs(p: LuauParserState, func: AstExpr, self: boolean): AstExpr {
  if (p.is("(")) {
    const argStart = p.current().location.end;
    if (func.location.end.line !== p.current().location.begin.line) reportAmbiguousCallError(p);
    const matchParen = p.current();
    p.next();
    const args: AstExpr[] = [];
    const reports = p.reports;
    if (!p.is(")")) parseExprList(p, args);
    const end = p.current().location;
    p.expectMatchAndConsume(")", matchParen);
    const malformed = p.reports > reports;
    return new AstExprCall(Location.span(func.location, end), func, args, self, [], new Location(argStart, end.end), malformed);
  }
  if (p.is("{")) {
    const argStart = p.current().location.end;
    const expr = parseTableConstructor(p);
    const argEnd = p.previousLocation().end;
    return new AstExprCall(Location.span(func.location, expr.location), func, [expr], self, [], new Location(argStart, argEnd));
  }
  if (p.current().kind === "string" || p.current().kind === "rawstring") {
    const argLocation = p.current().location;
    const expr = parseString(p);
    return new AstExprCall(Location.span(func.location, expr.location), func, [expr], self, [], argLocation);
  }
  if (self && p.current().location.begin.line !== func.location.end.line) {
    return p.reportExprError(func.location, [func], "Expected function call arguments after '('");
  }
  return p.reportExprError(
    new Location(func.location.begin, p.current().location.begin),
    [func],
    `Expected '(', '{' or <string> when parsing function call, got ${describe(p.rejected())}`,
    "expression",
  );
}

function reportAmbiguousCallError(p: LuauParserState): void {
  p.report(
    p.current().location,
    "Ambiguous syntax: this looks like an argument list for a function call, but could also be a start of new statement; use ';' to separate statements",
  );
}

function passStrayClosers(p: LuauParserState, refuse: () => void): boolean {
  const from = p.pos;
  while (p.current().strayInTable) {
    const at = p.pos;
    refuse();
    if (p.pos === at) p.next();
  }
  return p.pos > from;
}

function parseTableConstructor(p: LuauParserState): AstExpr {
  const items: AstExprTableItem[] = [];
  const start = p.current().location;
  const matchBrace = p.current();
  p.expectAndConsume("{", "table literal");
  while (!p.is("}")) {
    if (passStrayClosers(p, () => parseExpr(p))) {
      if (p.is(",") || p.is(";")) p.next();
      continue;
    }
    const itemStart = p.current().location.begin;
    if (p.is("[")) {
      const matchBracket = p.current();
      p.next();
      const key = parseExpr(p);
      p.expectMatchAndConsume("]", matchBracket);
      p.expectAndConsume("=", "table field");
      const value = parseExpr(p);
      items.push({ kind: TableItemKind.General, key, value });
    } else if (p.isName() && p.is("=", p.lookahead())) {
      const name = parseName(p, "table field");
      p.expectAndConsume("=", "table field");
      const key = new AstExprConstantString(name.location, name.name, QuoteStyle.Unquoted);
      const value = parseExpr(p);
      if (value instanceof AstExprFunction) value.debugname = name.name;
      items.push({ kind: TableItemKind.Record, key, value });
    } else {
      const expr = parseExpr(p);
      items.push({ kind: TableItemKind.List, key: undefined, value: expr });
    }
    passStrayClosers(p, () => p.expectMatchAndConsumeFail("}", matchBrace));
    if (p.is(",") || p.is(";")) p.next();
    else if ((p.is("[") || p.isName()) && p.current().location.begin.line > p.previousLocation().end.line && p.current().location.begin.column === itemStart.column) {
      p.report(p.current().location, UNSEPARATED_ELEMENTS);
    } else if (!p.is("}")) break;
  }
  let end = p.current().location;
  if (!p.expectMatchAndConsume("}", matchBrace)) end = p.previousLocation();
  return new AstExprTable(Location.span(start, end), items);
}

function expectInIfElse(p: LuauParserState, text: "then" | "else", start: Location): boolean {
  const reported = p.errors.length;
  const found = p.expectAndConsume(text, "if then else expression");
  if (p.errors.length > reported) p.errors[reported]!.ifElse = start;
  return found;
}

function parseIfElseExpr(p: LuauParserState): AstExpr {
  const start = p.current().location;
  p.next();
  const condition = parseExpr(p);
  const hasThen = expectInIfElse(p, "then", start);
  const trueExpr = parseValue(p);
  let falseExpr: AstExpr;
  let hasElse: boolean;
  if (p.is("elseif")) {
    const oldRecursionCount = p.recursionCounter;
    p.incrementRecursionCounter("expression");
    hasElse = true;
    falseExpr = parseIfElseExpr(p);
    p.recursionCounter = oldRecursionCount;
  } else {
    hasElse = expectInIfElse(p, "else", start);
    falseExpr = parseValue(p);
  }
  return new AstExprIfElse(Location.span(start, falseExpr.location), condition, hasThen, trueExpr, hasElse, falseExpr);
}

function nameMalformed(p: LuauParserState, malformed?: MalformedConstruct): MalformedConstruct | undefined {
  const colon = p.is(":") || (p.is("::") && !p.isAnnotationColon());
  if (colon && malformed === "expression" && p.pos === p.valuePos) return undefined;
  if (p.is("::")) return "annotation";
  return malformed;
}

export function parseNameOpt(p: LuauParserState, context?: string, malformed?: MalformedConstruct): Name | undefined {
  if (!p.isName()) {
    const rejected = p.rejected();
    const atName = rejected.kind === "attribute" && rejected.text.length > 1 && !ATTRIBUTES.has(rejected.text.slice(1));
    const expected = context === undefined ? "Expected identifier" : `Expected identifier when parsing ${context}`;
    const worded = atName ? report(diagnostics["invalid-at-before-name"], { luau_error: `${expected}, got '${rejected.text}'` }) : `${expected}, got ${describe(rejected)}`;
    p.report(p.current().location, worded, nameMalformed(p, malformed));
    if (!atName) return undefined;
  }
  const result = { name: p.current().text, location: p.current().location };
  p.next();
  return result;
}

export function parseName(p: LuauParserState, context?: string, malformed?: MalformedConstruct): Name {
  const name = parseNameOpt(p, context, malformed);
  if (name) return name;
  const location = p.current().location;
  return { name: ERROR_NAME, location: new Location(location.begin, location.begin) };
}

export function parseIndexName(p: LuauParserState, context: string | undefined, previous: Position, malformed: MalformedConstruct): Name {
  const name = parseNameOpt(p, context, malformed);
  if (name) return name;
  if (p.current().kind === "keyword" && p.current().location.begin.line === previous.line) {
    const result = { name: p.current().text, location: p.current().location };
    p.next();
    if (BLOCK_DELIMITERS.has(result.name)) p.expectedPos = p.pos - 1;
    else p.errorPos = p.pos;
    return result;
  }
  const location = p.current().location;
  return { name: ERROR_NAME, location: new Location(location.begin, location.begin) };
}

function parseNumber(p: LuauParserState): AstExpr {
  const token = p.current();
  p.next();
  let text = token.text;
  let last = token;
  while ((p.current().kind === "name" || p.current().kind === "keyword" || p.current().kind === "number") && p.current().from === last.to && p.current().from < p.current().to) {
    last = p.current();
    text += last.text;
    p.next();
  }
  const location = Location.span(token.location, last.location);
  const value = numberValue(text);
  if (value === undefined) return p.reportExprError(location, [], MALFORMED_NUMBER);
  return new AstExprConstantNumber(location, value);
}
