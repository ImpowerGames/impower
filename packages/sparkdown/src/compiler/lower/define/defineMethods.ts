import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import { Argument } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Argument";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { Function } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/Function";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { withMessageLines } from "../../diagnostics/compilerDiagnostics";
import {
  danglingDots,
  defineMemberContent,
  defineStatementLast,
  defineStatementThrough,
  isDefineMethodCall,
  parenKeyText,
  propertyKeyNode,
  readsDefineProperty,
  readsDefineStatement,
} from "../../syntax/defineSyntax";
import { findOwnDeclarationName } from "../../syntax/luauTreeHelpers";
import { nodeNameSet } from "../../syntax/ruleNames";
import { checkerReadsOnTo } from "../../typecheck/LuauUnitNodes";
import { luauStatementErrors, type LuauStatementError } from "../../typecheck/luauStatementError";
import { nextLuauToken } from "../../typecheck/readLuauAst";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext, SiblingSubFlowInfo } from "../context";
import { findChildByName } from "../display/alternators";
import { recordCaptureRead } from "../expression/bindings";
import { asOneValue, containerValueNodes, lowerExpression } from "../expression/lowerExpression";
import {
  buildClosureExpression,
  declaredLocalsFrame,
  freeVariables,
  readBodyAst,
  reportBodySyntaxErrors,
  reportReadingErrors,
} from "../expression/lowerFunction";
import { lowerStatements } from "../lower";
import { functionBindings, lowerArguments, syntheticId } from "../luau/functionBindings";
import {
  getFunctionBodyContent,
  methodSyntaxErrors,
  positionAt,
  rangeOf,
  readBlockAst,
  readExpressionAst,
} from "../luau/luauAst";
import { reportErasedConstErrors } from "../luau/publishesConst";
import { closeFunctionBody, openFunctionBody } from "../memo/statementShape";
import { validateAssignmentValue } from "../validation/validateAssignmentValue";
import { isTrivia, makeSource } from "../validation/validateDefineStructure";
import { stampDebugMetadata } from "../weave/debugMetadata";
import {
  ASSIGNMENT_RHS_SKIP,
  BLOCK_SEPARATORS,
  type DefineKey,
  type DefineProperty,
  type DefineValue,
  type PropertyValues,
  VALUE_ENDS,
  constantBracketKey,
  fieldEndLine,
  findAssignmentValueNode,
  modifiersOf,
  nameExpression,
  propertyValueNodes,
  propertyValuesOf,
  reportUnclosedBlock,
  reportUnseparated,
} from "./defineScalars";

const METHOD_BODY_SKIP: ReadonlySet<string> = nodeNameSet([
  "LuauFunctionDeclarationName",
  "LuauFunctionName",
  "LuauFunctionParameters",
  "LuauFunctionReturnType",
  "LuauGenericsDeclaration",
  "LuauComment",
]);

const DEFINE_CODE: ReadonlySet<string> = nodeNameSet([
  "LuauFunctionDefinition",
  "LuauAttributedFunctionValue",
  "LuauMethodDefinition",
  "LuauFunctionCall",
  "LuauChainedFunctionCall",
  "LuauSparkdownExplicitFunctionCall",
  "LuauSparkdownExplicitChainedFunctionCall",
]);

const DEFINE_STORY_TEXT_DIRECTIVE =
  "Property story text cannot hold a directive; write it on the line that shows the text.";

export function reportStoryTextDirectives(node: SyntaxNode, ctx: LowerContext): void {
  if (DEFINE_CODE.has(node.name)) return;
  if (node.name === "LuauStoryTextLiteral") {
    if (getDescendent(["ImageCommand", "AudioCommand"], node)) {
      ctx.diagnostics?.push({
        message: DEFINE_STORY_TEXT_DIRECTIVE,
        severity: ErrorType.Error,
        source: makeSource(node.from, node.to, ctx),
      });
    }
    return;
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    reportStoryTextDirectives(child, ctx);
  }
}

export function reportDefineStatement(
  start: SyntaxNode,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
  whole = false,
): SyntaxNode {
  let last = defineStatementLast(start, whole);
  const read = (from: number, to: number) => ctx.read(from, to);
  if (!readsDefineStatement(start, read)) return last;
  const lineOf = (pos: number) => ctx.lineNumber(pos);
  let errors: LuauStatementError[];
  for (;;) {
    const reading = luauStatementErrors(start, start.from, read, last.to, ctx.documentText);
    const through = defineStatementThrough(last, reading.to, read, lineOf);
    if (through === last) {
      errors = reading.errors;
      break;
    }
    last = through;
  }
  reportStatementErrors(start, last, errors, ctx, structureErrors);
  return last;
}

export function reportDefineProperty(
  propNode: SyntaxNode,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
  valuesOf: () => PropertyValues,
): number | null {
  if (!readsDefineProperty(propNode)) return null;
  const { opNode, consumed, reading } = valuesOf();
  const last = consumed[consumed.length - 1];
  if (!last || (!findAssignmentValueNode(opNode ?? null) && last.to <= propNode.to)) return null;
  const value = reading ?? readExpressionAst(consumed, ctx);
  if (value && value.source.errors.length === 0) return null;
  const end = Math.max(propNode.to, last.to);
  const colon = getDescendent("LuauStructInvalidColon", propNode);
  const withEquals = (text: string, from: number) =>
    colon && colon.from >= from && colon.from < from + text.length
      ? text.slice(0, colon.from - from) + "=" + text.slice(colon.from - from + 1)
      : text;
  const read = (from: number, to: number) => withEquals(ctx.read(from, to), from);
  const documentText = colon
    ? () => withEquals(ctx.documentText?.() ?? ctx.read(0, end), 0)
    : ctx.documentText;
  const { errors } = luauStatementErrors(propNode, propNode.from, read, end, documentText);
  if (errors.length === 0 && value) return null;
  reportStatementErrors(
    propNode,
    last.from >= propNode.to ? last : propNode,
    errors,
    ctx,
    structureErrors,
  );
  return end;
}

function sameRange(
  a:
    | {
        startLineNumber: number;
        endLineNumber: number;
        startCharacterNumber: number;
        endCharacterNumber: number;
      }
    | null
    | undefined,
  b: {
    startLineNumber: number;
    endLineNumber: number;
    startCharacterNumber: number;
    endCharacterNumber: number;
  },
): boolean {
  return (
    !!a &&
    a.startLineNumber === b.startLineNumber &&
    a.endLineNumber === b.endLineNumber &&
    a.startCharacterNumber === b.startCharacterNumber &&
    a.endCharacterNumber === b.endCharacterNumber
  );
}

function reportStatementErrors(
  start: SyntaxNode,
  last: SyntaxNode,
  errors: LuauStatementError[],
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
): void {
  const read = (from: number, to: number) => ctx.read(from, to);
  const dotErrorsAt = new Set<number>();
  let dotAtEnd = false;
  const dots = danglingDots(start, last);
  if (dots.length > 0) {
    let root = start;
    while (root.parent) root = root.parent;
    const documentText = ctx.documentText?.() ?? ctx.read(0, root.to);
    for (const dot of dots) {
      const after = nextLuauToken(dot.to, documentText);
      if (checkerReadsOnTo(dot, after?.from, read)) continue;
      if (after) dotErrorsAt.add(after.from);
      else dotAtEnd = true;
    }
  }
  const dotError = (error: LuauStatementError) =>
    // value-level: the message of an error Luau's reading returned.
    error.message.startsWith("Expected identifier, got ") &&
    (dotErrorsAt.has(error.from) || (dotAtEnd && error.message === "Expected identifier, got <eof>"));
  for (const error of errors) {
    if (dotError(error)) continue;
    const source = {
      fileName: null,
      filePath: ctx.filePath ?? null,
      startLineNumber: ctx.lineNumber(error.from) + 1,
      endLineNumber: ctx.lineNumber(error.to) + 1,
      startCharacterNumber: ctx.characterNumber(error.from) + 1,
      endCharacterNumber: ctx.characterNumber(error.to) + 1,
    };
    if (structureErrors.some((reported) => sameRange(reported.source, source))) continue;
    const shift = positionAt(error.from, ctx).line - ctx.lineNumber(error.from);
    let namesLine = false;
    const message = withMessageLines(error.message, (line) => {
      namesLine = true;
      return line - shift;
    });
    ctx.diagnostics?.push({
      message,
      severity: ErrorType.Error,
      source,
      ...(namesLine ? { messageLinesInChunk: true as const } : {}),
    });
  }
}

export function defineMethodReads(defineNode: SyntaxNode, ctx: LowerContext): string[] {
  const reads = new Set<string>();
  const content = defineMemberContent(defineNode);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    const declName =
      child.name === "LuauFunctionDefinition" ? findOwnDeclarationName(child) : null;
    const isMethod =
      (child.name === "LuauMethodDefinition" &&
        !isDefineMethodCall(child, (pos) => ctx.lineNumber(pos)) &&
        !!getDescendent("LuauFunctionName", child)) ||
      (!!declName && !!getDescendent("LuauFunctionName", declName));
    const body = isMethod ? getFunctionBodyContent(child) : null;
    if (!body) continue;
    const params = lowerArguments(child, ctx)
      .filter((a) => !a.isVararg)
      .map((a) => a.identifier?.name ?? "");
    const reading = readBodyAst(body, METHOD_BODY_SKIP, ctx);
    const free = freeVariables(["self", ...params], reading?.unit.root ?? null, ctx, {
      node: child,
      unscoped: true,
    });
    for (const name of free) reads.add(name);
  }
  return [...reads];
}

function reportMethodSyntaxErrors(
  node: SyntaxNode,
  content: SyntaxNode,
  headerIsRead: boolean,
  ctx: LowerContext,
): void {
  let bodyStart = content.firstChild;
  while (bodyStart && METHOD_BODY_SKIP.has(bodyStart.name)) bodyStart = bodyStart.nextSibling;
  const reportFrom = headerIsRead ? node.from : bodyStart?.from;
  if (reportFrom === undefined) return;
  const errors =
    node.name === "LuauMethodDefinition"
      ? methodSyntaxErrors(node, ctx)
      : (readBlockAst([node], ctx)?.unit.errors ?? []);
  reportBodySyntaxErrors(errors, ctx, reportFrom);
}

function registerHoistedMethod(fn: Function, ctx: LowerContext): boolean {
  const stack = ctx.functionScopeStack;
  const enclosingScope = stack && stack.length > 0 ? stack[stack.length - 1] : null;
  if (enclosingScope) {
    enclosingScope.push(fn);
    return true;
  }
  if (ctx.hoistedKnots) {
    ctx.hoistedKnots.push(fn);
    return true;
  }
  return false;
}

export function lowerDefineMethod(
  _methodName: string,
  node: SyntaxNode,
  ctx: LowerContext,
  headerIsRead: boolean,
  cellName: (local: string) => string,
): { closure: Expression; cells: { cell: string; local: string }[] } | null {
  const content = getFunctionBodyContent(node);
  if (!content) return null;

  const synthName = `__define_fn_${syntheticId(node.from, ctx)}`;
  const userArgs = lowerArguments(node, ctx);
  const params = userArgs.filter((a) => !a.isVararg).map((a) => a.identifier?.name ?? "");
  const reading = readBodyAst(content, METHOD_BODY_SKIP, ctx);
  const atTopLevel = !ctx.functionScopeStack?.length;
  const defineReads: string[] = [];
  const upvals = freeVariables(params, reading?.unit.root ?? null, ctx, {
    node,
    defineReads: atTopLevel ? defineReads : undefined,
  }).filter((n) => n !== "self");
  recordCaptureRead(ctx, upvals);
  const finalArgs: Argument[] = [
    ...upvals.map((n) => new Argument(new Identifier(n), false, false, false, true)),
    new Argument(new Identifier("self"), false, false),
    ...userArgs,
  ];

  const nested: ParsedObject[] = [];
  const bodyAst = reading?.unit.root ?? null;
  const bindings = functionBindings(
    [{ name: "self" }, ...params.map((name) => ({ name }))],
    bodyAst,
    ctx,
    content.from,
  );
  const hoistedDecls: ParsedObject[] = [];
  ctx.functionScopeStack?.push(nested);
  ctx.functionBindingsStack?.push(bindings);
  ctx.declaredLocalsStack?.push(declaredLocalsFrame(["self", ...params], bodyAst, bindings, ctx));
  ctx.siblingSubFlowNamesStack?.push(new Map<string, SiblingSubFlowInfo>());
  const shape = openFunctionBody(ctx, node);
  const body = lowerStatements(content, ctx, METHOD_BODY_SKIP, shape);
  if (reading) reportErasedConstErrors(reading.unit.root, node, ctx);
  reportMethodSyntaxErrors(node, content, headerIsRead, ctx);
  ctx.siblingSubFlowNamesStack?.pop();
  ctx.functionBindingsStack?.pop();
  ctx.declaredLocalsStack?.pop();
  ctx.functionScopeStack?.pop();

  const fn = new Function(new Identifier(synthName), [...hoistedDecls, ...body, ...nested], finalArgs);
  closeFunctionBody(ctx, shape, fn, node, hoistedDecls);
  stampDebugMetadata([fn], node.from, node.to, ctx);
  if (!registerHoistedMethod(fn, ctx)) return null;

  const userArity = 1 + userArgs.filter((a) => !a.isVararg).length;
  const cells = atTopLevel ? [] : upvals.map((local) => ({ cell: cellName(local), local }));
  return {
    closure: buildClosureExpression(
      synthName,
      atTopLevel ? upvals : cells.map(({ cell }) => cell),
      userArity,
    ),
    cells,
  };
}

const readParenKey = (keyNode: SyntaxNode, ctx: LowerContext): string =>
  parenKeyText(keyNode, (from, to) => ctx.read(from, to));

function readBracketKey(indexNode: SyntaxNode, ctx: LowerContext): DefineKey | null {
  const key = readExpressionAst(containerValueNodes(indexNode), ctx);
  if (key) reportReadingErrors(key.source.errors, indexNode, ctx, "string");
  const constant = constantBracketKey(key?.expr, ctx);
  if (constant) return constant;
  if (!key) return null;
  const keyExpr = lowerExpression(key.expr, key.source, ctx);
  if (!keyExpr) return null;
  stampDebugMetadata([keyExpr], indexNode.from, indexNode.to, ctx);
  return { name: "", keyExpr };
}

function reportUnreadValueErrors(propNode: SyntaxNode, ctx: LowerContext): void {
  const { consumed } = propertyValueNodes(propNode, ctx);
  const reading = consumed.length > 0 ? readExpressionAst(consumed, ctx) : null;
  if (!reading) return;
  reportReadingErrors(reading.source.errors, consumed[0]!, ctx, "string");
}

function readBlockProperty(
  propNode: SyntaxNode,
  assignment: SyntaxNode,
  ctx: LowerContext,
): DefineProperty | null {
  const keyNode = propertyKeyNode(propNode);
  const content = findChildByName(assignment, "LuauDefineBlockAssignment_content");
  const block = content ? findChildByName(content, "LuauDefineBlock") : null;
  if (!keyNode || !block) return null;
  const key: DefineKey | null =
    keyNode.name === "LuauDefineParenKey"
      ? { name: readParenKey(keyNode, ctx) }
      : keyNode.name === "LuauTableIndexDeclaration"
        ? readBracketKey(keyNode, ctx)
        : { name: ctx.read(keyNode.from, keyNode.to) };
  if (!key) return null;
  const expr = lowerDefineBlock(block, ctx);
  stampDebugMetadata([expr], block.from, block.to, ctx);
  return {
    name: key.name,
    ...(key.nameBytes ? { nameBytes: key.nameBytes } : {}),
    ...(key.keyExpr ? { key: key.keyExpr } : {}),
    expr,
    ...modifiersOf(propNode, ctx),
    node: propNode,
    value: null,
  };
}

function lowerDefineBlock(block: SyntaxNode, ctx: LowerContext): ObjectExpression {
  reportUnclosedBlock(block, ctx);
  const content = findChildByName(block, "LuauDefineBlock_content");
  const entries: ObjectExpressionEntry[] = [];
  let index = 1;
  let spreadsLast = false;
  let openLine: number | null = null;
  const startEntry = (node: SyntaxNode) => {
    if (openLine !== null && openLine === ctx.lineNumber(node.from)) reportUnseparated(node, ctx);
  };
  const skipThrough = (first: SyntaxNode, end: number): SyntaxNode => {
    let last = first;
    while (last.nextSibling && last.nextSibling.from < end) last = last.nextSibling;
    return last;
  };
  let child = content?.firstChild ?? null;
  while (child) {
    if (BLOCK_SEPARATORS.has(child.name)) {
      openLine = null;
    } else if (child.name === "LuauPropertyDefinition") {
      startEntry(child);
      const valuesOf = propertyValuesOf(child, ctx);
      const readEnd = reportDefineProperty(child, ctx, [], valuesOf);
      const prop = readPropertyDefinition(child, ctx, readEnd !== null, valuesOf);
      if (prop) {
        entries.push(
          new ObjectExpressionEntry(
            prop.key ?? (prop.nameBytes ? nameExpression(prop.name, prop.nameBytes) : prop.name),
            asOneValue(prop.expr),
          ),
        );
        spreadsLast = false;
      }
      const end = prop
        ? prop.value
          ? rangeOf(prop.value.expr.location, ctx).to
          : child.to
        : readEnd;
      if (end !== null) child = skipThrough(child, end);
      openLine = fieldEndLine(child.from, child.to, ctx);
    } else if (child.name === "LuauDefineBlock") {
      startEntry(child);
      entries.push(new ObjectExpressionEntry(index++, lowerDefineBlock(child, ctx)));
      spreadsLast = true;
      openLine = ctx.lineNumber(child.to);
    } else if (!isTrivia(child)) {
      startEntry(child);
      const candidates: SyntaxNode[] = [];
      for (let next: SyntaxNode | null = child; next; next = next.nextSibling) {
        if (VALUE_ENDS.has(next.name) || next.name === "LuauPropertyDefinition" || next.name === "Newline") {
          break;
        }
        candidates.push(next);
      }
      const reading = readExpressionAst(candidates, ctx);
      if (reading) {
        reportReadingErrors(reading.source.errors, child, ctx, "expression");
        const value = lowerExpression(reading.expr, reading.source, ctx);
        if (value) {
          entries.push(new ObjectExpressionEntry(index++, value));
          spreadsLast = true;
        }
        child = skipThrough(child, rangeOf(reading.expr.location, ctx).to);
      }
      openLine = ctx.lineNumber(child.to);
    }
    child = child.nextSibling;
  }
  return new ObjectExpression(entries, spreadsLast);
}

export interface PropertyKeyAndValue {
  key: DefineKey;
  values: PropertyValues;
  reading: ReturnType<typeof readExpressionAst<SyntaxNode>>;
}

export function readPropertyKeyAndValue(
  propNode: SyntaxNode,
  ctx: LowerContext,
  reported: boolean,
  valuesOf: () => PropertyValues,
): PropertyKeyAndValue | null {
  const own = findChildByName(propNode, "LuauPropertyDefinition_content");
  const parenAssignment = own ? findChildByName(own, "LuauDefineParenKeyAssignment") : null;
  const bracketAssignment = own ? findChildByName(own, "LuauBracketKeyAssignment") : null;
  let key: DefineKey | null;
  if (parenAssignment) {
    const keyNode = propertyKeyNode(propNode);
    if (!keyNode) return null;
    key = { name: readParenKey(keyNode, ctx) };
  } else if (bracketAssignment) {
    const indexNode = getDescendent("LuauTableIndexDeclaration", bracketAssignment);
    key = indexNode ? readBracketKey(indexNode, ctx) : null;
    if (!key) {
      if (!reported) reportUnreadValueErrors(propNode, ctx);
      return null;
    }
  } else {
    const begin = findChildByName(propNode, "LuauPropertyDefinition_begin");
    const keywordKey = begin ? getDescendent("LuauDefineKeywordKey", begin) : null;
    const variableAssignment = keywordKey
      ? null
      : getDescendent(["LuauVariableAssignment", "LuauPropertyColonAssignment"], propNode);
    const nameNode =
      keywordKey ??
      (variableAssignment ? getDescendent("LuauVariableName", variableAssignment) : null);
    if (!nameNode) {
      if (!reported) reportUnreadValueErrors(propNode, ctx);
      return null;
    }
    key = { name: ctx.read(nameNode.from, nameNode.to) };
  }
  const values = valuesOf();
  const { opNode, consumed } = values;
  const reading = values.reading ?? readExpressionAst(consumed, ctx);
  if (reading && !reported) reportReadingErrors(reading.source.errors, consumed[0]!, ctx, "string");
  if (
    opNode &&
    !reported &&
    consumed.every(isTrivia) &&
    (!reading || reading.source.errors.length > 0)
  ) {
    validateAssignmentValue(opNode, ctx);
  }
  return { key, values, reading };
}

export function readPropertyDefinition(
  propNode: SyntaxNode,
  ctx: LowerContext,
  reported: boolean,
  valuesOf: () => PropertyValues,
): DefineProperty | null {
  const own = findChildByName(propNode, "LuauPropertyDefinition_content");
  const blockAssignment = own ? findChildByName(own, "LuauDefineBlockAssignment") : null;
  if (blockAssignment) return readBlockProperty(propNode, blockAssignment, ctx);
  const parts = readPropertyKeyAndValue(propNode, ctx, reported, valuesOf);
  if (!parts) return null;
  const { name, nameBytes, keyExpr } = parts.key;
  const { opNode, consumed } = parts.values;
  const reading = parts.reading;
  const expr = reading ? lowerExpression(reading.expr, reading.source, ctx) : null;
  if (!expr || !reading) return null;
  const value: DefineValue = {
    expr: reading.expr,
    source: reading.source,
    isLuau: reading.source.errors.length === 0,
    nodes: consumed.filter((n) => !ASSIGNMENT_RHS_SKIP.has(n.name) && !n.name.endsWith("Comment")),
  };
  const valueNode = findAssignmentValueNode(opNode ?? null);
  if (valueNode && opNode) {
    stampDebugMetadata([expr], valueNode.from, opNode.to, ctx);
  }
  const { scope, access } = modifiersOf(propNode, ctx);
  return {
    name,
    ...(nameBytes ? { nameBytes } : {}),
    ...(keyExpr ? { key: keyExpr } : {}),
    expr,
    scope,
    access,
    node: propNode,
    value,
  };
}
