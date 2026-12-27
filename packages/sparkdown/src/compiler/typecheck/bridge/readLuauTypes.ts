import {
  AstGenericType,
  AstGenericTypePack,
  AstTableAccess,
  AstType,
  AstTypeError,
  AstTypeFunction,
  AstTypeGroup,
  AstTypeIntersection,
  AstTypeOptional,
  AstTypePack,
  AstTypePackExplicit,
  AstTypePackGeneric,
  AstTypePackVariadic,
  AstTypeReference,
  AstTypeSingletonBool,
  AstTypeSingletonString,
  AstTypeTable,
  AstTypeTypeof,
  AstTypeUnion,
  type AstArgumentName,
  type AstTableIndexer,
  type AstTableProp,
  type AstTypeOrPack,
} from "../luau/Ast";
import { Location } from "../luau/Location";
import type { LuauParserState } from "./LuauParserState";
import { describe, typeList } from "./luauLexUtils";
import { FatalReadError, TYPE_LENGTH_LIMIT, type Token } from "./luauReadTypes";
import { parseExpr, parseIndexName, parseName, parseNameOpt } from "./readLuauExpressions";
import { interpLexemes, parseInterpString, parseLexedInterpString } from "./readLuauStrings";

function shouldParseTypePack(p: LuauParserState): boolean {
  if (p.is("...")) return true;
  return p.isName() && p.is("...", p.lookahead());
}

export function parseOptionalType(p: LuauParserState): AstType | undefined {
  if (!p.is(":")) return undefined;
  p.next();
  return parseType(p);
}

function parseTypeList(p: LuauParserState, result: AstType[], resultNames: (AstArgumentName | undefined)[]): AstTypePack | undefined {
  for (;;) {
    if (shouldParseTypePack(p)) return parseTypePack(p);
    if (p.isName() && p.is(":", p.lookahead())) {
      while (resultNames.length < result.length) resultNames.push(undefined);
      resultNames.push({ name: p.current().text, location: p.current().location });
      p.next();
      p.expectAndConsume(":");
    } else if (resultNames.length !== 0) {
      resultNames.push(undefined);
    }
    result.push(parseType(p));
    if (!p.is(",")) break;
    p.next();
    if (p.is(")")) {
      p.report(p.current().location, "Expected type after ',' but got ')' instead");
      break;
    }
  }
  return undefined;
}

export function parseOptionalReturnType(p: LuauParserState): AstTypePack | undefined {
  if (!p.is(":") && !p.is("->")) return undefined;
  if (p.is("->")) p.report(p.current().location, "Function return type annotations are written after ':' instead of '->'");
  p.next();
  const oldRecursionCount = p.recursionCounter;
  const result = parseReturnType(p);
  if (p.is(",")) {
    p.report(p.current().location, "Expected a statement, got ','; did you forget to wrap the list of return types in parentheses?");
    p.next();
  }
  p.recursionCounter = oldRecursionCount;
  return result;
}

function parseReturnType(p: LuauParserState): AstTypePack {
  const reportsBefore = p.reports;
  p.incrementRecursionCounter("type annotation");
  const begin = p.current();
  if (!p.is("(")) {
    if (shouldParseTypePack(p)) return parseTypePack(p);
    const type = parseType(p);
    return new AstTypePackExplicit(type.location, typeList([type], undefined));
  }
  p.next();
  const result: AstType[] = [];
  const resultNames: (AstArgumentName | undefined)[] = [];
  let varargAnnotation: AstTypePack | undefined;
  const location = p.stoppingRecoveryAt("->", () => {
    if (!p.is(")")) varargAnnotation = parseTypeList(p, result, resultNames);
    const span = Location.span(begin.location, p.current().location);
    p.expectMatchAndConsume(")", begin, true, p.reports === reportsBefore ? "type" : undefined);
    return span;
  });

  if (!p.is("->") && resultNames.length === 0) {
    if (result.length === 1) {
      const inner = varargAnnotation === undefined ? new AstTypeGroup(location, result[0]!) : result[0]!;
      const returnType = parseTypeSuffix(p, inner, begin.location);
      const endPos = result.length === 1 ? location.end : returnType.location.end;
      return new AstTypePackExplicit(new Location(location.begin, endPos), typeList([returnType], varargAnnotation));
    }
    return new AstTypePackExplicit(location, typeList(result, varargAnnotation));
  }
  const tail = parseFunctionTypeTail(p, begin, [], [], result, resultNames, varargAnnotation);
  return new AstTypePackExplicit(Location.span(location, tail.location), typeList([tail], undefined));
}

function isTypeFollow(p: LuauParserState): boolean {
  return p.is("|") || p.is("?") || p.is("&");
}

function parseTableIndexer(p: LuauParserState, access: AstTableAccess, accessLocation: Location | undefined, begin: Token): AstTableIndexer {
  const reportsBefore = p.reports;
  const index = parseType(p);
  p.expectMatchAndConsume("]", begin, false, p.reports === reportsBefore ? "type" : undefined);
  p.expectAndConsume(":", "table field");
  const result = parseType(p);
  const indexer: AstTableIndexer = { indexType: index, resultType: result, location: Location.span(begin.location, result.location), access };
  if (accessLocation) indexer.accessLocation = accessLocation;
  return indexer;
}

function readTableAccessModifier(p: LuauParserState): { access: AstTableAccess; accessLocation: Location | undefined } {
  if (!p.isName() || p.is(":", p.lookahead())) return { access: AstTableAccess.ReadWrite, accessLocation: undefined };
  if (p.current().text === "read") {
    const accessLocation = p.current().location;
    p.next();
    return { access: AstTableAccess.Read, accessLocation };
  }
  if (p.current().text === "write") {
    const accessLocation = p.current().location;
    p.next();
    return { access: AstTableAccess.Write, accessLocation };
  }
  return { access: AstTableAccess.ReadWrite, accessLocation: undefined };
}

function parseTableBracketEntry(
  p: LuauParserState,
  access: AstTableAccess,
  accessLocation: Location | undefined,
  props: AstTableProp[],
  indexer: AstTableIndexer | undefined,
): AstTableIndexer | undefined {
  const begin = p.current();
  p.next();
  if ((p.current().kind === "string" || p.current().kind === "rawstring") && p.is("]", p.lookahead())) {
    const token = p.current();
    const chars = p.charArray(token);
    p.next();
    p.expectMatchAndConsume("]", begin);
    p.expectAndConsume(":", "table field");
    const type = parseType(p);
    if (chars !== undefined && !chars.includes("\0")) {
      const prop: AstTableProp = { name: chars, location: begin.location, type, access };
      if (accessLocation) prop.accessLocation = accessLocation;
      props.push(prop);
    } else {
      p.report(begin.location, "String literal contains malformed escape sequence or \\0");
    }
    return indexer;
  }
  const parsed = parseTableIndexer(p, access, accessLocation, begin);
  if (indexer) {
    p.report(parsed.location, "Cannot have more than one table indexer");
    return indexer;
  }
  return parsed;
}

function parseTableType(p: LuauParserState): AstType {
  const reportsBefore = p.reports;
  p.incrementRecursionCounter("type annotation");
  const props: AstTableProp[] = [];
  let indexer: AstTableIndexer | undefined;
  const start = p.current().location;
  const matchBrace = p.current();
  p.expectAndConsume("{", "table type");
  while (!p.is("}")) {
    const { access, accessLocation } = readTableAccessModifier(p);
    if (p.is("[")) {
      indexer = parseTableBracketEntry(p, access, accessLocation, props, indexer);
    } else if (props.length === 0 && !indexer && !(p.isName() && p.is(":", p.lookahead()))) {
      const type = parseType(p);
      const index = new AstTypeReference(type.location, undefined, "number", undefined, type.location);
      indexer = { indexType: index, resultType: type, location: type.location, access };
      if (accessLocation) indexer.accessLocation = accessLocation;
      break;
    } else {
      const name = parseNameOpt(p, "table field", p.is(":") ? "annotation" : undefined);
      if (!name) break;
      p.expectAndConsume(":", "table field");
      const type = parseType(p);
      const prop: AstTableProp = { name: name.name, location: name.location, type, access };
      if (accessLocation) prop.accessLocation = accessLocation;
      props.push(prop);
    }
    if (p.is(",") || p.is(";")) p.next();
    else if (!p.is("}")) break;
  }
  let end = p.current().location;
  if (!p.expectMatchAndConsume("}", matchBrace, true, p.reports === reportsBefore ? "type" : undefined)) end = p.previousLocation();
  return new AstTypeTable(Location.span(start, end), props, indexer);
}

function parseFunctionType(p: LuauParserState, allowPack: boolean): AstTypeOrPack {
  const reportsBefore = p.reports;
  p.incrementRecursionCounter("type annotation");
  let forceFunctionType = p.is("<");
  const begin = p.current();
  const [generics, genericPacks] = parseGenericTypeList(p, false);
  const parameterStart = p.current();
  p.expectAndConsume("(", "function parameters");
  const params: AstType[] = [];
  const names: (AstArgumentName | undefined)[] = [];
  let varargAnnotation: AstTypePack | undefined;
  const closeArgsLocation = p.stoppingRecoveryAt("->", () => {
    if (!p.is(")")) varargAnnotation = parseTypeList(p, params, names);
    const { location } = p.current();
    p.expectMatchAndConsume(")", parameterStart, true, p.reports === reportsBefore ? "type" : undefined);
    return location;
  });
  if (names.length !== 0) forceFunctionType = true;
  const returnTypeIntroducer = p.is("->") || p.is(":");
  if (params.length === 1 && !varargAnnotation && !forceFunctionType && !returnTypeIntroducer) {
    if (allowPack) return { typePack: new AstTypePackExplicit(begin.location, typeList(params, undefined)) };
    return { type: new AstTypeGroup(Location.span(parameterStart.location, closeArgsLocation), params[0]!) };
  }
  if (!forceFunctionType && !returnTypeIntroducer && allowPack) {
    return { typePack: new AstTypePackExplicit(begin.location, typeList(params, varargAnnotation)) };
  }
  return { type: parseFunctionTypeTail(p, begin, generics, genericPacks, params, names, varargAnnotation) };
}

function parseFunctionTypeTail(
  p: LuauParserState,
  begin: Token,
  generics: AstGenericType[],
  genericPacks: AstGenericTypePack[],
  params: AstType[],
  paramNames: (AstArgumentName | undefined)[],
  varargAnnotation: AstTypePack | undefined,
): AstType {
  p.incrementRecursionCounter("type annotation");
  if (p.is(":")) {
    p.report(p.current().location, "Return types in function type annotations are written after '->' instead of ':'");
    p.next();
  } else if (!p.is("->") && generics.length === 0 && genericPacks.length === 0 && params.length === 0) {
    p.report(Location.span(begin.location, p.previousLocation()), "Expected '->' after '()' when parsing function type; did you mean 'nil'?");
    return new AstTypeReference(begin.location, undefined, "nil", undefined, begin.location);
  } else {
    p.expectAndConsume("->", "function type");
  }
  const returnType = parseReturnType(p);
  return new AstTypeFunction(Location.span(begin.location, returnType.location), [], generics, genericPacks, typeList(params, varargAnnotation), paramNames, returnType);
}

function parseTypeSuffix(p: LuauParserState, type: AstType | undefined, begin: Location): AstType {
  const parts: AstType[] = [];
  if (type !== undefined) parts.push(type);
  p.incrementRecursionCounter("type annotation");
  let isUnion = false;
  let isIntersection = false;
  let optionalCount = 0;
  for (;;) {
    if (p.is("|")) {
      p.next();
      const oldRecursionCount = p.recursionCounter;
      parts.push(parseSimpleType(p, false).type!);
      p.recursionCounter = oldRecursionCount;
      isUnion = true;
    } else if (p.is("?")) {
      const loc = p.current().location;
      p.next();
      parts.push(new AstTypeOptional(loc));
      optionalCount++;
      isUnion = true;
    } else if (p.is("&")) {
      p.next();
      const oldRecursionCount = p.recursionCounter;
      parts.push(parseSimpleType(p, false).type!);
      p.recursionCounter = oldRecursionCount;
      isIntersection = true;
    } else if (p.is("...")) {
      p.report(p.current().location, "Unexpected '...' after type annotation");
      p.next();
    } else break;
    if (parts.length > TYPE_LENGTH_LIMIT + optionalCount) {
      throw new FatalReadError(parts[parts.length - 1]!.location, "Exceeded allowed type length; simplify your type annotation to make the code compile");
    }
  }
  if (parts.length === 1 && !isUnion && !isIntersection) return parts[0]!;
  if (parts.length === 0) return p.reportTypeError(begin, [], `Expected type, got ${describe(p.rejected())}`, "type");
  if (isUnion && isIntersection) {
    return p.reportTypeError(
      Location.span(begin, parts[parts.length - 1]!.location),
      parts,
      "Mixing union and intersection types is not allowed; consider wrapping in parentheses.",
    );
  }
  const location = new Location(begin.begin, parts[parts.length - 1]!.location.end);
  return isUnion ? new AstTypeUnion(location, parts) : new AstTypeIntersection(location, parts);
}

function parseSimpleTypeOrPack(p: LuauParserState): AstTypeOrPack {
  const oldRecursionCount = p.recursionCounter;
  const begin = p.current().location;
  const { type, typePack } = parseSimpleType(p, true);
  if (typePack) return { typePack };
  p.recursionCounter = oldRecursionCount;
  return { type: parseTypeSuffix(p, type, begin) };
}

export function parseType(p: LuauParserState): AstType {
  const oldRecursionCount = p.recursionCounter;
  const begin = p.current().location;
  let type: AstType | undefined;
  if (!p.is("|") && !p.is("&")) {
    type = parseSimpleType(p, false).type;
    p.recursionCounter = oldRecursionCount;
  }
  const typeWithSuffix = parseTypeSuffix(p, type, begin);
  p.recursionCounter = oldRecursionCount;
  return typeWithSuffix;
}

function parseNamedSimpleType(p: LuauParserState, start: Location): AstType {
  let prefix: string | undefined;
  let prefixLocation: Location | undefined;
  let name = parseName(p, "type name");
  if (p.is(".")) {
    const prefixPointPosition = p.current().location.begin;
    p.next();
    prefix = name.name;
    prefixLocation = name.location;
    name = parseIndexName(p, "field name", prefixPointPosition, "type");
  } else if (p.is("...")) {
    p.report(p.current().location, "Unexpected '...' after type name; type pack is not allowed in this context");
    p.next();
  } else if (name.name === "typeof") {
    const reportsBefore = p.reports;
    const typeofBegin = p.current();
    p.expectAndConsume("(", "typeof type");
    const expr = parseExpr(p);
    const end = p.current().location;
    p.expectMatchAndConsume(")", typeofBegin, false, p.reports === reportsBefore ? "type" : undefined);
    return new AstTypeTypeof(Location.span(start, end), expr);
  }
  let hasParameters = false;
  let parameters: AstTypeOrPack[] = [];
  if (p.is("<")) {
    hasParameters = true;
    parameters = parseTypeParams(p);
  }
  return new AstTypeReference(Location.span(start, p.previousLocation()), prefix, name.name, prefixLocation, name.location, hasParameters, parameters);
}

function parseLiteralSimpleType(p: LuauParserState, token: Token, start: Location): AstTypeOrPack | undefined {
  if (p.is("->")) {
    p.next();
    return { type: new AstTypeReference(start, undefined, "any", undefined, start) };
  }
  if (p.is("nil")) {
    p.next();
    return { type: new AstTypeReference(start, undefined, "nil", undefined, start) };
  }
  if (p.is("true") || p.is("false")) {
    p.next();
    return { type: new AstTypeSingletonBool(start, token.text === "true") };
  }
  if (token.kind === "string" || token.kind === "rawstring") {
    const value = p.charArray(token);
    p.next();
    if (value !== undefined) return { type: new AstTypeSingletonString(start, value) };
    return { type: p.reportTypeError(start, [], "String literal contains malformed escape sequence") };
  }
  if (token.kind === "interp" && token.node) {
    const location = interpLexemes(p, token)?.[0]!.location ?? start;
    parseInterpString(p);
    return { type: p.reportTypeError(location, [], "Interpolated string literals cannot be used as types") };
  }
  if (token.kind === "interp" && token.section && token.text.startsWith("`")) {
    parseLexedInterpString(p);
    return { type: p.reportTypeError(start, [], "Interpolated string literals cannot be used as types") };
  }
  return undefined;
}

export const FUNCTION_AS_TYPE =
  "Using 'function' as a type annotation is not supported, consider replacing with a function type annotation e.g. '(...any) -> ...any'";

function parseSimpleType(p: LuauParserState, allowPack: boolean): AstTypeOrPack {
  p.incrementRecursionCounter("type annotation");
  const start = p.current().location;
  const token = p.current();
  if (p.isAttribute()) return { type: p.reportTypeError(start, [], "attributes are not allowed in declaration context", "type") };
  const literal = parseLiteralSimpleType(p, token, start);
  if (literal) return literal;
  if (p.isName()) return { type: parseNamedSimpleType(p, start) };
  if (p.is("{")) return { type: parseTableType(p) };
  if (p.is("(") || p.is("<")) return parseFunctionType(p, allowPack);
  if (p.is("function")) {
    p.next();
    return {
      type: p.reportTypeError(
        start,
        [],
        FUNCTION_AS_TYPE,
      ),
    };
  }
  const astErrorLocation = new Location(p.previousLocation().end, start.begin);
  p.report(new Location(p.previousLocation().end, start.end), `Expected type, got ${describe(token)}`, "type");
  return { type: new AstTypeError(astErrorLocation, [], true, p.errors.length - 1) };
}

export function parseVariadicArgumentTypePack(p: LuauParserState): AstTypePack {
  if (p.isName() && p.is("...", p.lookahead())) {
    const name = parseName(p, "generic name");
    const end = p.current().location;
    p.expectAndConsume("...", "generic type pack annotation");
    return new AstTypePackGeneric(Location.span(name.location, end), name.name);
  }
  const variadicAnnotation = parseType(p);
  return new AstTypePackVariadic(variadicAnnotation.location, variadicAnnotation);
}

function parseTypePack(p: LuauParserState): AstTypePack {
  if (p.is("...")) {
    const start = p.current().location;
    p.next();
    const varargTy = parseType(p);
    return new AstTypePackVariadic(Location.span(start, varargTy.location), varargTy);
  }
  const name = parseName(p, "generic name");
  const end = p.current().location;
  p.expectAndConsume("...", "generic type pack annotation");
  return new AstTypePackGeneric(Location.span(name.location, end), name.name);
}

export function parseGenericTypeList(p: LuauParserState, withDefaultValues: boolean): [AstGenericType[], AstGenericTypePack[]] {
  const names: AstGenericType[] = [];
  const namePacks: AstGenericTypePack[] = [];
  if (!p.is("<")) return [names, namePacks];
  const begin = p.current();
  p.next();
  let seenPack = false;
  let seenDefault = false;
  for (;;) {
    const nameLocation = p.current().location;
    const name = parseName(p).name;
    if (p.is("...") || seenPack) {
      seenPack = true;
      if (!p.is("...")) p.report(p.current().location, "Generic types come before generic type packs");
      else p.next();
      if (withDefaultValues && p.is("=")) {
        seenDefault = true;
        p.next();
        if (shouldParseTypePack(p)) {
          namePacks.push(new AstGenericTypePack(nameLocation, name, parseTypePack(p)));
        } else {
          const { type, typePack } = parseSimpleTypeOrPack(p);
          if (type) p.report(type.location, "Expected type pack after '=', got type");
          namePacks.push(new AstGenericTypePack(nameLocation, name, typePack));
        }
      } else {
        if (seenDefault) p.report(p.current().location, "Expected default type pack after type pack name");
        namePacks.push(new AstGenericTypePack(nameLocation, name, undefined));
      }
    } else if (withDefaultValues && p.is("=")) {
      seenDefault = true;
      p.next();
      names.push(new AstGenericType(nameLocation, name, parseType(p)));
    } else {
      if (seenDefault) p.report(p.current().location, "Expected default type after type name");
      names.push(new AstGenericType(nameLocation, name, undefined));
    }
    if (p.is(",")) {
      p.next();
      if (p.is(">")) {
        p.report(p.current().location, "Expected type after ',' but got '>' instead");
        break;
      }
    } else break;
  }
  p.expectMatchAndConsume(">", begin);
  return [names, namePacks];
}

export function parseTypeParams(p: LuauParserState): AstTypeOrPack[] {
  const reportsBefore = p.reports;
  const parameters: AstTypeOrPack[] = [];
  if (!p.is("<")) return parameters;
  const begin = p.current();
  p.next();
  for (;;) {
    if (shouldParseTypePack(p)) {
      parameters.push({ typePack: parseTypePack(p) });
    } else if (p.is("(")) {
      const typeBegin = p.current().location;
      const { type, typePack } = parseSimpleType(p, true);
      if (typePack) {
        if (typePack instanceof AstTypePackExplicit && typePack.typeList.tailType === undefined && typePack.typeList.types.length === 1 && isTypeFollow(p)) {
          const parenthesized = typePack.typeList.types[0]!;
          parameters.push({ type: parseTypeSuffix(p, new AstTypeGroup(parenthesized.location, parenthesized), typeBegin) });
        } else {
          parameters.push({ typePack });
        }
      } else {
        parameters.push({ type: parseTypeSuffix(p, type, typeBegin) });
      }
    } else if (p.is(">") && parameters.length === 0) {
      break;
    } else {
      parameters.push({ type: parseType(p) });
    }
    if (p.is(",")) p.next();
    else break;
  }
  p.expectMatchAndConsume(">", begin, false, p.reports === reportsBefore ? "type" : undefined);
  return parameters;
}
