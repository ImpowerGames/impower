import { containerValueNodes } from "../../syntax/luauTreeHelpers";
import { type SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findExplicitChild, isExplicitRuleName } from "../../syntax/ruleNames";
import type { DebugMetadata } from "../../diagnostics/DebugMetadata";
import type { LuauSyntaxError } from "../../typecheck/bridge/readLuauAst";
import { ERROR_NAME, isAlternatorExpr } from "../../typecheck/bridge/readLuauAst";
import { BinaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/BinaryExpression";
import { CallValueExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/CallValueExpression";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { IndexExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/IndexExpression";
import { NullExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NullExpression";
import { NumberExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import { ObjectExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { PictureExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/PictureExpression";
import { SingleValueExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/SingleValueExpression";
import {
  StashAndRereadExpression,
  StashedTempReadExpression,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StashAndRereadExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import {
  TernaryExpression,
  type TernaryBranch,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/TernaryExpression";
import { UnaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/UnaryExpression";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { DivertTarget } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/DivertTarget";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import { LibraryConstant } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/LibraryConstant";
import { lookupStdLibConstant } from "../../../program/stdlib/stdLibConstants";
import { makeSource } from "../weave/debugMetadata";
import {
  builtinMethodNative,
  isStdLibNamespaceName,
  lookupGlobalStdLibBuiltin,
} from "../../../program/stdlib/StdLibSignatures";
import {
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
  AstExprInterpString,
  AstExprLocal,
  AstExprSparkdownCallShorthand,
  AstExprSparkdownDivertTarget,
  AstExprSparkdownInterpString,
  AstExprSparkdownNew,
  AstExprSparkdownPicture,
  AstExprSparkdownRegex,
  AstExprSparkdownStoryText,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstExprVarargs,
  QuoteStyle,
  binaryOpToString,
  unaryOpToString,
  type AstLocal,
} from "../../typecheck/luau/Ast";
import type { Location } from "../../typecheck/luau/Location";
import GRAMMAR_DEFINITION from "../../../../language/sparkdown.language-grammar.json";
import { type SparkdownNodeName } from "../../types/documentTypes";
import { nodeNameSet } from "../../syntax/ruleNames";
import type { LowerContext } from "../context";
import { buildDebugMetadata, placeReports, stampDebugMetadata } from "../weave/debugMetadata";
import { syntheticId } from "../luau/functionBindings";
import type { BindingPaths } from "../../typecheck/bridge/readLuauAst";
import { VARARGS_LOCAL_NAME } from "../../../program/ProgramSymbols";
import { lowerDivertPath } from "../weave/diverts";
import {
  enclosingNode,
  errorMessage,
  mapStdLibCallToBuiltin,
  offsetAt,
  rangeOf,
  readExpressionAst,
  type LuauSource,
} from "../luau/luauAst";
import { reportValueInVain } from "../luau/lineContinuation";
import { listsLocal, placedAt } from "../luau/bodyLocalReads";
import { astIdentifier, pathNames, readIdentifier, readIdentifiers, type PathName } from "./pathNames";
import { readsOwnLocal } from "../luau/statementReading";
import {
  pathsHidingStdLib,
  makeGlobalFunctionCall,
  resolveCallableBinding,
} from "./bindings";
import { lowerFunctionExpression, reportReadingErrors, type ReadingErrorScope } from "./lowerFunction";
import { lowerTable } from "./lowerTable";
import { lowerAlternatorValue, soleLocalAlternators } from "../display/alternators";
import { numberLiteralValue } from "../../syntax/literals";
import { lowerStoryText } from "./lowerStoryText";
import {
  luauEscapedBytes,
  stringLiteralBytes,
  stripQuotes,
} from "../../syntax/literals";
import { latin1Bytes } from "../../../program/luauBytes";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { validateStdLibDeprecation } from "../luau/libraryDeprecations";
import diagnostics from "./lowerExpression.diagnostics.ts";

const FUNCTION_CALL_SHORTHAND_NODE_LIST: SparkdownNodeName[] = [
  "LuauFunctionCallShorthand",
  "LuauDoubleQuotedFunctionCallShorthand",
  "LuauBacktickFunctionCallShorthand",
];
export const FUNCTION_CALL_SHORTHAND_NODES = nodeNameSet(
  FUNCTION_CALL_SHORTHAND_NODE_LIST,
);

function closingTokenOf(parent: SyntaxNode): number | undefined {
  const close = parent.getChild(`${parent.name}_end`);
  return close && close.from < close.to ? close.from : undefined;
}

export function lowerExpressionFromContainer(
  parent: SyntaxNode,
  ctx: LowerContext,
  scope: ReadingErrorScope | null = "string",
): Expression | null {
  if (scope === "expression" && inlineIfOf(parent)) {
    reportInlineIfReading(parent, ctx);
    scope = null;
  }
  const end = scope === "expression" ? closingTokenOf(parent) : undefined;
  const nodes = containerValueNodes(parent);
  if (FUNCTION_CALL_SHORTHAND_NODES.has(parent.name)) {
    const call = lowerExpressionFromNodes(nodes, ctx, scope, end, withoutCasts);
    return outsideStatements(ctx, () => coerceFunctionCallShorthand(call, parent, ctx));
  }
  return lowerExpressionFromNodes(nodes, ctx, scope, end);
}

const IF_CLAUSE_TRIVIA = new Set(["ExtraWhitespace", "Whitespace", "OptionalWhitespace", "RequiredWhitespace", "Newline"]);

export function ifClauseValueNodes(clause: SyntaxNode): SyntaxNode[] {
  const body: SyntaxNode[] = [];
  const content = findExplicitChild(clause, `${clause.name}_content`) ?? clause;
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (child.name === "LuauThenNextLineArm") {
      body.push(...ifClauseValueNodes(child));
    } else if (
      !isExplicitRuleName(child.name, "LuauThenOperator") &&
      !isExplicitRuleName(child.name, "LuauElseOperator") &&
      !IF_CLAUSE_TRIVIA.has(child.name)
    ) {
      body.push(child);
    }
  }
  return body;
}

function inlineIfOf(brace: SyntaxNode): SyntaxNode | null {
  if (FUNCTION_CALL_SHORTHAND_NODES.has(brace.name)) return null;
  const content = findExplicitChild(brace, `${brace.name}_content`) ?? brace;
  const ifExpr = findExplicitChild(content, "LuauTernaryExpression");
  return ifExpr && getDescendent("LuauTernaryExpressionCondition_content", ifExpr) ? ifExpr : null;
}

export function reportInlineIfReading(brace: SyntaxNode, ctx: LowerContext): void {
  const ifExpr = inlineIfOf(brace);
  const nodes = containerValueNodes(brace);
  if (!ifExpr || nodes.length === 0) return;
  const end = closingTokenOf(brace);
  const reading = readExpressionAst(nodes, ctx, end);
  if (!reading) return;
  let errors = reading.source.errors;
  const ifContent = findExplicitChild(ifExpr, `${ifExpr.name}_content`) ?? ifExpr;
  let lastClause: SyntaxNode | null = null;
  let hasElse = false;
  for (let child = ifContent.firstChild; child; child = child.nextSibling) {
    if (isExplicitRuleName(child.name, "LuauThenExpression")) lastClause = child;
    else if (isExplicitRuleName(child.name, "LuauElseExpression")) hasElse = true;
    else if (isExplicitRuleName(child.name, "LuauTernaryElseifClause")) lastClause = null;
  }
  const lastValue = lastClause ? ifClauseValueNodes(lastClause) : [];
  if (end !== undefined && !hasElse && lastValue.length > 0) {
    const atEnd = (error: LuauSyntaxError) => offsetAt(error.location.begin, ctx) === end;
    const own = readExpressionAst(lastValue, ctx, end)?.source.errors ?? [];
    errors = [...errors.filter((error) => !atEnd(error)), ...own.filter(atEnd)];
  }
  reportReadingErrors(errors, nodes[0]!, ctx, "expression");
}

export function lowerExpressionFromNodes(
  nodes: readonly SyntaxNode[],
  ctx: LowerContext,
  scope: ReadingErrorScope | null = "string",
  end?: number,
  lowered: (expr: AstExpr) => AstExpr = (expr) => expr,
): Expression | null {
  const reading = readExpressionAst(nodes, ctx, end);
  if (reading && scope) reportReadingErrors(reading.source.errors, nodes[0]!, ctx, scope);
  return reading ? outsideStatements(ctx, () => lowerExpression(lowered(reading.expr), reading.source, ctx)) : null;
}

export function outsideStatements<T>(ctx: LowerContext, lower: () => T): T {
  const outside = ctx.outsideStatements;
  ctx.outsideStatements = true;
  try {
    return lower();
  } finally {
    ctx.outsideStatements = outside;
  }
}

export function lowerExpression(
  expr: AstExpr,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  const lowered = lowerExpressionKind(expr, source, ctx);
  if (lowered && ctx.placesValues && lowered.canFail && !lowered.valueRange) {
    const range = rangeOf(expr.location, ctx);
    lowered.valueRange = buildDebugMetadata(range.from, range.to, ctx);
  }
  return lowered;
}

export function placingValues<T>(ctx: LowerContext, places: boolean, lower: () => T): T {
  const placed = ctx.placesValues;
  ctx.placesValues = places;
  try {
    return lower();
  } finally {
    ctx.placesValues = placed;
  }
}

export function placeRefusedValue(
  value: Expression,
  location: Location,
  errors: readonly LuauSyntaxError[],
  ctx: LowerContext,
): void {
  const written = rangeOf(location, ctx);
  const refused = errors
    .map((error) => rangeOf(error.location, ctx))
    .filter(({ from }) => from >= written.from);
  if (refused.length === 0) return;
  const to = Math.max(written.to, ...refused.map((range) => range.to));
  placeWhole(value, buildDebugMetadata(written.from, to, ctx));
}

export function placeWhole(value: Expression, range: DebugMetadata): void {
  dropValueRanges(value);
  value.valueRange = range;
}

export function errorsOnValue(
  location: Location,
  errors: readonly LuauSyntaxError[],
  ctx: LowerContext,
): readonly LuauSyntaxError[] {
  const { to } = rangeOf(location, ctx);
  return errors.filter((error) => {
    const { from } = rangeOf(error.location, ctx);
    return from <= to || (ctx.lineNumber(from) === ctx.lineNumber(to) && ctx.read(to, from).trim() === "");
  });
}

function dropValueRanges(object: ParsedObject): void {
  if (object instanceof Expression) object.valueRange = undefined;
  object.content.forEach(dropValueRanges);
}

function lowerExpressionKind(
  expr: AstExpr,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  const access = lowerAccessOrCallExpression(expr, source, ctx);
  if (access !== undefined) return access;
  const literal = lowerLiteralOrOperatorExpression(expr, source, ctx);
  if (literal !== undefined) return literal;
  return lowerSparkdownExpression(expr, source, ctx);
}

function lowerAccessOrCallExpression(
  expr: AstExpr,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null | undefined {
  if (expr instanceof AstExprGlobal || expr instanceof AstExprLocal) {
    return lowerNamePath(pathNames(expr)!, expr.location, ctx);
  }
  if (expr instanceof AstExprIndexName) {
    if (expr.index === ERROR_NAME) return lowerExpression(expr.expr, source, ctx);
    const names = pathNames(expr);
    if (names) return lowerNamePath(names, expr.location, ctx);
    const base = lowerChainBase(expr.expr, source, ctx);
    return base
      ? new IndexExpression(base, new StringExpression([new Text(expr.index)]))
      : null;
  }
  if (expr instanceof AstExprIndexExpr) {
    const base = lowerChainBase(expr.expr, source, ctx);
    const key = lowerExpression(expr.index, source, ctx);
    return base && key ? new IndexExpression(base, key) : null;
  }
  if (expr instanceof AstExprCall) return lowerCall(expr, source, ctx);
  if (expr instanceof AstExprGroup) {
    reportValueInVain(expr.expr, source, ctx);
    const inner = lowerExpression(expr.expr, source, ctx);
    return inner ? asOneValue(inner) : null;
  }
  if (expr instanceof AstExprTypeAssertion) {
    const inner = lowerExpression(expr.expr, source, ctx);
    return inner ? asOneValue(inner) : null;
  }
  if (expr instanceof AstExprInstantiate) {
    return lowerExpression(expr.expr, source, ctx);
  }
  return undefined;
}

function lowerLiteralOrOperatorExpression(
  expr: AstExpr,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null | undefined {
  if (expr instanceof AstExprBinary) {
    const left = lowerExpression(expr.left, source, ctx);
    if (!left) return null;
    const right = lowerExpression(expr.right, source, ctx);
    return right
      ? new BinaryExpression(left, right, binaryOpToString(expr.op))
      : left;
  }
  if (expr instanceof AstExprUnary) {
    const operand = lowerExpression(expr.expr, source, ctx);
    return operand
      ? UnaryExpression.WithInner(operand, unaryOpToString(expr.op))
      : null;
  }
  if (expr instanceof AstExprConstantNumber) return lowerNumber(expr, ctx);
  if (expr instanceof AstExprConstantString) return lowerString(expr, ctx);
  if (expr instanceof AstExprConstantBool) {
    return new NumberExpression(expr.value, "bool");
  }
  if (expr instanceof AstExprConstantNil) return new NullExpression();
  if (expr instanceof AstExprVarargs) {
    return new VariableReference([
      astIdentifier({ name: VARARGS_LOCAL_NAME, location: expr.location }, ctx),
    ]);
  }
  if (expr instanceof AstExprTable) return lowerTable(expr, source, ctx);
  if (expr instanceof AstExprFunction) {
    return placingValues(ctx, false, () => lowerFunctionExpression(expr, source, ctx));
  }
  if (expr instanceof AstExprIfElse) return lowerIfElse(expr, source, ctx);
  if (
    expr instanceof AstExprInterpString ||
    expr instanceof AstExprSparkdownInterpString
  ) {
    return lowerInterpolatedString(expr, source, ctx);
  }
  return undefined;
}

function lowerSparkdownExpression(
  expr: AstExpr,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  if (expr instanceof AstExprSparkdownDivertTarget) {
    return lowerDivertTargetLiteral(expr.source.node as SyntaxNode, ctx);
  }
  if (expr instanceof AstExprSparkdownRegex) {
    return new StringExpression([
      new Text(
        ctx.read(expr.source.from, expr.source.to).trim().replace(/^@/, ""),
      ),
    ]);
  }
  if (expr instanceof AstExprSparkdownStoryText) {
    return lowerStoryText(
      expr,
      (inner) => {
        const lowered = lowerExpression(inner, source, ctx);
        return lowered ? asOneValue(lowered) : null;
      },
      ctx,
    );
  }
  if (expr instanceof AstExprSparkdownPicture) {
    return new PictureExpression(expr.look);
  }
  if (expr instanceof AstExprSparkdownNew) return lowerNew(expr, source, ctx);
  if (expr instanceof AstExprSparkdownCallShorthand) {
    const node = enclosingNode(
      source,
      offsetAt(expr.location.begin, ctx),
      FUNCTION_CALL_SHORTHAND_NODES,
    );
    return coerceFunctionCallShorthand(
      lowerExpression(withoutCasts(expr.expr), source, ctx),
      node ?? rangeOf(expr.location, ctx),
      ctx,
    );
  }
  if (expr instanceof AstExprError) return lowerMalformedString(expr, source, ctx);
  if (isAlternatorExpr(expr)) {
    return lowerAlternatorValue(expr, ctx, false, soleLocalAlternators.has(expr)) ?? new NullExpression();
  }
  return null;
}

function lowerMalformedString(
  expr: AstExprError,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  if (
    expr.expressions.length > 0 ||
    errorMessage(expr, source) !== MALFORMED_STRING
  ) {
    return null;
  }
  const range = rangeOf(expr.location, ctx);
  const text = stripQuotes(ctx.read(range.from, range.to).trim());
  return new StringExpression([Text.ofBytes(luauEscapedBytes(text))]);
}

const MALFORMED_STRING = "String literal contains malformed escape sequence";

export function asOneValue(expr: Expression): Expression {
  const maybeMultiValued =
    expr.fillsRemainingPlaces || expr instanceof TernaryExpression;
  return maybeMultiValued ? new SingleValueExpression(expr) : expr;
}

export function callsNoMethod(expr: AstExpr): boolean {
  return (
    expr instanceof AstExprCall &&
    expr.func instanceof AstExprIndexName &&
    expr.func.index === ERROR_NAME
  );
}

export function lowerPlacedExpression(
  expr: AstExpr,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  const lowered = lowerExpression(expr, source, ctx);
  if (lowered) {
    const { from, to } = rangeOf(expr.location, ctx);
    placeReports([lowered], from, to, ctx);
  }
  return lowered;
}

function lowerStdLibConstant(
  value: number | string | boolean,
): NumberExpression | StringExpression {
  if (typeof value === "string") {
    const bytes = latin1Bytes(value);
    return new StringExpression([
      bytes ? Text.ofBytes({ bytes, raw: true }) : new Text(value),
    ]);
  }
  if (typeof value === "boolean") return new NumberExpression(value, "bool");
  return new NumberExpression(
    value,
    Number.isInteger(value) && Number.isFinite(value) ? "int" : "float",
  );
}

export function lowerNamePath(
  names: PathName[],
  location: Location,
  ctx: LowerContext,
): Expression {
  const identifiers = readIdentifiers(names, ctx);
  const dotted = identifiers.map((id) => id.name).join(".");
  const constVal = lookupStdLibConstant(dotted);
  if (constVal !== undefined) {
    const hidingPaths = pathsHidingPath(names, ctx);
    if (hidingPaths !== "every") {
      const constant = lowerStdLibConstant(constVal);
      constant.library = new LibraryConstant(
        names.map((name) => name.name),
        hidingPaths === "some",
        [],
        identifiers[0]!.place,
      );
      return constant;
    }
  }
  const ref = new VariableReference(identifiers);
  if (ctx.stampExpressionSpans) {
    const span = rangeOf(location, ctx);
    stampDebugMetadata([ref], span.from, span.to, ctx);
  }
  return ref;
}

function lowerChainBase(
  expr: AstExpr,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  const names = pathNames(expr);
  if (names) {
    return new VariableReference(readIdentifiers(names, ctx));
  }
  return lowerExpression(expr, source, ctx);
}

export function lowerCallArguments(
  args: readonly AstExpr[],
  source: LuauSource,
  ctx: LowerContext,
): Expression[] {
  const out: Expression[] = [];
  for (const arg of args) {
    const lowered = lowerExpression(arg, source, ctx);
    if (lowered) out.push(lowered);
  }
  return out;
}

function callArguments(
  args: readonly AstExpr[],
  source: LuauSource,
  ctx: LowerContext,
): Expression[] {
  for (const arg of args) reportValueInVain(arg, source, ctx);
  return lowerCallArguments(args, source, ctx);
}

function lowerCall(
  call: AstExprCall,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  const func = call.func;
  if (func instanceof AstExprIndexName) {
    return lowerMethodCall(call, func, source, ctx);
  }
  const args = callArguments(call.args, source, ctx);
  const name =
    func instanceof AstExprGlobal
      ? func.name
      : func instanceof AstExprLocal
        ? func.local.name
        : null;
  if (name === null) {
    const callee = lowerExpression(func, source, ctx);
    return callee ? new CallValueExpression(callee, args) : null;
  }
  const local = func instanceof AstExprLocal ? func.local : undefined;
  const calledAt = offsetAt(call.location.begin, ctx);
  const callPaths = pathsCallingLocal(name, calledAt, ctx, local);
  const called = placedAt(new Identifier(name), calledAt, ctx, local);
  if (callPaths === "every") return new CallValueExpression(new VariableReference([called]), args);
  const { from, to } = rangeOf(func.location, ctx);
  called.debugMetadata = buildDebugMetadata(from, to, ctx);
  const functionCall = makeGlobalFunctionCall(
    called,
    args,
    rangeOf(call.location, ctx),
    ctx,
    callPaths === "some",
  );
  functionCall.proxyDivert.argumentsMalformed = call.malformed;
  functionCall.proxyDivert.checksCallee = !!ctx.outsideStatements;
  return functionCall;
}

function pathsCallingLocal(
  name: string,
  at: number,
  ctx: LowerContext,
  local?: AstLocal,
): BindingPaths {
  if (resolveCallableBinding(name, ctx) === "local") return "every";
  if (lookupGlobalStdLibBuiltin(name) === null) return "none";
  return pathsHiding(name, at, ctx, local);
}

function pathsHiding(name: string, at: number, ctx: LowerContext, local?: AstLocal): BindingPaths {
  const paths = pathsHidingStdLib(name, ctx, at);
  return local && !listsLocal(local, ctx) ? "every" : paths;
}

const pathsHidingPath = ([first]: readonly PathName[], ctx: LowerContext): BindingPaths =>
  pathsHiding(first!.name, offsetAt(first!.location.begin, ctx), ctx, first!.local);

const STDLIB_NAMESPACES: ReadonlySet<string> = new Set(
  GRAMMAR_DEFINITION.variables.LUAU_STANDARD_LIB_CONSTANTS as string[],
);

function resolveStdlibMethodCall(
  func: AstExprIndexName,
  args: Expression[],
  source: LuauSource,
  ctx: LowerContext,
): { lowered?: Expression | null; stdlibMember: Identifier | null } {
  const methodName = func.index;
  const isColonForm = func.op === ":";
  const receiverNames = pathNames(func.expr);
  const receiverName = receiverNames?.map(({ name }) => name).join(".") ?? null;
  if (receiverName === null) return { stdlibMember: null };

  const builtin = mapStdLibCallToBuiltin(receiverName, methodName, args.length);
  const isNamespace = STDLIB_NAMESPACES.has(receiverName) || isStdLibNamespaceName(receiverName);
  const hidingPaths =
    builtin || isNamespace
      ? pathsHidingPath(receiverNames!, ctx)
      : "none";
  if (isColonForm && (hidingPaths === "every" || (hidingPaths === "some" && !builtin))) {
    return { stdlibMember: null };
  }
  if (hidingPaths === "every") {
    const receiver = lowerExpression(func.expr, source, ctx);
    const lowered = receiver
      ? new CallValueExpression(
          new IndexExpression(receiver, new StringExpression([new Text(methodName)])),
          args,
        )
      : null;
    return { lowered, stdlibMember: null };
  }
  if (builtin) {
    validateStdLibDeprecation(builtin, rangeOf(func.location, ctx), ctx);
    const called = astIdentifier({ name: builtin, location: func.location }, ctx);
    called.place = readIdentifier(receiverNames![0]!, ctx).place;
    const builtinCall = new FunctionCall(called, args);
    builtinCall.builtinPath = [...receiverNames!.map(({ name }) => name), methodName];
    builtinCall.mayReadLocal = hidingPaths === "some";
    builtinCall.isColonCall = isColonForm;
    builtinCall.countsAnyVisit = receiverName === "count" && methodName === "visited";
    return { lowered: builtinCall, stdlibMember: null };
  }
  if (!isNamespace) return { stdlibMember: null };
  const method = { name: methodName, location: func.indexLocation };
  if (!isColonForm) {
    return {
      lowered: new CallValueExpression(
        new VariableReference([
          ...readIdentifiers(receiverNames!, ctx),
          astIdentifier(method, ctx),
        ]),
        args,
      ),
      stdlibMember: null,
    };
  }
  return { stdlibMember: astIdentifier(method, ctx) };
}

function lowerColonMethodCall(
  func: AstExprIndexName,
  receiver: Expression,
  key: StringExpression,
  args: Expression[],
  stdlibMember: Identifier | null,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  const methodName = func.index;
  if (readsOwnLocal(func.expr)) {
    const lookup = lowerExpression(func.expr, source, ctx);
    if (!lookup) return null;
    if (stdlibMember && lookup instanceof VariableReference) {
      lookup.unresolvedMember = stdlibMember;
    }
    return new CallValueExpression(
      new IndexExpression(lookup, key),
      [receiver, ...args],
      methodName,
      true,
    );
  }
  const tempName = `__mcall_${syntheticId(offsetAt(func.opPosition, ctx), ctx)}`;
  return new CallValueExpression(
    new IndexExpression(new StashedTempReadExpression(tempName), key),
    [new StashAndRereadExpression(receiver, tempName), ...args],
    methodName,
  );
}

function lowerMethodCall(
  call: AstExprCall,
  func: AstExprIndexName,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  const methodName = func.index;
  const isColonForm = func.op === ":";
  const args = callArguments(call.args, source, ctx);
  if (methodName === ERROR_NAME) return lowerExpression(func.expr, source, ctx);

  const stdlib = resolveStdlibMethodCall(func, args, source, ctx);
  if ("lowered" in stdlib) return stdlib.lowered ?? null;

  const receiver = lowerExpression(func.expr, source, ctx);
  if (!receiver) return null;
  if (stdlib.stdlibMember && receiver instanceof VariableReference) {
    receiver.unresolvedMember = stdlib.stdlibMember;
  }

  const native = isColonForm ? builtinMethodNative(methodName) : null;
  if (native) {
    return new FunctionCall(astIdentifier({ name: native, location: func.indexLocation }, ctx), [receiver, ...args]);
  }

  const key = new StringExpression([new Text(methodName)]);
  if (isColonForm) {
    return lowerColonMethodCall(func, receiver, key, args, stdlib.stdlibMember, source, ctx);
  }
  return new CallValueExpression(new IndexExpression(receiver, key), args);
}

function lowerNew(
  expr: AstExprSparkdownNew,
  source: LuauSource,
  ctx: LowerContext,
): Expression {
  const className = { name: expr.className, location: expr.classNameLocation };
  const names =
    expr.kindName && expr.kindNameLocation
      ? [{ name: expr.kindName, location: expr.kindNameLocation }, className]
      : [className];
  const args = callArguments(expr.args, source, ctx);
  const [given] = args;
  return new FunctionCall(new Identifier("__new"), [
    new VariableReference(readIdentifiers(names, ctx)),
    ...(given instanceof ObjectExpression ? [given.withTablesInPlace(), ...args.slice(1)] : args),
  ]);
}

export function withoutCasts(expr: AstExpr): AstExpr {
  return expr instanceof AstExprTypeAssertion ? withoutCasts(expr.expr) : expr;
}

function coerceFunctionCallShorthand(
  expr: Expression | null,
  range: { from: number; to: number },
  ctx: LowerContext,
): Expression | null {
  if (expr instanceof FunctionCall || expr instanceof CallValueExpression) {
    return expr;
  }
  if (expr instanceof VariableReference) {
    const path = expr.pathIdentifiers;
    if (path.length === 1 && path[0]?.name) {
      const nameStr = path[0].name;
      const callPaths = pathsCallingLocal(nameStr, range.from, ctx);
      if (callPaths === "every") {
        return new CallValueExpression(
          new VariableReference([path[0]]),
          [],
        );
      }
      const functionCall = makeGlobalFunctionCall(
        path[0],
        [],
        range,
        ctx,
        callPaths === "some",
      );
      functionCall.proxyDivert.checksCallee = !!ctx.outsideStatements;
      return functionCall;
    }
    return new CallValueExpression(expr, []);
  }
  if (ctx.diagnostics) {
    ctx.diagnostics.push({
      report: report(diagnostics["shorthand-without-function"], {
        shorthand: "{{...}}",
        shorthand_name: "{{fn}}",
        shorthand_call: "{{fn(args)}}",
      }),
      source: makeSource(range.from, range.to, ctx),
    });
  }
  return null;
}

function lowerIfElse(
  expr: AstExprIfElse,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  if (!expr.hasThen) return lowerExpression(expr.condition, source, ctx);
  const branches: TernaryBranch[] = [];
  for (let arm: AstExprIfElse = expr; ; ) {
    if (!arm.hasThen) break;
    const condition = lowerExpression(arm.condition, source, ctx);
    if (!condition) return null;
    const value = lowerExpression(arm.trueExpr, source, ctx);
    if (!value) return null;
    branches.push({ condition, value: asOneValue(value) });
    if (!arm.hasElse) break;
    const next = arm.falseExpr;
    if (next instanceof AstExprIfElse && isElseifArm(next, ctx)) {
      arm = next;
      continue;
    }
    const otherwise = lowerExpression(next, source, ctx);
    if (!otherwise) return null;
    branches.push({ condition: null, value: asOneValue(otherwise) });
    break;
  }
  return new TernaryExpression(branches);
}

function isElseifArm(expr: AstExprIfElse, ctx: LowerContext): boolean {
  const from = offsetAt(expr.location.begin, ctx);
  return ctx.read(from, from + 6) === "elseif";
}

function lowerNumber(
  expr: AstExprConstantNumber,
  ctx: LowerContext,
): Expression {
  const range = rangeOf(expr.location, ctx);
  const text = ctx.read(range.from, range.to).replaceAll("_", "");
  const prefix = text.slice(0, 2).toLowerCase();
  const value = numberLiteralValue(text);
  if (prefix === "0x" || prefix === "0b") {
    return new NumberExpression(value, "int");
  }
  const isFloat =
    text.includes(".") || text.includes("e") || text.includes("E");
  return new NumberExpression(value, isFloat ? "float" : "int");
}

function lowerString(
  expr: AstExprConstantString,
  ctx: LowerContext,
): Expression {
  const range = rangeOf(expr.location, ctx);
  const bytes = stringLiteralBytes(
    ctx.read(range.from, range.to),
    expr.quoteStyle === QuoteStyle.QuotedRaw,
  );
  return new StringExpression([Text.ofBytes(bytes)]);
}

const INTERPOLATION_NODES = nodeNameSet([
  "LuauInterpolatedStringExpression",
  "LuauDoubleQuotedStringInterpolation",
  "LuauBacktickStringInterpolation",
  ...FUNCTION_CALL_SHORTHAND_NODE_LIST,
]);

const INTERPOLATING_STRINGS = nodeNameSet([
  "LuauInterpolatedString",
  "LuauDoubleQuotedString",
]);

function lowerInterpolatedString(
  expr: AstExprInterpString | AstExprSparkdownInterpString,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  const node = enclosingNode(
    source,
    offsetAt(expr.location.begin, ctx),
    INTERPOLATING_STRINGS,
  );
  if (!node) return null;
  let content: SyntaxNode | null = null;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === `${node.name}_content`) content = child;
  }
  if (!content) return new StringExpression([new Text("")]);
  const parts: ParsedObject[] = [];
  let textBuf = "";
  const flush = () => {
    if (textBuf.length > 0) {
      parts.push(Text.ofBytes(luauEscapedBytes(textBuf)));
      textBuf = "";
    }
  };
  let next = 0;
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (!INTERPOLATION_NODES.has(child.name)) {
      textBuf += ctx.read(child.from, child.to);
      continue;
    }
    flush();
    const interpolated = expr.expressions[next++];
    const lowered = interpolated
      ? lowerExpression(interpolated, source, ctx)
      : null;
    if (lowered) {
      const value = asOneValue(lowered);
      value.outputWhenComplete = true;
      parts.push(value);
    }
  }
  flush();
  if (parts.length === 0) parts.push(new Text(""));
  return new StringExpression(parts);
}

function lowerDivertTargetLiteral(
  node: SyntaxNode,
  ctx: LowerContext,
): Expression {
  if (ctx.refusedTargets?.has(node.from)) return new NullExpression();
  const pathNode = getDescendent(["DivertPath", "SparkdownExplicitDivertPath"], node);
  const parts: Identifier[] = pathNode ? lowerDivertPath(pathNode, ctx) : [];
  return new DivertTarget(new Divert(parts));
}
