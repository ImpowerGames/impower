import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { isExplicitRuleName } from "../../utils/explicitRuleNames";
import { nodeNameSet } from "../../utils/nodeNameSet";
import { luauStatementErrors, type LuauStatementError } from "../../utils/luauStatementError";
import {
  danglingDots,
  defineStatementLast,
  defineStatementThrough,
  isDefineMember,
  isDefineStatementStart,
  readsDefineProperty,
  readsDefineStatement,
} from "../../utils/defineStatement";
import { nextLuauToken } from "../../typecheck/readLuauAst";
import { checkerReadsOnTo } from "../../typecheck/LuauUnitNodes";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import { setStructField } from "../../../runtime/StructDefinition";
import { ConfigVariable } from "../utils/configVariable";
import { type SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { Argument } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Argument";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NumberExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
  type ObjectExpressionKey,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import { Function } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Flow/Function";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { StructDefinition } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Struct/StructDefinition";
import { StructPropertyDefinition } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Struct/StructPropertyDefinition";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import {
  DefineCellBinding,
  defineCellName,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefineCellBinding";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import type { CompiledBlock, InkDiagnostic } from "../../classes/annotators/CompilationAnnotator";
import type { SparkdownSyntaxNodeRef } from "../../types/SparkdownSyntaxNodeRef";
import type { LowerContext, SiblingSubFlowInfo } from "../context";
import {
  AstExpr,
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGroup,
  AstExprSparkdownInterpString,
  AstExprSparkdownRegex,
  AstExprSparkdownStoryText,
  AstExprTable,
  AstExprUnary,
  BinaryOp,
  QuoteStyle,
  UnaryOp,
} from "../../typecheck/Ast";
import { recordCaptureRead } from "../expression/bindings";
import {
  asOneValue,
  containerValueNodes,
  lowerExpression,
  pathNames,
} from "../expression/lowerExpression";
import { defineBody, defineHeader, defineKindNode, defineMemberContent, defineParentNode, isWithDefine, parenKeyText, propertyKeyNode } from "../../utils/defineParts";
import {
  luauEscapedBytes,
  processLuauEscapes,
  stripQuotes,
} from "../../utils/stringLiteralValue";
import { luauStringText } from "../../../program/luauBytes";
import {
  buildClosureExpression,
  declaredLocalsFrame,
  freeVariables,
  readBodyAst,
  reportBodySyntaxErrors,
  reportReadingErrors,
} from "../expression/lowerFunction";
import { methodSyntaxErrors, positionAt, rangeOf, readBlockAst, readExpressionAst, readPlainValueAst, type LuauSource } from "../utils/luauAst";
import { withMessageLines } from "../../typecheck/messageLines";
import { lowerStatements } from "../lower";
import { findChildByName } from "../utils/alternatorArms";
import { identifierAt, stampDebugMetadata } from "../utils/debugMetadata";
import { findOwnDeclarationName } from "../utils/findOwnDeclarationName";
import { isDefineMethodCall } from "../../utils/defineMethodCall";
import { getFunctionBodyContent } from "../utils/getFunctionBodyContent";
import { lowerArguments } from "../utils/lowerArguments";
import { validateAssignmentValue } from "../utils/validateAssignmentValue";
import { isTrivia, makeSource, validateDefineStructure } from "../utils/validateDefineStructure";
import { blockIsClosed, blockOpenBrace } from "../utils/structBodyEntries";
import { wrapInWeave } from "../utils/wrapInWeave";
import { KEYFRAMES_KEY } from "./lowerStructBodyTyped";
import { functionBindings } from "../utils/functionBindings";
import { reportErasedConstErrors } from "../utils/publishesConst";
import { syntheticId } from "../utils/documentTag";
import { staticStoryText } from "../expression/lowerStoryText";
import { storyTextData, storyTextOf } from "../../../display/storyParts";
import { PartsExpression, pieceObjects, staticStoryParts } from "../utils/partObjects";
import {
  closeFunctionBody,
  openFunctionBody,
} from "../utils/statementShape";

interface DefineProperty {
  name: string;
  nameBytes?: Uint8Array;
  key?: Expression;
  expr: Expression;
  scope: string;
  access: string;
  node: SyntaxNode;
  value: DefineValue | null;
}

interface DefineValue {
  expr: AstExpr;
  source: LuauSource;
  isLuau: boolean;
  nodes: SyntaxNode[];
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

type PropertyValues = ReturnType<typeof propertyValueNodes<SyntaxNode>>;

export function propertyValuesOf(propNode: SyntaxNode, ctx: LowerContext): () => PropertyValues {
  let values: PropertyValues | undefined;
  return () => (values ??= propertyValueNodes(propNode, ctx));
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
  const documentText = colon ? () => withEquals(ctx.documentText?.() ?? ctx.read(0, end), 0) : ctx.documentText;
  const { errors } = luauStatementErrors(propNode, propNode.from, read, end, documentText);
  if (errors.length === 0 && value) return null;
  reportStatementErrors(propNode, last.from >= propNode.to ? last : propNode, errors, ctx, structureErrors);
  return end;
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
    ctx.diagnostics?.push({ message, severity: ErrorType.Error, source, ...(namesLine ? { messageLinesInChunk: true as const } : {}) });
  }
}

function sameRange(
  a: { startLineNumber: number; endLineNumber: number; startCharacterNumber: number; endCharacterNumber: number } | null | undefined,
  b: { startLineNumber: number; endLineNumber: number; startCharacterNumber: number; endCharacterNumber: number },
): boolean {
  return (
    !!a &&
    a.startLineNumber === b.startLineNumber &&
    a.endLineNumber === b.endLineNumber &&
    a.startCharacterNumber === b.startCharacterNumber &&
    a.endCharacterNumber === b.endCharacterNumber
  );
}

function coerceScalarLiteral(value: DefineValue | null, ctx: LowerContext): unknown {
  if (!value) return undefined;
  const first = value.nodes[0];
  const last = value.nodes[value.nodes.length - 1];
  if (!first || !last) return undefined;
  if (ctx.lineNumber(first.from) !== ctx.lineNumber(last.to)) return undefined;
  if (!value.isLuau) return ctx.read(first.from, last.to).trim();
  let expr = value.expr;
  while (expr instanceof AstExprGroup) expr = expr.expr;
  const range = rangeOf(expr.location, ctx);
  const text = ctx.read(range.from, range.to);
  if (expr instanceof AstExprConstantString) {
    if (expr.quoteStyle === QuoteStyle.QuotedRaw) return undefined;
    return processLuauEscapes(stripQuotes(text));
  }
  if (expr instanceof AstExprSparkdownInterpString) {
    return processLuauEscapes(stripQuotes(text));
  }
  if (expr instanceof AstExprSparkdownStoryText) {
    const parts = staticStoryText(expr, ctx);
    return parts && !parts.some((part) => part.kind === "directive") ? storyTextData(parts) : undefined;
  }
  if (expr instanceof AstExprConstantBool) return expr.value;
  if (expr instanceof AstExprConstantNumber) {
    return expr.malformed ? text : expr.value;
  }
  if (
    expr instanceof AstExprUnary &&
    expr.op === UnaryOp.Minus &&
    expr.expr instanceof AstExprConstantNumber &&
    !expr.expr.malformed
  ) {
    return -expr.expr.value;
  }
  if (
    expr instanceof AstExprSparkdownRegex ||
    expr instanceof AstExprTable ||
    expr instanceof AstExprCall ||
    expr instanceof AstExprFunction ||
    (expr instanceof AstExprBinary && expr.op === BinaryOp.Concat)
  ) {
    return undefined;
  }
  if (pathNames(expr)?.length === 2) return undefined;
  return text;
}

const nameExpression = (name: string, bytes?: Uint8Array): StringExpression =>
  new StringExpression([bytes ? Text.ofBytes({ bytes, raw: true }) : new Text(name)]);

function structRefPath(expr: VariableReference): [string, string] | null {
  const path = expr.path;
  if (path.length === 1) return ["", path[0] ?? ""];
  if (path.length === 2) return [path[0] ?? "", path[1] ?? ""];
  return null;
}

function contextKey(key: ObjectExpressionKey): string | null {
  if (typeof key === "number") return String(key);
  if (typeof key === "string") return key;
  return key instanceof StringExpression && key.isSingleString ? key.toString() : null;
}

function holdsStructRef(expr: Expression | null): boolean {
  if (expr instanceof VariableReference) return structRefPath(expr) !== null;
  return expr instanceof ObjectExpression && expr.entries.some((entry) => holdsStructRef(entry.value));
}

function withStructRefs(expr: Expression | null): Expression | null {
  if (expr instanceof NumberExpression) {
    return new NumberExpression(expr.value, expr.subtype);
  }
  if (expr instanceof StringExpression) {
    return expr.isSingleString ? nameExpression(expr.toString(), expr.bytes ?? undefined) : null;
  }
  if (expr instanceof PartsExpression) {
    const parts = staticStoryParts(expr);
    return parts ? new PartsExpression(pieceObjects(parts)) : null;
  }
  if (expr instanceof VariableReference) {
    const path = structRefPath(expr);
    return (
      path &&
      new ObjectExpression([
        new ObjectExpressionEntry("$type", nameExpression(path[0])),
        new ObjectExpressionEntry("$name", nameExpression(path[1])),
      ])
    );
  }
  if (expr instanceof ObjectExpression) {
    const entries: ObjectExpressionEntry[] = [];
    for (const entry of expr.entries) {
      const key = entry.key instanceof Expression ? withStructRefs(entry.key) : entry.key;
      const value = withStructRefs(entry.value);
      if (!(key instanceof StringExpression || typeof key === "string" || typeof key === "number") || !value) {
        return null;
      }
      entries.push(new ObjectExpressionEntry(key, value));
    }
    return new ObjectExpression(entries, expr.spreadsLast);
  }
  return null;
}

function expressionToContextValue(expr: Expression | null): unknown {
  if (!expr) return undefined;
  if (expr instanceof NumberExpression) {
    return expr.value;
  }
  if (expr instanceof StringExpression) {
    return expr.isSingleString ? expr.toString() : undefined;
  }
  if (expr instanceof PartsExpression) {
    const parts = staticStoryParts(expr);
    return parts && !parts.some((part) => part.kind === "directive") ? storyTextData(parts) : undefined;
  }
  if (expr instanceof VariableReference) {
    const path = structRefPath(expr);
    return path ? { $type: path[0], $name: path[1] } : undefined;
  }
  if (expr instanceof ObjectExpression) {
    const entries = expr.entries;
    if (entries.length === 0) {
      return {};
    }
    let isArray = true;
    for (let i = 0; i < entries.length; i += 1) {
      if (entries[i]!.key !== i + 1) {
        isArray = false;
        break;
      }
    }
    if (isArray) {
      const arr: unknown[] = [];
      for (const entry of entries) {
        const value = expressionToContextValue(entry.value);
        if (value === undefined) return undefined;
        arr.push(value);
      }
      return arr;
    }
    const obj: Record<string, unknown> = {};
    for (const entry of entries) {
      const key = contextKey(entry.key);
      if (key === null) return undefined;
      const value = expressionToContextValue(entry.value);
      if (value === undefined) return undefined;
      setStructField(obj, key, value);
    }
    return obj;
  }
  return undefined;
}

function isMapTable(expr: Expression): boolean {
  return (
    expr instanceof ObjectExpression &&
    !(
      expr.entries.length > 0 &&
      expr.entries.every((entry, i) => entry.key === i + 1)
    )
  );
}

export function contextValueToExpression(value: unknown): Expression {
  if (value instanceof ConfigVariable) {
    return value.expression;
  }
  if (typeof value === "boolean") {
    return new NumberExpression(value, "bool");
  }
  if (typeof value === "number") {
    return new NumberExpression(value, Number.isInteger(value) ? "int" : "float");
  }
  if (typeof value === "string") {
    return new StringExpression([new Text(value)]);
  }
  const storyText = storyTextOf(value);
  if (storyText) {
    return new PartsExpression(pieceObjects(storyText));
  }
  if (Array.isArray(value)) {
    return new ObjectExpression(
      value.map(
        (v, i) =>
          new ObjectExpressionEntry(i + 1, contextValueToExpression(v)),
      ),
    );
  }
  if (value && typeof value === "object") {
    return new ObjectExpression(
      Object.entries(value as Record<string, unknown>).map(
        ([k, v]) => new ObjectExpressionEntry(k, contextValueToExpression(v)),
      ),
    );
  }
  return new ObjectExpression([]);
}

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

const DEFINE_STORY_TEXT_DIRECTIVE = "Property story text cannot hold a directive; write it on the line that shows the text.";

function reportStoryTextDirectives(node: SyntaxNode, ctx: LowerContext): void {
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
  for (let child = node.firstChild; child; child = child.nextSibling) reportStoryTextDirectives(child, ctx);
}

export function lowerLuauDefine(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const structureErrors = validateDefineStructure(nodeRef.node, ctx);
  ctx.diagnostics?.push(...structureErrors);
  reportStoryTextDirectives(nodeRef.node, ctx);
  const header = defineHeader(nodeRef.node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : null;

  const headerLine = ctx.lineNumber(nodeRef.node.from);
  const body = defineBody(nodeRef.node);
  const inBody = (node: SyntaxNode) => !!body || ctx.lineNumber(node.from) !== headerLine;
  const memberContent = defineMemberContent(nodeRef.node);
  let firstMember = body || isWithDefine(nodeRef.node) ? null : (memberContent?.firstChild ?? null);
  while (firstMember && isBlockTrivia(firstMember)) firstMember = firstMember.nextSibling;
  const content = firstMember?.name === "LuauTable" ? null : memberContent;
  const properties: DefineProperty[] = [];
  const methodNodes: { name: string; node: SyntaxNode }[] = [];
  if (content) {
    let child = content.firstChild;
    let openLine: number | null = null;
    while (child) {
      if (BLOCK_SEPARATORS.has(child.name)) {
        openLine = null;
      } else if (child.name === "LuauPropertyDefinition") {
        if (body && openLine === ctx.lineNumber(child.from)) reportUnseparated(child, ctx);
        const valuesOf = propertyValuesOf(child, ctx);
        const readEnd = inBody(child) ? reportDefineProperty(child, ctx, structureErrors, valuesOf) : null;
        const prop = nameNode ? readPropertyDefinition(child, ctx, readEnd !== null, valuesOf) : null;
        if (prop) properties.push(prop);
        const end = prop ? (prop.value ? rangeOf(prop.value.expr.location, ctx).to : child.to) : readEnd;
        if (end !== null) {
          while (child.nextSibling && child.nextSibling.from < end) child = child.nextSibling;
        }
        openLine = fieldEndLine(child.from, Math.max(end ?? child.to, child.to), ctx);
        child = child.nextSibling;
        continue;
      } else if (!isBlockTrivia(child)) {
        openLine = null;
      }
      if (isDefineMethodCall(child, (pos) => ctx.lineNumber(pos))) {
        if (inBody(child)) child = reportDefineStatement(child, ctx, structureErrors, true);
      } else if (child.name === "LuauMethodDefinition") {
        const methodNameNode = getDescendent("LuauFunctionName", child);
        if (methodNameNode) {
          methodNodes.push({
            name: ctx.read(methodNameNode.from, methodNameNode.to),
            node: child,
          });
        }
      } else if (child.name === "LuauFunctionDefinition") {
        const declName = findOwnDeclarationName(child);
        const fnNameNode = declName
          ? getDescendent("LuauFunctionName", declName)
          : null;
        if (fnNameNode) {
          methodNodes.push({
            name: ctx.read(fnNameNode.from, fnNameNode.to),
            node: child,
          });
        } else if (inBody(child)) {
          child = reportDefineStatement(child, ctx, structureErrors);
        }
      } else if (inBody(child) && isDefineStatementStart(child, (pos) => ctx.lineNumber(pos))) {
        child = reportDefineStatement(child, ctx, structureErrors);
      }
      child = child.nextSibling;
    }
  }
  if (!nameNode) return {};
  const nameIdentifier = identifierAt(nameNode, ctx);

  const kindNode = defineKindNode(nodeRef.node);
  const kindIdentifier = kindNode ? identifierAt(kindNode, ctx) : null;
  const parentNode = defineParentNode(nodeRef.node);
  const parentIdentifier = parentNode ? identifierAt(parentNode, ctx) : null;
  const defineType = (kindIdentifier ?? nameIdentifier).name;
  if (defineType === "animation") {
    for (const prop of properties) {
      if (!prop.key && prop.name === KEYFRAMES_KEY && isMapTable(prop.expr)) {
        prop.expr = new ObjectExpression([
          new ObjectExpressionEntry(1, prop.expr),
        ]);
      }
    }
  }

  const entries: ObjectExpressionEntry[] = [];
  for (const prop of properties) {
    let entryExpr: Expression = prop.expr;
    if (coerceScalarLiteral(prop.value, ctx) === undefined && holdsStructRef(prop.expr)) {
      entryExpr = withStructRefs(prop.expr) ?? prop.expr;
    }
    entries.push(
      new ObjectExpressionEntry(
        prop.key ?? (prop.nameBytes ? nameExpression(prop.name, prop.nameBytes) : prop.name),
        entryExpr,
      ),
    );
  }
  const named = properties.filter((p) => !p.key);
  const cellBindings: DefineCellBinding[] = [];
  const defineEnd = findChildByName(nodeRef.node, "LuauDefine_end");
  const lentEnd = !body && !(defineEnd && getDescendent("LuauEndKeyword", defineEnd));
  for (const method of methodNodes) {
    const headerIsRead = !lentEnd || method !== methodNodes[methodNodes.length - 1];
    const lowered = lowerDefineMethod(method.name, method.node, ctx, headerIsRead, (local) =>
      defineCellName(
        kindIdentifier?.name ?? "",
        nameIdentifier.name ?? "",
        method.name,
        local,
      ),
    );
    if (lowered) {
      entries.push(new ObjectExpressionEntry(method.name, lowered.closure));
      for (const { cell, local } of lowered.cells) {
        cellBindings.push(new DefineCellBinding(cell, local));
      }
    }
  }
  const pushNameList = (key: string, props: DefineProperty[]) => {
    if (props.length === 0) return;
    entries.push(
      new ObjectExpressionEntry(
        key,
        new ObjectExpression(
          props.map(
            (p, i) => new ObjectExpressionEntry(i + 1, nameExpression(p.name, p.nameBytes)),
          ),
        ),
      ),
    );
  };
  pushNameList(
    "__storeProps",
    named.filter((p) => p.scope === "store"),
  );
  pushNameList(
    "__readProps",
    named.filter((p) => p.access === "read"),
  );
  pushNameList(
    "__writeProps",
    named.filter((p) => p.access === "write"),
  );

  const defineExpr = new FunctionCall(new Identifier("__def"), [
    new ObjectExpression(entries),
    new StringExpression([new Text(nameIdentifier.name ?? "")]),
    new StringExpression([new Text(kindIdentifier?.name ?? "")]),
    new StringExpression([new Text(parentIdentifier?.name ?? "")]),
  ]);

  let structDef: StructDefinition | null = null;
  if (kindIdentifier) {
    const propertyDefs = named.map(
      (p) => new StructPropertyDefinition(new Identifier(p.name), p.expr),
    );
    structDef = new StructDefinition(propertyDefs);
    structDef.name = nameIdentifier;
    structDef.type = kindIdentifier;
    structDef.asParent = parentIdentifier;
    structDef.identifier = nameIdentifier;
  }

  const declaration = new VariableAssignment({
    variableIdentifier: nameIdentifier,
    assignedExpression: defineExpr,
    ...(structDef ? { structDef } : {}),
    isGlobalDeclaration: true,
    isDefineDeclaration: true,
  });

  const block = wrapInWeave([declaration, ...cellBindings]);

  if (kindIdentifier) {
    const type = kindIdentifier.name ?? "";
    const name = nameIdentifier.name ?? "";
    const parent = parentIdentifier?.name ?? "";
    if (type && name) {
      const struct: Record<string, unknown> = { $type: type, $name: name, ...(parent ? { $extends: parent } : {}) };
      for (const prop of named) {
        let value =
          prop.expr instanceof VariableReference
            ? expressionToContextValue(prop.expr)
            : undefined;
        if (value === undefined) {
          value = coerceScalarLiteral(prop.value, ctx);
        }
        if (value === undefined) {
          value = expressionToContextValue(prop.expr);
        }
        if (value !== undefined) {
          setStructField(struct, prop.name, value);
        }
      }
      block.context = { [type]: { [name]: struct } };
    }
  } else {
    const type = nameIdentifier.name ?? "";
    if (type) {
      const struct: Record<string, unknown> = {
        $type: type,
        $name: "$default",
      };
      for (const prop of named) {
        let value = coerceScalarLiteral(prop.value, ctx);
        if (value === undefined) {
          value = expressionToContextValue(prop.expr);
        }
        if (value !== undefined) {
          setStructField(struct, prop.name, value);
        }
      }
      block.context = { [type]: { ["$default"]: struct } };
    }
  }

  return block;
}

export function defineMethodReads(
  defineNode: SyntaxNode,
  ctx: LowerContext,
): string[] {
  const reads = new Set<string>();
  const content = defineMemberContent(defineNode);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    const declName =
      child.name === "LuauFunctionDefinition" ? findOwnDeclarationName(child) : null;
    const isMethod =
      (child.name === "LuauMethodDefinition" && !isDefineMethodCall(child, (pos) => ctx.lineNumber(pos)) && !!getDescendent("LuauFunctionName", child)) ||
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

function lowerDefineMethod(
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
  const params = userArgs
    .filter((a) => !a.isVararg)
    .map((a) => a.identifier?.name ?? "");
  const reading = readBodyAst(content, METHOD_BODY_SKIP, ctx);
  const atTopLevel = !ctx.functionScopeStack?.length;
  const defineReads: string[] = [];
  const upvals = freeVariables(
    params,
    reading?.unit.root ?? null,
    ctx,
    { node, defineReads: atTopLevel ? defineReads : undefined },
  ).filter((n) => n !== "self");
  recordCaptureRead(ctx, upvals);
  const upvalArgs = upvals.map(
    (n) => new Argument(new Identifier(n), false, false, false, true),
  );
  const finalArgs: Argument[] = [
    ...upvalArgs,
    new Argument(new Identifier("self"), false, false),
    ...userArgs,
  ];

  const nested: ParsedObject[] = [];
  ctx.functionScopeStack?.push(nested);
  const bodyAst = reading?.unit.root ?? null;
  const bindings = functionBindings([{ name: "self" }, ...params.map((name) => ({ name }))], bodyAst, ctx, content.from);
  ctx.functionBindingsStack?.push(bindings);
  ctx.declaredLocalsStack?.push(declaredLocalsFrame(["self", ...params], bodyAst, bindings, ctx));
  const hoistedDecls: ParsedObject[] = [];
  const siblingSubFlows = new Map<string, SiblingSubFlowInfo>();
  ctx.siblingSubFlowNamesStack?.push(siblingSubFlows);
  const shape = openFunctionBody(ctx, node);
  const body = lowerStatements(content, ctx, METHOD_BODY_SKIP, shape);
  if (reading) reportErasedConstErrors(reading.unit.root, node, ctx);
  let bodyStart = content.firstChild;
  while (bodyStart && METHOD_BODY_SKIP.has(bodyStart.name)) bodyStart = bodyStart.nextSibling;
  const reportFrom = headerIsRead ? node.from : bodyStart?.from;
  if (reportFrom !== undefined) {
    const errors = node.name === "LuauMethodDefinition" ? methodSyntaxErrors(node, ctx) : readBlockAst([node], ctx)?.unit.errors ?? [];
    reportBodySyntaxErrors(errors, ctx, reportFrom);
  }
  ctx.siblingSubFlowNamesStack?.pop();
  ctx.functionBindingsStack?.pop();
  ctx.declaredLocalsStack?.pop();
  ctx.functionScopeStack?.pop();

  const fn = new Function(
    new Identifier(synthName),
    [...hoistedDecls, ...body, ...nested],
    finalArgs,
  );
  closeFunctionBody(ctx, shape, fn, node, hoistedDecls);
  stampDebugMetadata([fn], node.from, node.to, ctx);

  const stack = ctx.functionScopeStack;
  const enclosingScope =
    stack && stack.length > 0 ? stack[stack.length - 1] : null;
  if (enclosingScope) {
    enclosingScope.push(fn);
  } else if (ctx.hoistedKnots) {
    ctx.hoistedKnots.push(fn);
  } else {
    return null;
  }

  const userArity = 1 + userArgs.filter((a) => !a.isVararg).length;
  const cells = atTopLevel
    ? []
    : upvals.map((local) => ({ cell: cellName(local), local }));
  return {
    closure: buildClosureExpression(
      synthName,
      atTopLevel ? upvals : cells.map(({ cell }) => cell),
      userArity,
    ),
    cells,
  };
}

const ASSIGNMENT_RHS_SKIP: ReadonlySet<string> = nodeNameSet([
  "LuauAssignmentOperator",
  "ExtraWhitespace",
  "Whitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "Newline",
  "LuauComment",
]);

function findAssignmentValueNode(
  opNode: SyntaxNode | null,
): SyntaxNode | null {
  if (!opNode) return null;
  let content = opNode.firstChild;
  while (content) {
    if (isExplicitRuleName(content.name, "LuauAssignmentOperation_content")) break;
    content = content.nextSibling;
  }
  let child = (content ?? opNode).firstChild;
  while (child) {
    if (!ASSIGNMENT_RHS_SKIP.has(child.name)) return child;
    child = child.nextSibling;
  }
  return null;
}

function reportUnreadValueErrors(propNode: SyntaxNode, ctx: LowerContext): void {
  const { consumed } = propertyValueNodes(propNode, ctx);
  const reading = consumed.length > 0 ? readExpressionAst(consumed, ctx) : null;
  if (!reading) return;
  reportReadingErrors(reading.source.errors, consumed[0]!, ctx, "string");
}

export const VALUE_ENDS = nodeNameSet(["LuauDefineBlock", "LuauCommaSeparator", "LuauSemicolonSeparator"]);

export function propertyValueNodes<N extends SyntaxNodeLike>(
  propNode: N,
  ctx: LowerContext,
): {
  opNode: NodeOf<N> | undefined;
  consumed: NodeOf<N>[];
  reading: ReturnType<typeof readExpressionAst<NodeOf<N>>>;
} {
  const own = findChildByName(propNode, "LuauPropertyDefinition_content");
  const opNode = (own && ownAssignmentOperation(own)) ?? undefined;
  const valueNodes = (opNode ? containerValueNodes(opNode) : []) as NodeOf<N>[];
  const candidates = [...valueNodes];
  for (let next = propNode.nextSibling; next; next = next.nextSibling) {
    if (opNode && next.to <= opNode.to) continue;
    if (isDefineMember(next) || VALUE_ENDS.has(next.name)) break;
    candidates.push(next as NodeOf<N>);
  }
  const plain = valueNodes.some((node) => !isTrivia(node)) ? readPlainValueAst(candidates, ctx) : null;
  if (plain) return { opNode: opNode as NodeOf<N> | undefined, consumed: valueNodes, reading: plain };
  const continued = readExpressionAst(candidates, ctx);
  const end = continued ? rangeOf(continued.expr.location, ctx).to : propNode.to;
  const consumed = end <= propNode.to ? valueNodes : candidates.filter((node) => node.from < end);
  const trailing = candidates.slice(consumed.length);
  const whole = trailing.length === 0 || (continued !== null && continued.source.errors.length === 0 && trailing.every(isTrivia));
  return { opNode: opNode as NodeOf<N> | undefined, consumed, reading: whole ? continued : null };
}

const OWN_OPERATION_NAMES: ("LuauAssignmentOperation" | "LuauSparkdownExplicitAssignmentOperation" | "LuauPropertyColonOperation")[] = [
  "LuauAssignmentOperation",
  "LuauSparkdownExplicitAssignmentOperation",
  "LuauPropertyColonOperation",
];
const OWN_OPERATIONS = nodeNameSet(OWN_OPERATION_NAMES);

function ownAssignmentOperation(content: SyntaxNodeLike): SyntaxNodeLike | null {
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (OWN_OPERATIONS.has(child.name)) return child;
    if (child.name === "LuauDefineBlockAssignment") return null;
    const inner: SyntaxNodeLike | undefined = getDescendent(OWN_OPERATION_NAMES, child);
    if (inner) return inner;
  }
  return null;
}

interface DefineKey {
  name: string;
  nameBytes?: Uint8Array;
  keyExpr?: Expression;
}

const readParenKey = (keyNode: SyntaxNode, ctx: LowerContext): string =>
  parenKeyText(keyNode, (from, to) => ctx.read(from, to));

export function constantBracketKey(expr: AstExpr | undefined, ctx: LowerContext): DefineKey | null {
  if (!(expr instanceof AstExprConstantString) || expr.quoteStyle === QuoteStyle.QuotedRaw) return null;
  const range = rangeOf(expr.location, ctx);
  const value = luauEscapedBytes(stripQuotes(ctx.read(range.from, range.to)));
  return { name: luauStringText(value), ...(value.raw ? { nameBytes: value.bytes } : {}) };
}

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

export function modifiersOf(propNode: SyntaxNodeLike, ctx: LowerContext): { scope: string; access: string } {
  const begin = findChildByName(propNode, "LuauPropertyDefinition_begin");
  const scopeNode = begin ? getDescendent("LuauScopeModifier", begin) : null;
  const accessNode = begin ? getDescendent("LuauAccessModifier", begin) : null;
  return {
    scope: scopeNode ? ctx.read(scopeNode.from, scopeNode.to).trim() : "",
    access: accessNode ? ctx.read(accessNode.from, accessNode.to).trim() : "",
  };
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

export const BLOCK_SEPARATORS = nodeNameSet(["LuauCommaSeparator", "LuauSemicolonSeparator"]);
const isBlockTrivia = (node: SyntaxNode): boolean => isTrivia(node);

const UNSEPARATED_FIELDS = "Put `,` or `;` between fields written on the same line.";
const UNCLOSED_BLOCK =
  "This block is missing its closing `}`. Without it, every line up to the next `}`, the define's `end`, the next `scene` or `branch`, or the end of the file is read as part of this block.";

export function reportUnseparated(at: SyntaxNode, ctx: LowerContext): void {
  ctx.diagnostics?.push({
    message: UNSEPARATED_FIELDS,
    severity: ErrorType.Error,
    source: makeSource(at.from, at.to, ctx),
  });
}

export function fieldEndLine(from: number, to: number, ctx: LowerContext): number {
  return ctx.lineNumber(Math.max(from, from + ctx.read(from, to).trimEnd().length - 1));
}

export function reportUnclosedBlock(block: SyntaxNode, ctx: LowerContext): void {
  if (blockIsClosed(block)) return;
  const open = blockOpenBrace(block);
  ctx.diagnostics?.push({
    message: UNCLOSED_BLOCK,
    severity: ErrorType.Error,
    source: makeSource(open?.from ?? block.from, open?.to ?? block.from + 1, ctx),
  });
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
      const end = prop ? (prop.value ? rangeOf(prop.value.expr.location, ctx).to : child.to) : readEnd;
      if (end !== null) child = skipThrough(child, end);
      openLine = fieldEndLine(child.from, child.to, ctx);
    } else if (child.name === "LuauDefineBlock") {
      startEntry(child);
      entries.push(new ObjectExpressionEntry(index++, lowerDefineBlock(child, ctx)));
      spreadsLast = true;
      openLine = ctx.lineNumber(child.to);
    } else if (!isBlockTrivia(child)) {
      startEntry(child);
      const candidates: SyntaxNode[] = [];
      for (let next: SyntaxNode | null = child; next; next = next.nextSibling) {
        if (VALUE_ENDS.has(next.name) || next.name === "LuauPropertyDefinition" || next.name === "Newline") break;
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
    const nameNode = keywordKey ?? (variableAssignment
      ? getDescendent("LuauVariableName", variableAssignment)
      : null);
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
  if (opNode && !reported && consumed.every(isTrivia) && (!reading || reading.source.errors.length > 0)) validateAssignmentValue(opNode, ctx);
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
  const expr = reading
    ? lowerExpression(reading.expr, reading.source, ctx)
    : null;
  if (!expr || !reading) return null;
  const value: DefineValue = {
    expr: reading.expr,
    source: reading.source,
    isLuau: reading.source.errors.length === 0,
    nodes: consumed.filter(
      (n) => !ASSIGNMENT_RHS_SKIP.has(n.name) && !n.name.endsWith("Comment"),
    ),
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
