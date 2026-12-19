import {
  AstAttr,
  AstExpr,
  AstExprCall,
  AstExprError,
  AstExprGlobal,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprLocal,
  AstExprSparkdownConditionalAlternator,
  AstExprSparkdownSequentialAlternator,
  AstLocal,
  AstStat,
  AstStatAssign,
  AstStatBlock,
  AstStatBreak,
  AstStatCompoundAssign,
  AstStatContinue,
  AstStatExpr,
  AstStatFor,
  AstStatForIn,
  AstStatFunction,
  AstStatIf,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatRepeat,
  AstStatReturn,
  AstStatSparkdownChoose,
  AstStatSparkdownExplicit,
  AstStatSparkdownStore,
  AstStatTypeAlias,
  AstStatTypeFunction,
  AstStatWhile,
  BinaryOp,
} from "../luau/Ast";
import { Location, Position } from "../luau/Location";
import type { LuauParserState } from "./LuauParserState";
import { LuauTokenizer } from "./LuauTokenizer";
import {
  appendAll,
  describe,
  isEnoughValues,
  LineIndex,
  returnSuffixSpan,
  sparkdownExpression,
  UnitLineIndex,
} from "./luauLexUtils";
import {
  COMPOUND_OPS,
  ERROR_NAME,
  type Binding,
  type OpenBlock,
  type Token,
} from "./luauReadTypes";
import {
  parseAttributes,
  parseBinding,
  parseBindingList,
  parseExpr,
  parseExprList,
  parseFunctionBody,
  parseName,
  parseNameExpr,
  parseNameOpt,
  parsePrimaryExpr,
  parseValue,
} from "./readLuauExpressions";
import { parseGenericTypeList, parseType } from "./readLuauTypes";

export function readsAsParameterList(p: LuauParserState): boolean {
  const open = p.current();
  if (!p.is("(")) return false;
  p.next();
  if (!p.is(")")) parseBindingList(p, [], true);
  p.expectMatchAndConsume(")", open);
  return p.errors.length === 0 && p.current().kind === "eof";
}

export function parseChunk(p: LuauParserState): AstStatBlock {
  const result = parseBlock(p);
  while (p.current().kind !== "eof") {
    p.report(p.rejected().location, `Expected <eof>, got ${describe(p.current())}`);
    p.pastChunkEnd = p.current().location;
    p.next();
    const rest = parseBlock(p);
    appendAll(result.body, rest.body);
  }
  return result;
}

export function parseBlock(p: LuauParserState, begin?: Token, closer = "end"): AstStatBlock {
  const localsBegin = p.saveLocals();
  const result = parseBlockNoScope(p, begin, closer);
  p.restoreLocals(localsBegin);
  return result;
}

function consumeOptionalSemicolon(p: LuauParserState, stat: AstStat): boolean {
  if (!p.is(";")) return false;
  p.next();
  stat.hasSemicolon = true;
  stat.location = new Location(stat.location.begin, p.previousLocation().end);
  if (stat instanceof AstStatSparkdownExplicit) {
    stat.statement.hasSemicolon = true;
    stat.statement.location = new Location(stat.statement.location.begin, p.previousLocation().end);
  }
  return true;
}

function checkTrailingAfterLuauFinalStat(
  p: LuauParserState,
  block: OpenBlock,
  begin: Token,
  closer: string,
): boolean {
  let repeatCondition = false;
  while (p.current().kind === "break" && !p.current().story) p.next();
  const following = p.pos;
  if (p.current().kind === "mark") p.next();
  const index = p.writtenOpener(begin) ? p.luauBlockFrom(p.blocks.length - 1) : p.blocks.length - 1;
  if (!p.blockFollow(p.current()) && index < 0) {
    p.stopAtChunkEnd();
  } else if (!p.blockFollow(p.current())) {
    const luauBlock = p.blocks[index]!;
    const luauBegin = luauBlock.begin!;
    const luauCloser = luauBlock === block ? closer : luauBegin.text === "repeat" ? "until" : "end";
    p.expectMatchAndConsumeFail(luauCloser, luauBegin, p.endMismatchSuggestion(luauBegin), "statement");
    let after = p.pos + 1;
    while (p.tokens[after]?.kind === "break" && !p.tokens[after]!.story) after++;
    const next = p.tokens[after] ?? p.eof;
    if (!p.is(luauCloser, next)) {
      luauBlock.ended = true;
      repeatCondition = luauCloser === "until" && p.pos === following;
    } else {
      if (luauBlock !== block) luauBlock.ended = true;
      p.luauClosed.add(next);
    }
  }
  p.pos = following;
  return repeatCondition;
}

function checkStoryReturnSuffix(
  p: LuauParserState,
  returned: AstStatReturn,
  begin: Token | undefined,
  closer: string,
): void {
  const line = p.ctx.index instanceof UnitLineIndex ? p.ctx.index.lines[returned.location.end.line]! : returned.location.end.line;
  const from = p.ctx.index.starts[line]! + returned.location.end.column;
  const { to, unfinished } = returnSuffixSpan(p.ctx.text, p.ctx.index, from);
  p.recordSourceDependency(from, to);
  const tokenizer = new LuauTokenizer(p.ctx.text, p.ctx.index as LineIndex);
  tokenizer.lex(from, to);
  if (unfinished !== undefined) tokenizer.push("unfinishedComment", unfinished, to);
  const follower = tokenizer.tokens[!returned.hasSemicolon && tokenizer.tokens[0]?.text === ";" ? 1 : 0];
  const nested = begin && begin.from < begin.to;
  const closes =
    nested &&
    follower &&
    (p.is(closer, follower) || (begin.text === "then" && (p.is("else", follower) || p.is("elseif", follower))));
  if (follower && follower.kind !== "eof" && !closes) {
    p.withTokens([follower], follower.location, () => {
      if (nested) p.expectMatchAndConsumeFail(closer, begin, "", "statement");
      else p.report(follower.location, `Expected <eof>, got ${describe(follower)}`, "statement");
    });
    if (!nested) while (p.current().kind !== "eof" && p.current().from < to) p.next();
  }
}

interface BlockLoopState {
  followerLine: number | undefined;
  unreadErrors: boolean;
  repeatCondition: boolean;
}

function checkFinalStatementTrailing(
  p: LuauParserState,
  stat: AstStat,
  start: Token,
  reportsBefore: number,
  block: OpenBlock,
  begin: Token | undefined,
  closer: string,
): boolean {
  const returned = stat instanceof AstStatSparkdownExplicit ? stat.statement : stat;
  const isFinal = returned instanceof AstStatReturn || returned instanceof AstStatBreak || returned instanceof AstStatContinue;
  if (begin && isFinal && p.currentFunction().luau) {
    return checkTrailingAfterLuauFinalStat(p, block, begin, closer);
  }
  if (
    returned instanceof AstStatReturn &&
    p.reports === reportsBefore &&
    (stat instanceof AstStatSparkdownExplicit || start.authoredIsland !== undefined)
  ) {
    checkStoryReturnSuffix(p, returned, begin, closer);
  }
  return false;
}

function parseBlockStatementStep(
  p: LuauParserState,
  block: OpenBlock,
  begin: Token | undefined,
  closer: string,
  record: boolean,
  body: AstStat[],
  state: BlockLoopState,
): void {
  const oldRecursionCount = p.recursionCounter;
  p.incrementRecursionCounter("block");
  const first = p.pos;
  const start = p.current();
  const reportsBefore = p.reports;
  const errorsBefore = p.errors.length;
  p.statementSpans.push([]);
  const outerFollowerStart = p.followerStart;
  const outerErrorBegin = p.statementErrorBegin;
  const outerStatement = p.statementState;
  p.followerStart = state.followerLine === start.location.begin.line ? start.location.begin : undefined;
  const unreadRecovery = state.unreadErrors && p.followerStart !== undefined;
  p.statementErrorBegin = undefined;
  p.statementState = { begin: start.location.begin, hasError: false, startsAtError: false };
  let stat: AstStat;
  if (state.repeatCondition) {
    state.repeatCondition = false;
    const condition = parseExpr(p);
    stat = new AstStatExpr(condition.location, condition);
  } else {
    stat = parseStat(p);
  }
  const inRecovery = p.followerStart !== undefined || p.statementState?.startsAtError === true;
  p.followerStart = outerFollowerStart;
  p.statementErrorBegin = outerErrorBegin;
  p.statementState = outerStatement;
  p.recursionCounter = oldRecursionCount;
  let stoppedAtError = p.reports > reportsBefore && p.standsAtError();
  const errorLine = p.errorLine;
  const semicolon = consumeOptionalSemicolon(p, stat);
  if (semicolon) stoppedAtError = false;
  if (p.pos === first) p.next();
  state.unreadErrors =
    p.markUnreadErrors({ tokens: p.tokens, first, end: p.pos, errorsFrom: errorsBefore, errorsTo: p.errors.length }, unreadRecovery) &&
    p.reports > reportsBefore;
  state.followerLine = stoppedAtError
    ? errorLine
    : inRecovery && !semicolon && p.tokens[p.pos - 1]?.text !== ";"
      ? p.previousLocation().end.line
      : undefined;
  body.push(stat);
  if (record) p.statements.push({ statement: stat, first, end: p.pos });
  state.repeatCondition = checkFinalStatementTrailing(p, stat, start, reportsBefore, block, begin, closer);
}

export function parseBlockNoScope(p: LuauParserState, begin?: Token, closer = "end"): AstStatBlock {
  const body: AstStat[] = [];
  const prevPosition = p.previousLocation().end;
  p.blockDepth++;
  const block: OpenBlock = { begin, ended: false };
  p.blocks.push(block);
  const record = p.blockDepth === p.recordDepth;
  const inherited = new Set(p.abandonedClosers);
  const state: BlockLoopState = {
    followerLine: p.reports > 0 && p.standsAtError() ? p.errorLine : p.followerStart?.line,
    unreadErrors: false,
    repeatCondition: false,
  };
  while (!p.blockFollow(p.current()) && !p.endsIslandBlock(begin)) {
    if (p.current().kind === "break") {
      p.next();
      continue;
    }
    parseBlockStatementStep(p, block, begin, closer, record, body, state);
  }
  p.blocks.pop();
  p.closedBlock = block;
  p.blockDepth--;
  for (let i = p.abandonedClosers.length - 1; i >= 0; i--) {
    if (!inherited.has(p.abandonedClosers[i]!)) p.abandonedClosers.splice(i, 1);
  }
  return new AstStatBlock(new Location(prevPosition, p.current().location.begin), body);
}

function parseKeywordStat(p: LuauParserState, token: Token): AstStat | undefined {
  switch (token.text) {
    case "if":
      return parseIf(p);
    case "while":
      return parseWhile(p);
    case "do":
      return parseDo(p);
    case "for":
      return parseFor(p);
    case "repeat":
      return parseRepeat(p);
    case "function":
      return parseFunctionStat(p, []);
    case "local":
      return parseLocal(p, token.location, [], false);
    case "return":
      return parseReturn(p);
    case "break":
      return parseBreak(p);
    default:
      return undefined;
  }
}

function parseSpecialStat(p: LuauParserState, token: Token): AstStat | undefined {
  if (token.kind === "keyword") return parseKeywordStat(p, token);
  if (p.isAttribute()) return parseAttributeStat(p);
  if (token.kind === "mark") return parseExplicit(p);
  if (token.kind === "store") {
    if (!token.luauCodeStore || p.isName(p.lookahead()) || p.is("function", p.lookahead())) return parseStore(p);
    p.tokens[p.pos] = { ...token, kind: "name" };
    return undefined;
  }
  if (token.kind === "choose") return parseChoose(p);
  if (token.kind === "sparkdown" && token.node) {
    const alternator = sparkdownExpression(token, p.visibleLocals());
    if (alternator instanceof AstExprSparkdownSequentialAlternator || alternator instanceof AstExprSparkdownConditionalAlternator) {
      p.next();
      return new AstStatExpr(alternator.location, alternator);
    }
  }
  return undefined;
}

function parseContextualIdentStat(p: LuauParserState, expr: AstExpr): AstStat | undefined {
  const ident = expr instanceof AstExprGlobal ? expr.name : expr instanceof AstExprLocal ? expr.local.name : undefined;
  if (ident === "type") return parseTypeAlias(p, expr.location, false);
  if (ident === "export") {
    const current = p.current();
    if (p.is("local") || p.is("function") || (p.isName() && current.text === "const")) return parseExportValue(p, expr.location, []);
    if (p.isName() && current.text === "type") {
      p.next();
      return parseTypeAlias(p, expr.location, true);
    }
  }
  if (ident === "continue") return parseContinue(p, expr.location);
  if (ident === "const") return parseLocal(p, expr.location, [], true);
  return undefined;
}

export function parseStat(p: LuauParserState): AstStat {
  const token = p.current();
  const special = parseSpecialStat(p, token);
  if (special) return special;

  const start = token.location;
  const expr = parsePrimaryExpr(p, true);

  if (expr instanceof AstExprCall) return new AstStatExpr(expr.location, expr);
  if (p.is(",") || p.is("=")) return parseAssignment(p, expr);

  const compound = p.current().kind === "symbol" ? COMPOUND_OPS.get(p.current().text) : undefined;
  if (compound !== undefined) return parseCompoundAssignment(p, expr, compound);

  const contextual = parseContextualIdentStat(p, expr);
  if (contextual) return contextual;

  if (start.equals(p.current().location)) {
    const closer = p.is("{") ? "}" : p.is("[") ? "]" : undefined;
    if (closer) p.abandonedClosers.push({ text: closer });
    p.skippedPos = p.pos;
    p.next();
  }
  const incomplete = p.reportStatError(expr.location, [expr], [], "Incomplete statement: expected assignment or a function call", "statement");
  p.errorPos = p.pos;
  return incomplete;
}

function parseExplicit(p: LuauParserState): AstStat {
  const mark = p.current().location;
  p.next();
  if (p.blockFollow(p.current())) {
    return p.reportStatError(mark, [], [], `Expected a statement after '&', got ${describe(p.rejected())}`);
  }
  const statement = parseStat(p);
  return new AstStatSparkdownExplicit(Location.span(mark, statement.location), statement, mark);
}

function parseStore(p: LuauParserState): AstStat {
  const start = p.current().location;
  p.next();
  if (p.is("function")) {
    const stat = parseFunctionStat(p, []) as AstStatFunction;
    return new AstStatFunction(Location.span(start, stat.location), stat.name, stat.func);
  }
  const names: Binding[] = [];
  let equalsSignLocation: Location | undefined;
  const values: AstExpr[] = [];
  p.sparkdownDepth++;
  try {
    parseBindingList(p, names);
    if (p.is("=")) {
      equalsSignLocation = p.current().location;
      p.next();
      parseExprList(p, values);
    }
  } finally {
    p.sparkdownDepth--;
  }
  const vars = names.map((b) => new AstExprGlobal(b.name.location, b.name.name));
  const end = values.length === 0 ? p.previousLocation() : values[values.length - 1]!.location;
  return new AstStatSparkdownStore(Location.span(start, end), vars, names.map((b) => b.annotation), values, equalsSignLocation);
}

function parseChoose(p: LuauParserState): AstStat {
  const begin = p.current();
  p.next();
  const body = parseBlockNoScope(p);
  let gather: AstStatBlock | undefined;
  let match = begin;
  if (p.current().kind === "chooseThen") {
    match = p.current();
    p.next();
    gather = parseBlockNoScope(p);
  }
  const end = p.current().location;
  if (p.current().kind === "chooseEnd") p.next();
  else p.expectMatchAndConsumeFail("end", match);
  return new AstStatSparkdownChoose(Location.span(begin.location, end), body, gather);
}

function parseAttributeStat(p: LuauParserState): AstStat {
  const startLocation = p.current().location;
  const attributes = parseAttributes(p);
  const start = attributes[0]?.location ?? startLocation;
  if (p.is("function")) return parseFunctionStat(p, attributes);
  if (p.is("local")) return parseLocal(p, start, attributes, false);
  if (p.isName() && p.current().text === "export") {
    p.next();
    return parseExportValue(p, start, attributes);
  }
  if (p.isName() && p.current().text === "const") {
    p.next();
    return parseLocal(p, start, attributes, true);
  }
  return p.reportStatError(
    p.rejected().location,
    [],
    [],
    `Expected 'function', 'local function', 'const function', 'declare function' or a function type declaration after attribute, but got ${describe(p.current())} instead`,
    "attribute",
  );
}

function parseExportValue(p: LuauParserState, start: Location, attributes: AstAttr[]): AstStat {
  if (p.functionStack.length !== 1 || p.recursionCounter !== 1) p.report(start, "'export' may only be applied to top-level statements");
  if (p.hasModuleReturn) p.report(start, "Exporting values is not compatible with top-level return (export/return conflict)");
  const checkDuplicateExport = (name: string, location: Location): boolean => {
    if (p.declaredExportBindings.has(name)) return false;
    p.declaredExportBindings.set(name, location);
    return true;
  };
  const exportLocalStat = (stat: AstStat, keywordLocation: Location): AstStat => {
    if (stat instanceof AstStatLocal) {
      stat.isExported = true;
      for (const local of stat.vars) {
        if (!checkDuplicateExport(local.name, local.location)) {
          p.report(local.location, `Duplicate exported identifier '${local.name}'`);
          continue;
        }
        local.isExported = true;
      }
      stat.keywordLocation = keywordLocation;
    }
    return stat;
  };
  if (attributes.length !== 0 && !p.is("function")) {
    p.report(p.rejected().location, `Expected 'function' after export declaration with attribute, but got ${describe(p.current())} instead`, "attribute");
  }
  if (p.is("local")) {
    const keywordLocation = p.current().location;
    if (p.is("function", p.lookahead())) {
      p.report(start, "'export' must be followed by an identifier or 'function'; try removing 'local'");
      return parseLocal(p, start, [], true);
    }
    return exportLocalStat(parseLocal(p, start, [], false), keywordLocation);
  }
  if (p.is("function")) {
    const funcStat = parseLocal(p, start, attributes, true);
    if (!(funcStat instanceof AstStatLocalFunction)) return funcStat;
    if (!checkDuplicateExport(funcStat.name.name, funcStat.name.location)) p.report(funcStat.name.location, `Duplicate exported identifier '${funcStat.name.name}'`);
    funcStat.name.isExported = true;
    funcStat.name.isConst = true;
    return funcStat;
  }
  if (p.isName() && p.current().text === "const") {
    const keywordLocation = p.current().location;
    p.next();
    if (p.is("function")) {
      p.report(start, "'export' must be followed by an identifier or 'function'");
      return parseLocal(p, start, [], true);
    }
    return exportLocalStat(parseLocal(p, start, [], true), keywordLocation);
  }
  return p.reportStatError(start, [], [], "'export' must be followed by an identifier or 'function'");
}

function parseIf(p: LuauParserState): AstStat {
  const start = p.current().location;
  p.next();
  const cond = parseExpr(p);
  const matchThen = p.current();
  let thenLocation: Location | undefined;
  if (p.expectAndConsume("then", "if statement")) thenLocation = matchThen.location;
  const thenbody = parseBlock(p, matchThen);

  let elsebody: AstStat | undefined;
  let end = start;
  let elseLocation: Location | undefined;
  if (p.is("elseif")) {
    p.closeWrittenBlock(p.closedBlockOf(matchThen));
    thenbody.hasEnd = true;
    const oldRecursionCount = p.recursionCounter;
    p.incrementRecursionCounter("elseif");
    elseLocation = p.current().location;
    elsebody = parseIf(p);
    end = elsebody.location;
    p.recursionCounter = oldRecursionCount;
  } else {
    let matchThenElse = matchThen;
    if (p.is("else")) {
      p.closeWrittenBlock(p.closedBlockOf(matchThen));
      thenbody.hasEnd = true;
      elseLocation = p.current().location;
      matchThenElse = p.current();
      p.next();
      const elseBlock = parseBlock(p, matchThenElse);
      elseBlock.location = new Location(matchThenElse.location.end, elseBlock.location.end);
      elsebody = elseBlock;
    }
    end = p.current().location;
    const hasEnd = p.expectMatchEndAndConsume("end", matchThenElse);
    if (elsebody instanceof AstStatBlock) elsebody.hasEnd = hasEnd;
    else thenbody.hasEnd = hasEnd;
  }
  return new AstStatIf(Location.span(start, end), cond, thenbody, elsebody, thenLocation, elseLocation);
}

function parseWhile(p: LuauParserState): AstStat {
  const start = p.current().location;
  p.next();
  const cond = parseExpr(p);
  const matchDo = p.current();
  const hasDo = p.expectAndConsume("do", "while loop");
  p.currentFunction().loopDepth++;
  const body = parseBlock(p, matchDo);
  p.currentFunction().loopDepth--;
  const end = p.current().location;
  body.hasEnd = p.expectMatchEndAndConsume("end", matchDo);
  return new AstStatWhile(Location.span(start, end), cond, body, hasDo, matchDo.location);
}

function parseRepeat(p: LuauParserState): AstStat {
  const start = p.current().location;
  const matchRepeat = p.current();
  p.next();
  const localsBegin = p.saveLocals();
  p.currentFunction().loopDepth++;
  const body = parseBlockNoScope(p, matchRepeat, "until");
  p.currentFunction().loopDepth--;
  const shifted = p.closedBlockOf(matchRepeat)?.ended === true;
  body.hasEnd = p.expectMatchEndAndConsume("until", matchRepeat);
  const cond =
    !body.hasEnd && (shifted || (p.previousLocation().end.equals(p.current().location.begin) && p.tokens[p.pos - 1]?.kind === "unfinishedComment"))
      ? new AstExprError(p.current().location, [], p.errors.length - 1)
      : parseExpr(p);
  p.restoreLocals(localsBegin);
  return new AstStatRepeat(Location.span(start, cond.location), cond, body);
}

function parseDo(p: LuauParserState): AstStat {
  const start = p.current().location;
  const matchDo = p.current();
  p.next();
  const body = parseBlock(p, matchDo);
  body.location = new Location(start.begin, body.location.end);
  const endLocation = p.current().location;
  body.hasEnd = p.expectMatchEndAndConsume("end", matchDo);
  if (body.hasEnd) body.location = new Location(body.location.begin, endLocation.end);
  return body;
}

function parseBreak(p: LuauParserState): AstStat {
  const start = p.current().location;
  p.next();
  if (p.currentFunction().loopDepth === 0) return p.reportStatError(start, [], [new AstStatBreak(start)], "break statement must be inside a loop");
  return new AstStatBreak(start);
}

function parseContinue(p: LuauParserState, start: Location): AstStat {
  if (p.currentFunction().loopDepth === 0) {
    return p.reportStatError(start, [], [new AstStatContinue(start)], "continue statement must be inside a loop");
  }
  return new AstStatContinue(start);
}

function parseFor(p: LuauParserState): AstStat {
  const start = p.current().location;
  p.next();
  const varname = parseBinding(p);
  if (p.is("=")) {
    p.next();
    const from = parseExpr(p);
    p.expectAndConsume(",", "index range");
    const to = parseExpr(p);
    let step: AstExpr | undefined;
    if (p.is(",")) {
      p.next();
      step = parseExpr(p);
    }
    const matchDo = p.current();
    const hasDo = p.expectAndConsume("do", "for loop");
    const localsBegin = p.saveLocals();
    p.currentFunction().loopDepth++;
    const variable = p.pushLocal(varname);
    const body = parseBlock(p, matchDo);
    p.currentFunction().loopDepth--;
    p.restoreLocals(localsBegin);
    const end = p.current().location;
    body.hasEnd = p.expectMatchEndAndConsume("end", matchDo);
    return new AstStatFor(Location.span(start, end), variable, from, to, step, body, hasDo, matchDo.location);
  }
  const names: Binding[] = [varname];
  if (p.is(",")) {
    p.next();
    parseBindingList(p, names);
  }
  const inLocation = p.current().location;
  const hasIn = p.expectAndConsume("in", "for loop");
  const values: AstExpr[] = [];
  parseExprList(p, values);
  const matchDo = p.current();
  const hasDo = p.expectAndConsume("do", "for loop");
  const localsBegin = p.saveLocals();
  p.currentFunction().loopDepth++;
  const vars = names.map((name) => p.pushLocal(name));
  const body = parseBlock(p, matchDo);
  p.currentFunction().loopDepth--;
  p.restoreLocals(localsBegin);
  const end = p.current().location;
  body.hasEnd = p.expectMatchEndAndConsume("end", matchDo);
  return new AstStatForIn(Location.span(start, end), vars, values, body, hasIn, inLocation, hasDo, matchDo.location);
}

function parseFunctionName(p: LuauParserState, out: { hasself: boolean; debugname: string }): AstExpr {
  if (p.isName()) out.debugname = p.current().text;
  let expr = parseNameExpr(p, "function name", p.is("(") ? "statement" : undefined);
  const oldRecursionCount = p.recursionCounter;
  while (p.is(".")) {
    const opPosition = p.current().location.begin;
    p.next();
    const name = parseName(p, "field name", "expression");
    out.debugname = name.name;
    expr = new AstExprIndexName(Location.span(expr.location, name.location), expr, name.name, name.location, opPosition, ".");
    p.incrementRecursionCounter("function name");
  }
  p.recursionCounter = oldRecursionCount;
  if (p.is(":")) {
    const opPosition = p.current().location.begin;
    p.next();
    const name = parseName(p, "method name", "expression");
    out.debugname = name.name;
    expr = new AstExprIndexName(Location.span(expr.location, name.location), expr, name.name, name.location, opPosition, ":");
    out.hasself = true;
  }
  return expr;
}

function isExprLValue(expr: AstExpr): boolean {
  return (expr instanceof AstExprLocal && !expr.local.isConst) || expr instanceof AstExprGlobal || expr instanceof AstExprIndexExpr || expr instanceof AstExprIndexName;
}

function isLuauConst(p: LuauParserState, local: AstLocal): boolean {
  return local.functionDepth >= p.storyFunctions;
}

function reportLValueError(p: LuauParserState, expr: AstExpr): AstExprError {
  if (expr instanceof AstExprLocal && expr.local.isConst) {
    return p.reportExprError(
      expr.location,
      [expr],
      `Variable '${expr.local.name}' is constant and may not be reassigned`,
      isLuauConst(p, expr.local) ? "statement" : undefined,
    );
  }
  return p.reportExprError(expr.location, [expr], "Assigned expression must be a variable or a field", "expression");
}

function parseFunctionStat(p: LuauParserState, attributes: AstAttr[]): AstStat {
  const start = attributes[0]?.location ?? p.current().location;
  const matchFunction = p.current();
  p.next();
  const name = { hasself: false, debugname: "" };
  let expr = parseFunctionName(p, name);
  if (!isExprLValue(expr)) expr = reportLValueError(p, expr);
  const body = parseFunctionBody(p, name.hasself, matchFunction, name.debugname, undefined, attributes)[0];
  return new AstStatFunction(Location.span(start, body.location), expr, body);
}

function parseLocal(p: LuauParserState, start: Location, attributes: AstAttr[], isConst: boolean): AstStat {
  if (!isConst) p.next();
  if (p.is("function")) {
    let matchFunction = p.current();
    p.next();
    if (matchFunction.location.begin.line === start.begin.line) {
      matchFunction = { ...matchFunction, location: new Location(new Position(matchFunction.location.begin.line, start.begin.column), matchFunction.location.end) };
    }
    const name = parseName(p, "variable name", p.is(":") ? "annotation" : undefined);
    const [body, variable] = parseFunctionBody(p, false, matchFunction, name.name, name, attributes, isConst);
    return new AstStatLocalFunction(new Location(start.begin, body.location.end), variable!, body, isConst);
  }
  if (attributes.length !== 0) {
    return p.reportStatError(p.rejected().location, [], [], `Expected 'function' after local declaration with attribute, but got ${describe(p.current())} instead`, "attribute");
  }
  const names: Binding[] = [];
  parseBindingList(p, names, false, isConst, true);
  const values: AstExpr[] = [];
  let equalsSignLocation: Location | undefined;
  if (p.is("=")) {
    equalsSignLocation = p.current().location;
    p.next();
    parseExprList(p, values, true);
  }
  const vars = names.map((name) => p.pushLocal(name));
  const end = values.length === 0 ? p.previousLocation() : values[values.length - 1]!.location;
  const node = new AstStatLocal(Location.span(start, end), vars, values, equalsSignLocation, isConst);
  if (isConst && !isEnoughValues(values, vars.length)) {
    p.report(node.location, "Missing initializer in const declaration", vars[0] && isLuauConst(p, vars[0]) ? "statement" : undefined);
    if (p.isAnnotationColon()) {
      p.errorPos = -1;
      if (p.statementState) p.statementState.startsAtError = false;
    }
  }
  return node;
}

function parseReturn(p: LuauParserState): AstStat {
  const start = p.current().location;
  p.next();
  const list: AstExpr[] = [];
  const outerReturn = p.returnFunction;
  p.returnFunction = p.currentFunction().luau ? p.currentFunction() : undefined;
  try {
    const storyEnd = p.current().kind === "break" && p.current().story;
    if (!storyEnd && !p.blockFollow(p.current()) && !p.is(";")) parseExprList(p, list);
  } finally {
    p.returnFunction = outerReturn;
  }
  const end = list.length === 0 ? start : list[list.length - 1]!.location;
  const node = new AstStatReturn(Location.span(start, end), list);
  let delimiter = p.is(";") ? p.current() : undefined;
  if (!delimiter && !p.currentFunction().luau) {
    const line = p.ctx.index instanceof UnitLineIndex ? p.ctx.index.lines[end.end.line]! : end.end.line;
    const from = p.ctx.index.starts[line]! + end.end.column;
    const tokenizer = new LuauTokenizer(p.ctx.text, p.ctx.index as LineIndex);
    tokenizer.lex(from, p.ctx.index.lineEnd(line));
    if (tokenizer.tokens[0]?.text === ";") delimiter = tokenizer.tokens[0];
  }
  if (delimiter) {
    node.hasSemicolon = true;
    node.location = new Location(node.location.begin, delimiter.location.end);
  }
  if (p.functionStack.length === 1) {
    if (p.declaredExportBindings.size !== 0) p.report(node.location, "Exporting values is not compatible with top-level return (export/return conflict)");
    p.hasModuleReturn = true;
  }
  return node;
}

function parseTypeAlias(p: LuauParserState, start: Location, exported: boolean): AstStat {
  if (p.is("function")) return parseTypeFunction(p, start, exported);
  let name = parseNameOpt(p, "type name");
  if (!name) name = { name: ERROR_NAME, location: p.current().location };
  const [generics, genericPacks] = parseGenericTypeList(p, true);
  p.expectAndConsume("=", "type alias");
  const type = parseType(p);
  return new AstStatTypeAlias(Location.span(start, type.location), name.name, name.location, generics, genericPacks, type, exported);
}

function parseTypeFunction(p: LuauParserState, start: Location, exported: boolean): AstStat {
  const matchFn = p.current();
  p.next();
  const errorsAtStart = p.errors.length;
  let fnName = parseNameOpt(p, "type function name");
  if (!fnName) fnName = { name: ERROR_NAME, location: p.current().location };
  const oldTypeFunctionDepth = p.typeFunctionDepth;
  p.typeFunctionDepth = p.functionStack.length;
  const body = parseFunctionBody(p, false, matchFn, fnName.name, undefined, [])[0];
  p.typeFunctionDepth = oldTypeFunctionDepth;
  const hasErrors = p.errors.length > errorsAtStart;
  return new AstStatTypeFunction(Location.span(start, body.location), fnName.name, fnName.location, body, exported, hasErrors);
}

function parseAssignment(p: LuauParserState, initial: AstExpr): AstStat {
  if (!isExprLValue(initial)) initial = reportLValueError(p, initial);
  const vars: AstExpr[] = [initial];
  while (p.is(",")) {
    p.next();
    let expr = parsePrimaryExpr(p, true);
    if (!isExprLValue(expr)) expr = reportLValueError(p, expr);
    vars.push(expr);
  }
  let danglingTarget = false;
  for (let target of vars) {
    while (target instanceof AstExprIndexName) {
      if (target.indexLocation.begin.line > target.opPosition.line) danglingTarget = true;
      target = target.expr;
    }
  }
  p.expectAndConsume("=", "assignment", danglingTarget || p.followerStart ? undefined : "statement");
  const values: AstExpr[] = [];
  parseExprList(p, values, true);
  return new AstStatAssign(Location.span(initial.location, values[values.length - 1]!.location), vars, values);
}

function parseCompoundAssignment(p: LuauParserState, initial: AstExpr, op: BinaryOp): AstStat {
  if (!isExprLValue(initial)) initial = reportLValueError(p, initial);
  p.next();
  const value = parseValue(p);
  return new AstStatCompoundAssign(Location.span(initial.location, value.location), op, initial, value);
}
