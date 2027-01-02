import { GLOBAL_PLACE } from "../../../program/localPlaces";
import { isExplicitRuleName } from "../../syntax/ruleNames";

import { type SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { Argument } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Argument";
import { Divert } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { DivertTarget } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Divert/DivertTarget";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { ClosureExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ClosureExpression";
import { VariablePointerExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/VariablePointerExpression";
import { Function } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/Function";
import { recordFunctionReads } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FunctionReads";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { CapturePlace } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/capturedNames";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { makeSource } from "../weave/debugMetadata";
import {
  AstExprCall,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprLocal,
  AstExprSparkdownNew,
  AstExprSparkdownPicture,
  AstExprTypeAssertion,
  AstStatAssign,
  AstStatBlock,
  AstStatCompoundAssign,
  AstStatFor,
  AstStatForIn,
  AstStatFunction,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatSparkdownExplicit,
  AstStatSparkdownStore,
  AstType,
  AstTypePack,
  visitAst,
  type AstExpr,
  type AstLocal,
  type AstNode,
} from "../../typecheck/luau/Ast";
import { LOCAL_BY_NAME, LOCAL_OUT_OF_SCOPE, type LuauAstUnit, type LuauSyntaxError } from "../../typecheck/bridge/readLuauAst";
import { withMessageLines } from "../../diagnostics/compilerDiagnostics";
import { nodeNameSet } from "../../syntax/ruleNames";
import {
  bindingLastOfEachName,
  bindingName,
  functionBindings,
  syntheticId,
  type FunctionBinding,
} from "../luau/functionBindings";
import { NilAdmission, recordedDeclarations } from "../luau/nilAdmission";
import {
  bodyDeclarationAnswer,
  bodyLocalAnswer,
  listsLocal,
  localPlace,
  mayAnswerDeclaration,
} from "../luau/bodyLocalReads";
import { VARARGS_LOCAL_NAME } from "../../../program/ProgramSymbols";
import { reportErasedConstErrors } from "../luau/publishesConst";
import { Location, Position } from "../../typecheck/luau/Location";
import { lineIndexFor } from "../../typecheck/bridge/luauDocumentCache";
import { syntaxErrorEnd } from "../../typecheck/bridge/syntaxErrorRange";
import { isCheckedLuau, isReadLuau, storyStoreOf } from "../../typecheck/bridge/LuauUnitNodes";
import type { LowerContext, SiblingSubFlowInfo } from "../context";
import { lowerStatements } from "../lower";
import { definePropertyReads } from "../define/defineLocals";
import { defineMethodReads } from "../define/defineMethods";
import {
  documentText,
  enclosingNode,
  getFunctionBodyContent,
  nodeAfterAttributes,
  nodeBeginsAt,
  offsetAt,
  rangeOf,
  readBlockAst,
  type LuauSource,
} from "../luau/luauAst";
import { followsLineEndingComma } from "../luau/lineContinuation";
import { buildDebugMetadata, statementSource } from "../weave/debugMetadata";
import {
  closeFunctionBody,
  openFunctionBody,
} from "../memo/statementShape";
import { readsLocalAt, recordCaptureRead, scopeDeclaredLocals } from "./bindings";
import { functionBodyReads } from "./functionBodyReads";
import { report, reportKey, reportUpstream } from "../../diagnostics/defineDiagnostics.ts";
import functionDiagnostics from "./lowerFunction.diagnostics.ts";
import { SYNTAX_ERROR_CODE } from "../../types/diagnosticTypes";

const FUNCTION_BODY_SKIP: ReadonlySet<string> = nodeNameSet([
  "LuauFunctionDeclarationName",
  "LuauFunctionParameters",
  "LuauFunctionReturnType",
  "LuauGenericsDeclaration",
  "LuauComment",
]);

const FUNCTION_NODES: ReadonlySet<string> = nodeNameSet([
  "LuauFunctionDefinition",
]);

function functionNode(
  func: AstExprFunction,
  source: LuauSource,
  ctx: LowerContext,
): SyntaxNode | null {
  const attributed = nodeAfterAttributes(func, source, FUNCTION_NODES, ctx);
  if (attributed !== undefined) return attributed;
  const at = offsetAt(func.location.begin, ctx);
  const node = enclosingNode(source, at, FUNCTION_NODES);
  return node && nodeBeginsAt(node, at, ctx) ? node : null;
}

function reportUnreadFunction(
  func: AstExprFunction,
  source: LuauSource,
  ctx: LowerContext,
): void {
  const { from, to } = rangeOf(func.location, ctx);
  if (source.errors.some((error) => offsetAt(error.location.begin, ctx) <= to)) return;
  ctx.diagnostics?.push({
    report: report(functionDiagnostics["unread-function"]),
    source: makeSource(from, from + "function".length, ctx),
  });
}

export function parameterNames(func: AstExprFunction): string[] {
  return func.args.map((arg) => arg.name);
}

export function readBodyAst(
  content: SyntaxNode | null,
  skipNames: ReadonlySet<string>,
  ctx: LowerContext,
): { unit: LuauAstUnit } | null {
  const nodes: SyntaxNode[] = [];
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!skipNames.has(child.name)) nodes.push(child);
  }
  return readBlockAst(nodes, ctx);
}

export function reportBodySyntaxErrors(
  errors: readonly LuauSyntaxError[],
  ctx: LowerContext,
  bodyFrom = 0,
): void {
  reportSyntaxErrors(errors.filter((error) => !error.sparkdown && !error.pastChunkEnd), ctx, bodyFrom);
}

export function reportSyntaxErrors(
  errors: readonly LuauSyntaxError[],
  ctx: LowerContext,
  bodyFrom = 0,
): void {
  const diagnostics = ctx.diagnostics;
  if (!diagnostics) return;
  const reported = new Set(
    diagnostics.map((d) => `${d.source?.startLineNumber}:${d.source?.startCharacterNumber} ${reportKey(d.report)}`),
  );
  for (const error of errors) {
    const { begin, end } = error.location;
    const rangeEnd = syntaxErrorEnd(
      { line: begin.line, character: begin.column },
      { line: end.line, character: end.column },
      error.message,
      () => lineIndexFor(documentText(ctx), ctx.luauCache).starts.length,
    );
    const { from, to } = rangeOf(new Location(begin, new Position(rangeEnd.line, rangeEnd.character)), ctx);
    if (from < bodyFrom) continue;
    const source = makeSource(from, to, ctx);
    const chunkLine = error.location.begin.line - ctx.lineNumber(from);
    let namesLine = false;
    const message = withMessageLines(error.message, (line) => {
      namesLine = true;
      return line - chunkLine;
    });
    const worded = error.report ?? reportUpstream(SYNTAX_ERROR_CODE, "error", message);
    const key = `${source.startLineNumber}:${source.startCharacterNumber} ${reportKey(worded)}`;
    if (reported.has(key)) continue;
    reported.add(key);
    diagnostics.push({
      report: worded,
      source,
      ...(namesLine ? { messageLinesInChunk: true as const } : {}),
    });
  }
}

export type ReadingErrorScope = "string" | "expression" | "option";

function isPropertyName(node: SyntaxNode | null): boolean {
  for (let n = node; n; n = n.parent) {
    if (isExplicitRuleName(n.name, "LuauPropertyName")) return true;
    if (isExplicitRuleName(n.name, "LuauPropertyAccessor")) return false;
  }
  return false;
}

export function reportReadingErrors(
  errors: readonly LuauSyntaxError[],
  node: SyntaxNode,
  ctx: LowerContext,
  scope: ReadingErrorScope,
): void {
  let root = node;
  while (root.parent) root = root.parent;
  const read = (from: number, to: number) => ctx.read(from, to);
  const owned = errors.filter((error) => {
    if (error.sparkdown || error.pastChunkEnd) return false;
    if (scope === "string" && !error.ofString) return false;
    const at = root.resolveInner(offsetAt(error.location.begin, ctx), 1);
    if (!error.ofString && isPropertyName(at)) return false;
    return (scope === "option" || !isReadLuau(at, read)) && !storyStoreOf(at, read);
  });
  if (owned.length > 0) reportSyntaxErrors(owned, ctx);
}

export function functionArguments(func: AstExprFunction, ctx: LowerContext): Argument[] {
  const nil = new NilAdmission(recordedDeclarations(ctx, offsetAt(func.location.begin, ctx)), func.generics);
  const args = func.args.map(({ name, annotation }) => {
    const arg = new Argument(new Identifier(bindingName(name)), false, false);
    arg.admitsNil = nil.admitsNil(annotation);
    return arg;
  });
  if (func.vararg) {
    args.push(
      new Argument(new Identifier(VARARGS_LOCAL_NAME), false, false, true),
    );
  }
  return args;
}

function walk(root: AstNode, enter: (node: AstNode) => boolean): void {
  visitAst(root, {
    visit: (node) =>
      node instanceof AstType || node instanceof AstTypePack || node instanceof AstExprSparkdownPicture
        ? false
        : enter(node),
  });
}

function bodyWideDeclarations(body: AstStatBlock): Set<string> {
  const names = new Set<string>();
  walk(body, (node) => {
    if (node instanceof AstExprFunction) return false;
    const stat =
      node instanceof AstStatSparkdownExplicit ? node.statement : node;
    if (stat instanceof AstStatSparkdownStore) {
      for (const v of stat.vars) names.add(v.name);
    }
    return true;
  });
  return names;
}

function declarationNames(node: AstNode): string[] {
  const stat =
    node instanceof AstStatSparkdownExplicit ? node.statement : node;
  if (stat instanceof AstStatLocal) return stat.vars.map((v) => v.name);
  if (stat instanceof AstStatSparkdownStore) return stat.vars.map((v) => v.name);
  return [];
}

function declaredLocals(node: AstNode): readonly AstLocal[] {
  const stat =
    node instanceof AstStatSparkdownExplicit ? node.statement : node;
  if (stat instanceof AstStatLocal) return stat.vars;
  if (stat instanceof AstStatLocalFunction) return [stat.name];
  if (stat instanceof AstStatFor) return [stat.variable];
  if (stat instanceof AstStatForIn) return stat.vars;
  if (stat instanceof AstExprFunction) {
    return stat.self ? [stat.self, ...stat.args] : stat.args;
  }
  return [];
}

function loopNames(node: AstNode): string[] {
  if (node instanceof AstStatFor) return [node.variable.name];
  if (node instanceof AstStatForIn) return node.vars.map((v) => v.name);
  return [];
}

function immediateBodyDeclarations(
  params: readonly string[],
  body: AstStatBlock | null,
): Set<string> {
  const out = new Set<string>(params);
  if (!body) return out;
  walk(body, (node) => {
    if (node instanceof AstExprFunction) return false;
    if (node instanceof AstStatLocalFunction) {
      out.add(node.name.name);
      return false;
    }
    if (node instanceof AstStatFunction) return false;
    for (const name of declarationNames(node)) out.add(name);
    for (const name of loopNames(node)) out.add(name);
    return true;
  });
  return out;
}

const STDLIB_NAMES_FOR_FREE_VAR_SCAN: ReadonlySet<string> = new Set([
  "math", "string", "table", "utf8", "bit32", "os", "vector",
  "coroutine", "debug", "task", "buffer",
  "count", "lang", "plural", "system",
  "_G", "_VERSION",
  "assert", "collectgarbage", "display", "error", "gcinfo", "getfenv",
  "getmetatable", "ipairs", "loadstring", "newproxy", "next",
  "pairs", "pcall", "print", "rawequal", "rawget", "rawlen", "rawset",
  "require", "select", "setfenv", "setmetatable", "tonumber",
  "tostring", "type", "typeof", "unpack", "warn", "xpcall",
  "true", "false", "nil",
]);

interface FreeVarState {
  bound: Set<string>;
  locals: Set<AstLocal>;
  free: string[];
  seen: Set<string>;
  bodyLocalsSeen: Set<string>;
  into: string[];
  ctx: LowerContext;
  bodyLocalReads?: BodyLocalRead[];
  unscoped: boolean;
  outsideFunction: boolean;
}

function isShadowedLocal(name: string, ctx: LowerContext): boolean {
  const stack = ctx.declaredLocalsStack;
  if (!stack) return false;
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i]!.has(name)) return true;
  }
  return false;
}

function recordFreeReadAt(
  state: FreeVarState,
  name: string,
  at: number,
  readsLocal = false,
  declared?: string,
): void {
  if (state.bound.has(name) || state.seen.has(name)) return;
  if (!state.unscoped) {
    const shadowed = isShadowedLocal(name, state.ctx);
    let takenByLocal = false;
    if (!readsLocal && !shadowed && !state.bodyLocalsSeen.has(name)) {
      state.bodyLocalsSeen.add(name);
      const answer = declared ?? bodyLocalAnswer(name, at, state.ctx);
      state.bodyLocalReads?.push({ name, answer, place: localPlace(name, at, state.ctx) });
      takenByLocal = !state.outsideFunction && mayAnswerDeclaration(answer);
    }
    if (!shadowed && !readsLocal && !takenByLocal) {
      if (state.ctx.globalCallableNames?.has(name)) return;
      if (STDLIB_NAMES_FOR_FREE_VAR_SCAN.has(name)) return;
    }
  }
  state.seen.add(name);
  state.into.push(name);
}

function recordFreeLocalRead(
  state: FreeVarState,
  local: AstLocal,
  location: Location,
): void {
  if (state.locals.has(local)) return;
  const { ctx } = state;
  const at = offsetAt(location.begin, ctx);
  if (listsLocal(local, ctx)) {
    const declared = bodyDeclarationAnswer(local.name, offsetAt(local.location.begin, ctx), ctx);
    recordFreeReadAt(state, local.name, at, false, declared);
    return;
  }
  if (!isShadowedLocal(local.name, ctx)) {
    state.bodyLocalReads?.push({ name: local.name, answer: LOCAL_BY_NAME, unlisted: true });
  }
  recordFreeReadAt(state, local.name, at, true);
}

export type CapturePlaces = Map<string, CapturePlace[]>;

export function addCapturePlaces(places: CapturePlaces, name: string, at: readonly CapturePlace[]): void {
  const known = places.get(name);
  if (known) known.push(...at);
  else places.set(name, [...at]);
}

function writtenTargets(node: AstNode): readonly AstExpr[] {
  if (node instanceof AstStatAssign || node instanceof AstStatSparkdownStore) return node.vars;
  if (node instanceof AstStatCompoundAssign) return [node.variable];
  return node instanceof AstStatFunction ? [node.name] : [];
}

function indexedRoot(target: AstExpr): AstExpr {
  let root = target;
  while (
    root instanceof AstExprIndexName ||
    root instanceof AstExprIndexExpr ||
    root instanceof AstExprGroup ||
    root instanceof AstExprTypeAssertion
  ) {
    root = root.expr;
  }
  return root;
}

function capturePlaces(
  body: AstStatBlock,
  names: ReadonlySet<string>,
  node: SyntaxNode,
  ctx: LowerContext,
  places: CapturePlaces,
): void {
  const written = new Set<AstNode>();
  const holdsWritten = new Set<AstNode>();
  const called = new Set<AstNode>();
  const read = (from: number, to: number) => ctx.read(from, to);
  const isCheckedAt = (at: number): boolean =>
    !ctx.outsideStatements && isCheckedLuau(node.resolveInner(at, 1), read, { inDefinitionFunctions: true });
  walk(body, (inner) => {
    for (const target of writtenTargets(inner)) {
      const root = indexedRoot(target);
      (root === target ? written : holdsWritten).add(root);
    }
    if (inner instanceof AstExprCall) called.add(inner.func);
    const made = inner instanceof AstExprSparkdownNew ? inner.definitionName : undefined;
    const name = made ?? inner;
    if (name instanceof AstExprGlobal && names.has(name.name) && !written.has(name)) {
      const range = rangeOf(name.location, ctx);
      if (range.from < node.from || range.to > node.to) return true;
      const isTypeChecked = !made && !holdsWritten.has(name) && isCheckedAt(range.from);
      const place = new CapturePlace(name.name, called.has(name), isTypeChecked);
      if (isTypeChecked && !place.isCallee) return true;
      place.debugMetadata = buildDebugMetadata(range.from, range.to, ctx);
      addCapturePlaces(places, name.name, [place]);
    }
    return true;
  });
}

export function freeVariables(
  params: readonly string[],
  body: AstStatBlock | null,
  ctx: LowerContext,
  {
    bodyLocalReads,
    node,
    defineReads,
    places,
    outsideFunction = false,
    unscoped = false,
  }: {
    bodyLocalReads?: BodyLocalRead[];
    node?: SyntaxNode | null;
    defineReads?: string[];
    places?: CapturePlaces;
    outsideFunction?: boolean;
    unscoped?: boolean;
  } = {},
): string[] {
  if (!body) return [];
  const bound = new Set<string>(params);
  const locals = new Set<AstLocal>();
  walk(body, (inner) => {
    const stat =
      inner instanceof AstStatSparkdownExplicit ? inner.statement : inner;
    if (stat instanceof AstStatSparkdownStore) {
      for (const v of stat.vars) bound.add(v.name);
    }
    for (const local of declaredLocals(inner)) locals.add(local);
    return true;
  });
  const free: string[] = [];
  const state: FreeVarState = {
    bound,
    locals,
    free,
    seen: new Set(),
    bodyLocalsSeen: new Set(),
    into: free,
    ctx,
    bodyLocalReads,
    unscoped,
    outsideFunction,
  };
  const readGlobal = ({ name, location }: AstExprGlobal): void =>
    recordFreeReadAt(state, name, offsetAt(location.begin, ctx));
  const readsLocal = ({ name, location }: AstExprGlobal): boolean =>
    unscoped || readsLocalAt(name, ctx, offsetAt(location.begin, ctx));
  const readNames = (inner: AstNode): boolean => {
    if (inner instanceof AstExprGlobal) {
      readGlobal(inner);
    } else if (inner instanceof AstExprSparkdownNew) {
      const name = inner.definitionName;
      if (name instanceof AstExprGlobal && readsLocal(name)) readGlobal(name);
    } else if (inner instanceof AstExprLocal) {
      recordFreeLocalRead(state, inner.local, inner.location);
    } else if (inner instanceof AstStatFunction) {
      walk(inner.name, readNames);
      walk(inner.func, readNames);
      return false;
    } else if (inner instanceof AstStatSparkdownStore) {
      for (const value of inner.values) walk(value, readNames);
      return false;
    }
    return true;
  };
  walk(body, readNames);
  if (places && node && free.length > 0) capturePlaces(body, new Set(free), node, ctx, places);
  if (node) {
    const defines = outermostDefines(node);
    if (defines.length > 0) {
      const bindsAt = definesBindings(body, ctx);
      state.into = defineReads ?? free;
      for (const define of defines) {
        for (const [name, at] of defineMethodReads(define, ctx)) {
          if (bindsAt(name, define.from)) continue;
          recordFreeReadAt(state, name, define.from);
          if (places) addCapturePlaces(places, name, at);
        }
        for (const [name, at] of definePropertyReads(define, ctx)) {
          if (bindsAt(name, define.from)) continue;
          if (places) addCapturePlaces(places, name, at);
          if (unscoped || readsLocalAt(name, ctx, define.from)) {
            recordFreeReadAt(state, name, define.from);
          }
        }
      }
    }
  }
  return free;
}

function outermostDefines(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  const cursor = node.cursor();
  let depth = 0;
  const next = (): boolean => {
    while (!cursor.nextSibling()) {
      if (depth === 0) return false;
      cursor.parent();
      depth -= 1;
      if (depth === 0) return false;
    }
    return true;
  };
  if (!cursor.firstChild()) return out;
  depth = 1;
  for (;;) {
    if (cursor.name === "LuauDefine") {
      out.push(cursor.node);
      if (!next()) break;
    } else if (cursor.firstChild()) {
      depth += 1;
    } else if (!next()) {
      break;
    }
  }
  return out;
}

function definesBindings(
  body: AstStatBlock,
  ctx: LowerContext,
): (name: string, at: number) => boolean {
  const scopes: {
    from: number;
    to: number;
    bindings: readonly FunctionBinding[];
    names: ReadonlySet<string>;
  }[] = [
    {
      from: -Infinity,
      to: Infinity,
      bindings: functionBindings([], body, ctx),
      names: new Set(),
    },
  ];
  walk(body, (node) => {
    if (node instanceof AstExprFunction) {
      scopes.push({
        from: offsetAt(node.location.begin, ctx),
        to: offsetAt(node.location.end, ctx),
        bindings: functionBindings([], node.body, ctx),
        names: new Set([...(node.self ? [node.self.name] : []), ...parameterNames(node)]),
      });
    }
    return true;
  });
  return (name, at) =>
    scopes.some(
      (scope) =>
        scope.from <= at &&
        at <= scope.to &&
        (scope.names.has(name) ||
          scope.bindings.some(
            (b) =>
              b.name === name &&
              b.from <= at &&
              at >= b.blockFrom &&
              at <= b.blockTo,
          )),
    );
}

export function bodyReferencesNameAsCall(
  body: AstStatBlock | null,
  name: string,
): boolean {
  if (!body) return false;
  let found = false;
  walk(body, (node) => {
    if (found) return false;
    if (node instanceof AstExprCall && !node.self) {
      const callee = node.func;
      const callName =
        callee instanceof AstExprGlobal
          ? callee.name
          : callee instanceof AstExprLocal
            ? callee.local.name
            : null;
      if (callName === name) found = true;
    }
    return !found;
  });
  return found;
}

export function buildClosureExpression(
  synthName: string,
  upvals: string[],
  userArity: number,
  localPlaces?: ReadonlyMap<string, string>,
  places?: CapturePlaces,
): Expression {
  const fnDivert = new DivertTarget(
    new Divert([new Identifier(synthName)]),
    true,
  );
  return new ClosureExpression(
    fnDivert,
    upvals.map((name) => new VariablePointerExpression(name, localPlaces?.get(name), places?.get(name))),
    userArity,
  );
}

export interface BodyLocalRead {
  name: string;
  answer: string;
  place?: string;
  unlisted?: true;
}

export const unlistedNames = (reads: readonly BodyLocalRead[]): string[] =>
  reads.filter(({ unlisted }) => unlisted).map(({ name }) => name);

export function capturedPlaces(
  reads: readonly BodyLocalRead[],
  ctx: LowerContext,
): Map<string, string> | undefined {
  if (ctx.functionScopeStack?.length) return undefined;
  return new Map(
    reads.map(({ name, answer, place = "" }) => [name, answer === LOCAL_OUT_OF_SCOPE ? GLOBAL_PLACE : place]),
  );
}

function headerEnd(node: SyntaxNode): number {
  const content = node.getChild("LuauFunctionDefinition_content");
  const body = content?.getChild("LuauFunctionBody");
  if (body) return body.from;
  let end = node.from;
  for (let part = content?.firstChild ?? null; part; part = part.nextSibling) {
    if (part.name !== "LuauComment" && FUNCTION_BODY_SKIP.has(part.name)) end = part.to;
  }
  return end;
}

export function reportStatementsInHeader(
  func: AstExprFunction,
  node: SyntaxNode,
  source: LuauSource,
  ctx: LowerContext,
): void {
  const end = headerEnd(node);
  const misread = source.errors.some((error) => {
    const at = offsetAt(error.location.begin, ctx);
    return at >= node.from && at < end;
  });
  if (misread) return;
  for (const { location } of func.body.body) {
    const { from, to } = rangeOf(location, ctx);
    if (from >= end) return;
    ctx.diagnostics?.push({
      report: report(functionDiagnostics["statement-in-function-header"]),
      source: makeSource(from, Math.min(to, end), ctx),
    });
  }
}

export function lowerFunctionBody(
  func: AstExprFunction,
  node: SyntaxNode,
  ctx: LowerContext,
  skipNames: ReadonlySet<string> = FUNCTION_BODY_SKIP,
  capturedNames: readonly string[] = [],
): {
  hoisted: ParsedObject[];
  body: ParsedObject[];
  nested: ParsedObject[];
  close: (flow: ParsedObject) => void;
} {
  const content = getFunctionBodyContent(node);
  const parameters = [...(func.self ? [func.self] : []), ...func.args];
  const {
    result: { shape, body },
    hoisted,
    nested,
  } = inFunctionScopes(
    [...parameters, ...capturedNames.map((name) => ({ name }))],
    [...parameterNames(func), ...capturedNames],
    func.body,
    ctx,
    () => {
      const shape = openFunctionBody(ctx, node);
      const body = lowerStatements(content, ctx, skipNames, shape);
      reportErasedConstErrors(func, node, ctx);
      return { shape, body };
    },
  );
  return {
    hoisted,
    body,
    nested,
    close: (flow) => {
      closeFunctionBody(ctx, shape, flow, node, hoisted);
      recordFunctionReads(flow, functionBodyReads(node, func.body, { parameters }));
    },
  };
}

export function declaredLocalsFrame(
  declaredParams: readonly string[],
  body: AstStatBlock | null,
  bindings: readonly FunctionBinding[],
): Set<string> {
  const declared = immediateBodyDeclarations(declaredParams, body);
  if (body) {
    scopeDeclaredLocals(declared, bindings, bodyWideDeclarations(body));
  }
  return declared;
}

export function inFunctionScopes<T>(
  params: readonly { name: string }[],
  declaredParams: readonly string[],
  body: AstStatBlock | null,
  ctx: LowerContext,
  lower: () => T,
): { result: T; hoisted: ParsedObject[]; nested: ParsedObject[] } {
  const nested: ParsedObject[] = [];
  ctx.functionScopeStack?.push(nested);
  const bindings = functionBindings(params, body, ctx);
  ctx.functionBindingsStack?.push(bindings);
  ctx.declaredLocalsStack?.push(
    declaredLocalsFrame(declaredParams, body, bindings),
  );
  const hoisted: ParsedObject[] = [];
  const siblingSubFlows = new Map<string, SiblingSubFlowInfo>();
  ctx.siblingSubFlowNamesStack?.push(siblingSubFlows);
  const result = lower();
  ctx.siblingSubFlowNamesStack?.pop();
  ctx.declaredLocalsStack?.pop();
  ctx.functionBindingsStack?.pop();
  ctx.functionScopeStack?.pop();
  return { result, hoisted, nested };
}

export function buildFunction(
  func: AstExprFunction,
  node: SyntaxNode,
  name: string,
  ctx: LowerContext,
  upvals: string[] = [],
  leading: Argument[] = [],
  capturedNames: readonly string[] = [],
): Function {
  const upvalArgs = upvals.map(
    (upvalName) =>
      new Argument(new Identifier(upvalName), false, false, false, true),
  );
  const args = bindingLastOfEachName([...upvalArgs, ...leading, ...functionArguments(func, ctx)]);
  const { hoisted, body, nested, close } = lowerFunctionBody(func, node, ctx, FUNCTION_BODY_SKIP, capturedNames);
  const fn = new Function(
    new Identifier(name),
    [...hoisted, ...body, ...nested],
    args,
  );
  close(fn);
  return fn;
}

function findHeaderName(node: SyntaxNode): SyntaxNode | null {
  let content: SyntaxNode | null = null;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === "LuauFunctionDefinition_content") content = child;
  }
  for (let child = (content ?? node).firstChild; child; child = child.nextSibling) {
    if (child.name === "LuauFunctionParameters") return null;
    if (child.name === "LuauFunctionDeclarationName") {
      return getDescendent("LuauFunctionName", child) ?? child;
    }
    if (isExplicitRuleName(child.name, "LuauAccessPath")) return child;
  }
  return null;
}

function reportNamedFunctionValue(nameNode: SyntaxNode, ctx: LowerContext) {
  if (!ctx.diagnostics) return;
  const name = ctx.read(nameNode.from, nameNode.to).trim();
  ctx.diagnostics.push({
    report: reportUpstream(SYNTAX_ERROR_CODE, "error", `Expected '(' when parsing function, got '${name}'`),
    source: statementSource(nameNode, ctx),
  });
}

function withArgsAfter(
  func: AstExprFunction,
  offset: number,
  ctx: LowerContext,
): AstExprFunction {
  const args = func.args.filter(
    (arg) => offsetAt(arg.location.begin, ctx) >= offset,
  );
  if (args.length === func.args.length) return func;
  return Object.assign(
    Object.create(Object.getPrototypeOf(func) as object) as AstExprFunction,
    func,
    { args },
  );
}

export function lowerFunctionExpression(
  func: AstExprFunction,
  source: LuauSource,
  ctx: LowerContext,
): Expression | null {
  if (!ctx.hoistedKnots && !ctx.functionScopeStack) {
    return null;
  }
  const node = functionNode(func, source, ctx);
  if (!node) {
    reportUnreadFunction(func, source, ctx);
    return null;
  }
  const headerName = findHeaderName(node);
  if (headerName) {
    if (!followsLineEndingComma(node, ctx)) {
      reportNamedFunctionValue(headerName, ctx);
    }
    func = withArgsAfter(func, headerName.to, ctx);
  }

  const synthName = `__anon_fn_${syntheticId(node.from, ctx)}`;
  const bodyLocalReads: BodyLocalRead[] = [];
  const places: CapturePlaces = new Map();
  const upvals = freeVariables(parameterNames(func), func.body, ctx, { node, bodyLocalReads, places });
  recordCaptureRead(ctx, upvals);
  const userArity = func.args.length;

  const stack = ctx.functionScopeStack;
  const targetBuf =
    stack && stack.length > 0 ? stack[stack.length - 1] : ctx.hoistedKnots;
  const alreadyRegistered = !!targetBuf?.some(
    (o) => o instanceof Function && o.identifier?.name === synthName,
  );
  if (!alreadyRegistered) {
    reportStatementsInHeader(func, node, source, ctx);
    const fn = buildFunction(func, node, synthName, ctx, upvals, [], unlistedNames(bodyLocalReads));
    fn._fieldName = func.debugname;
    if (stack && stack.length > 0) {
      stack[stack.length - 1]!.push(fn);
    } else if (ctx.hoistedKnots) {
      ctx.hoistedKnots.push(fn);
    } else {
      return null;
    }
  } else if (upvals.length === 0) {
    return new DivertTarget(new Divert([new Identifier(synthName)]), true);
  }
  return buildClosureExpression(
    synthName,
    upvals,
    userArity,
    capturedPlaces(bodyLocalReads, ctx),
    places,
  );
}
