import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { duplicateIdentifierMessage } from "../../../inkjs/compiler/Parser/ParsedHierarchy/DuplicateIdentifier";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { StructDefinition } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Struct/StructDefinition";
import { StructPropertyDefinition } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Struct/StructPropertyDefinition";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import {
  DefineCellBinding,
  defineCellName,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefineCellBinding";
import { NullExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NullExpression";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { setStructField } from "../../../program/StructDefinition";
import { amendKeywordNode, amendModeOf, KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { UNREAD_VALUE } from "../../syntax/contextEntries";
import { writtenKeyNode } from "../../syntax/declarations";
import {
  compoundOperator,
  defineBody,
  defineHeader,
  defineKindNode,
  defineMemberContent,
  defineParentNode,
  isDefineMethodCall,
  isDefineStatementStart,
} from "../../syntax/defineSyntax";
import { findOwnDeclarationName, isSyntaxTrivia as isTrivia, lineTextSpan } from "../../syntax/luauTreeHelpers";
import { bodyFieldWithoutAssignment } from "../../syntax/unassignedFields";
import type { UnreadLines } from "../../syntax/unreadLines";
import { DUPLICATE_NAME_CODE, type InkDiagnostic } from "../../types/diagnosticTypes";
import type { WrittenValue } from "../../types/definitionTypes";
import type { SourceMetadata } from "../../types/Error";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { ErrorType } from "../../types/Error";
import type { LowerContext } from "../context";
import { localsReadByProperty, storeDefineProperty } from "../define/defineLocals";
import { lowerDefineMethod } from "../define/defineMethods";
import {
  fieldTextOf,
  propertyEnd,
  readPropertyDefinition,
  reportCompoundAssignment,
  reportDefineProperty,
  reportDefineStatement,
  reportStoryTextDirectives,
  reportUnassignedBodyField,
  reportUnreadLine,
  reportAfterOpenMark,
  reportUnvaluedProperty,
} from "../define/defineProperties";
import {
  BLOCK_SEPARATORS,
  OPEN_MARK,
  type DefineProperty,
  fieldEndLine,
  isMapTable,
  lacksValueAfterColon,
  nameExpression,
  propertyContextValue,
  propertyExpression,
  propertyValuesOf,
  reportUnseparated,
  skipSiblingThrough,
  withoutReadsOf,
} from "../define/defineScalars";
import { ownValuesOf, withoutNilProperties } from "../define/nilProperties";
import { KEYFRAMES_KEY, keyframesAsList } from "../define/structSource";
import { assignedText } from "../define/writtenValues";
import { placingValues } from "../expression/lowerExpression";
import { rangeOf } from "../luau/luauAst";
import { recordCaptureRead } from "../expression/bindings";
import { varargsIn } from "../luau/startupVarargs";
import type { CompiledBlock } from "../types";
import { validateTypewriterBody } from "../validation/validateConfigDefineBody";
import { validateDefineStructure, validateWholeKindDefine } from "../validation/validateDefineStructure";
import { wrapInWeave } from "../weave/blockWrappers";
import { identifierAt, makeSource, stampDebugMetadata } from "../weave/debugMetadata";

function defineNameNode(define: SyntaxNode): SyntaxNode | null {
  const header = defineHeader(define);
  return (header && getDescendent("LuauDefineName", header)) ?? null;
}

interface CollectedDefineMembers {
  properties: DefineProperty[];
  methodNodes: { name: string; node: SyntaxNode }[];
}

function collectDefineMembers(
  node: SyntaxNode,
  body: SyntaxNode | null,
  hasName: boolean,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
): CollectedDefineMembers {
  const properties: DefineProperty[] = [];
  const methodNodes: { name: string; node: SyntaxNode }[] = [];
  const headerLine = ctx.lineNumber(node.from);
  const inBody = (child: SyntaxNode) => !!body || ctx.lineNumber(child.from) !== headerLine;
  const memberContent = defineMemberContent(node);
  let firstMember = body ? null : (memberContent?.firstChild ?? null);
  while (firstMember && isTrivia(firstMember)) firstMember = firstMember.nextSibling;
  const content = firstMember?.name === "LuauTable" ? null : memberContent;
  if (!content) return { properties, methodNodes };

  let child = content.firstChild;
  let openLine: number | null = null;
  while (child) {
    if (BLOCK_SEPARATORS.has(child.name)) {
      openLine = null;
    } else if (child.name === OPEN_MARK) {
      if (openLine === ctx.lineNumber(child.from)) reportUnseparated(child, ctx);
      child = reportAfterOpenMark(child, ctx);
      openLine = fieldEndLine(child, ctx);
      child = child.nextSibling;
      continue;
    } else if (child.name === "LuauPropertyDefinition") {
      if (body && openLine === ctx.lineNumber(child.from) && !lacksValueAfterColon(child)) {
        reportUnseparated(child, ctx);
      }
      const read = readDefineProperty(child, hasName, inBody(child), ctx, structureErrors);
      if (read.property) properties.push(read.property);
      if (read.end !== null) child = skipSiblingThrough(child, read.end);
      openLine = fieldEndLine(child, ctx);
      child = child.nextSibling;
      continue;
    } else if (!isTrivia(child)) {
      openLine = null;
    }
    child = collectDefineMethodOrStatement(child, inBody, methodNodes, ctx, structureErrors, content.to);
    child = child.nextSibling;
  }
  return { properties, methodNodes };
}

export function unreadLinesOf(define: SyntaxNode, ctx: LowerContext): UnreadLines {
  const unreadLines: UnreadLines = { keys: [], ignored: [] };
  collectDefineMembers(define, defineBody(define), defineNameNode(define) !== null, { ...ctx, diagnostics: undefined, unreadLines }, []);
  return unreadLines;
}

function readDefineProperty(
  child: SyntaxNode,
  hasName: boolean,
  reports: boolean,
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
): { property: DefineProperty | null; end: number | null } {
  if (reports && reportUnvaluedProperty(child, ctx)) return { property: null, end: null };
  const valuesOf = propertyValuesOf(child, ctx);
  const compound = compoundOperator(child, (from, to) => ctx.read(from, to));
  if (compound) {
    if (reports) reportCompoundAssignment(child, compound, ctx);
    return { property: null, end: propertyEnd(child, valuesOf()) };
  }
  const errors: SourceMetadata[] = [];
  const readEnd = reports ? reportDefineProperty(child, ctx, structureErrors, valuesOf, errors) : null;
  const property = hasName
    ? readPropertyDefinition(child, ctx, readEnd !== null, valuesOf, structureErrors, errors)
    : null;
  if (!property) return { property, end: readEnd };
  return { property, end: property.value ? rangeOf(property.value.expr.location, ctx).to : child.to };
}

function collectDefineMethodOrStatement(
  child: SyntaxNode,
  inBody: (node: SyntaxNode) => boolean,
  methodNodes: { name: string; node: SyntaxNode }[],
  ctx: LowerContext,
  structureErrors: InkDiagnostic[],
  contentTo: number,
): SyntaxNode {
  if (isDefineMethodCall(child, (pos) => ctx.lineNumber(pos))) {
    return inBody(child) ? reportDefineStatement(child, ctx, structureErrors, true) : child;
  }
  if (child.name === "LuauMethodDefinition") {
    const methodNameNode = getDescendent("LuauFunctionName", child);
    if (methodNameNode) {
      methodNodes.push({ name: ctx.read(methodNameNode.from, methodNameNode.to), node: child });
    }
    return child;
  }
  if (child.name === "LuauFunctionDefinition") {
    const declName = findOwnDeclarationName(child);
    const fnNameNode = declName ? getDescendent("LuauFunctionName", declName) : null;
    if (fnNameNode) {
      methodNodes.push({ name: ctx.read(fnNameNode.from, fnNameNode.to), node: child });
    } else if (inBody(child)) {
      return reportDefineStatement(child, ctx, structureErrors);
    }
    return child;
  }
  if (!inBody(child) || isTrivia(child) || BLOCK_SEPARATORS.has(child.name)) return child;
  const unassigned = bodyFieldWithoutAssignment(child, fieldTextOf(ctx), false);
  if (unassigned) {
    reportUnassignedBodyField(child, unassigned, ctx, structureErrors, false);
    return unassigned.last;
  }
  if (isDefineStatementStart(child, (pos) => ctx.lineNumber(pos))) {
    return reportDefineStatement(child, ctx, structureErrors);
  }
  return reportUnreadLine(child, contentTo, ctx, structureErrors);
}

interface LineProperty {
  key: Expression;
  value: Expression;
  keptNames: Expression[];
  node: SyntaxNode;
}

function splitLineProperties(
  properties: DefineProperty[],
  methodNodes: { name: string }[],
  ctx: LowerContext,
): { initial: DefineProperty[]; onLine: LineProperty[] } {
  const initial: DefineProperty[] = [];
  const onLine: LineProperty[] = [];
  const read = new Set<string>();
  const localsOf = properties.map((prop) => localsReadByProperty(prop.node, ctx));
  const firstOnLine = localsOf.findIndex((locals) => locals.size > 0);
  const isOnLine = (prop: DefineProperty, index: number) =>
    localsOf[index]!.size > 0 || (!!prop.key && firstOnLine >= 0 && index > firstOnLine);
  const keptNamesAfter = (index: number): Expression[] => [
    ...properties.filter((later, at) => at > index && !isOnLine(later, at)).map((later) => nameExpression(later.name, later.nameBytes)),
    ...methodNodes.map((method) => nameExpression(method.name)),
  ];
  const isWrittenAgain = (prop: DefineProperty, index: number) =>
    !prop.key &&
    (methodNodes.some((method) => method.name === prop.name) ||
      properties.some((later, at) => at > index && !later.key && later.name === prop.name));
  for (const [index, prop] of properties.entries()) {
    const locals = localsOf[index]!;
    if (!isOnLine(prop, index)) {
      initial.push({ ...prop, expr: propertyExpression(prop, ctx) });
      continue;
    }
    for (const name of locals) read.add(name);
    if (isWrittenAgain(prop, index)) continue;
    const start = prop.key ? null : withoutReadsOf(prop.expr, locals);
    if (start) initial.push({ ...prop, expr: start, value: null });
    onLine.push({
      key: prop.key ?? nameExpression(prop.name, prop.nameBytes),
      value: propertyExpression(prop, ctx, locals),
      keptNames: prop.key ? keptNamesAfter(index) : [],
      node: prop.node,
    });
  }
  if (read.size > 0) recordCaptureRead(ctx, [...read]);
  return { initial, onLine };
}

function publishedProperties(properties: readonly DefineProperty[]): DefineProperty[] {
  const published = properties.filter(({ key, numberKey }) => !key || numberKey !== undefined);
  const numbered = new Set(published.flatMap(({ key, name }) => (key ? [name] : [])));
  const last = new Map(published.map((prop) => [prop.name, prop]));
  return published.filter((prop) => !numbered.has(prop.name) || last.get(prop.name) === prop);
}

function buildDefineEntries(
  properties: DefineProperty[],
  written: DefineProperty[],
  methodNodes: { name: string; node: SyntaxNode }[],
  body: SyntaxNode | null,
  kindIdentifier: Identifier | null,
  nameIdentifier: Identifier,
  ctx: LowerContext,
): { entries: ObjectExpressionEntry[]; cellBindings: DefineCellBinding[] } {
  const entries: ObjectExpressionEntry[] = [];
  for (const prop of properties) {
    entries.push(
      new ObjectExpressionEntry(
        prop.numberKey ?? prop.key ?? (prop.nameBytes ? nameExpression(prop.name, prop.nameBytes) : prop.name),
        prop.expr,
      ),
    );
  }
  const writtenNames = written.filter((p) => !p.key);
  const cellBindings: DefineCellBinding[] = [];
  for (const method of methodNodes) {
    const headerIsRead = !!body || method !== methodNodes[methodNodes.length - 1];
    const lowered = lowerDefineMethod(method.name, method.node, ctx, headerIsRead, (local) =>
      defineCellName(kindIdentifier?.name ?? "", nameIdentifier.name ?? "", method.name, local),
    );
    if (lowered) {
      entries.push(new ObjectExpressionEntry(method.name, lowered.closure));
      for (const { cell, local, capturedAt } of lowered.cells) {
        cellBindings.push(new DefineCellBinding(cell, local, capturedAt));
      }
    }
  }
  const pushNameList = (key: string, props: DefineProperty[]) => {
    if (props.length === 0) return;
    entries.push(
      new ObjectExpressionEntry(
        key,
        new ObjectExpression(
          props.map((p, i) => new ObjectExpressionEntry(i + 1, nameExpression(p.name, p.nameBytes))),
        ),
      ),
    );
  };
  pushNameList("__storeProps", writtenNames.filter((p) => p.scope === "store"));
  pushNameList("__readProps", writtenNames.filter((p) => p.access === "read"));
  pushNameList("__writeProps", writtenNames.filter((p) => p.access === "write"));
  return { entries, cellBindings };
}

const writtenValuesOf = (published: readonly DefineProperty[], ctx: LowerContext): WrittenValue[] =>
  published.flatMap((prop) => {
    const key = writtenKeyNode(prop.node);
    const written = assignedText(prop.node, ctx);
    if (!key) return [];
    const line = ctx.read(key.from, prop.value ? rangeOf(prop.value.expr.location, ctx).to : prop.node.to).trim();
    const value = propertyContextValue(prop, ctx);
    return [
      {
        property: ctx.read(key.from, key.to).trim(),
        key: prop.name,
        written: written ?? line,
        line,
        value,
        table: isMapTable(prop.expr),
        runtime: value === undefined || value === UNREAD_VALUE,
        nil: prop.expr instanceof NullExpression,
      },
    ];
  });

function buildDefineContext(
  kindIdentifier: Identifier | null,
  nameIdentifier: Identifier,
  parentIdentifier: Identifier | null,
  published: DefineProperty[],
  ctx: LowerContext,
): Pick<CompiledBlock, "context" | "writtenValues"> {
  if (kindIdentifier) {
    const type = kindIdentifier.name ?? "";
    const name = nameIdentifier.name ?? "";
    const parent = parentIdentifier?.name ?? "";
    if (!type || !name) return {};
    const struct: Record<string, unknown> = {
      $type: type,
      $name: name,
      ...(parent ? { $extends: parent } : {}),
    };
    for (const prop of published) {
      const value = propertyContextValue(prop, ctx);
      if (value !== undefined) setStructField(struct, prop.name, value);
    }
    return { context: { [type]: { [name]: struct } }, writtenValues: { type, name, values: writtenValuesOf(published, ctx) } };
  }
  const type = nameIdentifier.name ?? "";
  if (!type) return {};
  const struct: Record<string, unknown> = { $type: type, $name: "$default" };
  for (const prop of published) {
    const value = propertyContextValue(prop, ctx);
    if (value !== undefined) setStructField(struct, prop.name, value);
  }
  if (type === "texteffect" && KEYFRAMES_KEY in struct) {
    struct[KEYFRAMES_KEY] = keyframesAsList(struct[KEYFRAMES_KEY], true);
  }
  return {
    context: { [type]: { $default: struct } },
    writtenValues: { type, name: KIND_DEFAULTS, values: writtenValuesOf(published, ctx) },
  };
}

function reportRepeatedKeys(properties: readonly DefineProperty[], ctx: LowerContext): void {
  const firstLines = new Map<string, number>();
  for (const { key, name, nameBytes, node } of properties) {
    if (key) continue;
    const written = JSON.stringify([name, ...(nameBytes ?? [])]);
    const keyNode = writtenKeyNode(node) ?? node;
    const { from, to } = lineTextSpan(keyNode.from, keyNode.to, ctx) ?? keyNode;
    const firstLine = firstLines.get(written);
    if (firstLine === undefined) {
      firstLines.set(written, ctx.lineNumber(from) + 1);
      continue;
    }
    ctx.diagnostics?.push({
      message: duplicateIdentifierMessage(name, "property", `line ${firstLine}`),
      code: DUPLICATE_NAME_CODE,
      severity: ErrorType.Error,
      source: makeSource(from, to, ctx),
      messageLinesInChunk: true,
    });
  }
}

function reportInitialValues(
  definitions: readonly StructPropertyDefinition[],
  published: readonly DefineProperty[],
  ctx: LowerContext,
): void {
  const seen = new Set<string>();
  definitions.forEach((definition, index) => {
    const { name, node, value } = published[index]!;
    const { from, to } = value ? rangeOf(value.expr.location, ctx) : node;
    if (seen.has(name)) return;
    seen.add(name);
    if (definition.expression instanceof NullExpression) return;
    definition.GetValue((worded) => {
      const source = makeSource(from, to, ctx);
      ctx.diagnostics?.push(typeof worded === "string" ? { message: worded, severity: ErrorType.Error, source } : { report: worded, source });
    });
  });
}

function propertyDefinitions(
  node: SyntaxNode,
  kind: Identifier | null,
  published: readonly DefineProperty[],
  ctx: LowerContext,
): StructPropertyDefinition[] {
  const definitions = published.map(({ key, name, expr, value }) => {
    const readsVarargs = !!value && varargsIn(value.expr).length > 0;
    return new StructPropertyDefinition(new Identifier(name), readsVarargs ? null : expr, key !== undefined);
  });
  const amends = !!amendKeywordNode(node);
  if (!kind || amends) reportInitialValues(definitions, published, ctx);
  return definitions;
}

function structDefinition(
  properties: StructPropertyDefinition[],
  kind: Identifier | null,
  name: Identifier,
  parent: Identifier | null,
): StructDefinition | null {
  if (!kind) return null;
  const definition = new StructDefinition(properties);
  definition.name = name;
  definition.type = kind;
  definition.asParent = parent;
  definition.identifier = name;
  return definition;
}

export function lowerDefineMembers(define: SyntaxNode, ctx: LowerContext) {
  const structureErrors = validateDefineStructure(define, ctx);
  ctx.diagnostics?.push(...structureErrors);
  reportStoryTextDirectives(define, ctx);
  const nameNode = defineNameNode(define);
  const body = defineBody(define);
  const members = placingValues(ctx, true, () =>
    collectDefineMembers(define, body, nameNode !== null, ctx, structureErrors),
  );
  return { ...members, nameNode, body };
}

export function lowerLuauDefine(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const { properties: written, methodNodes, nameNode, body } = lowerDefineMembers(nodeRef.node, ctx);
  if (!nameNode) return {};
  reportRepeatedKeys(written, ctx);
  validateWholeKindDefine(nodeRef.node, nameNode, [...written, ...methodNodes], ctx);

  const nameIdentifier = identifierAt(nameNode, ctx);
  const kindNode = defineKindNode(nodeRef.node);
  const kindIdentifier = kindNode ? identifierAt(kindNode, ctx) : null;
  const clearsProperties = !kindNode || amendModeOf(nodeRef.node, (from, to) => ctx.read(from, to)) === "override";
  const properties = clearsProperties ? written : withoutNilProperties(written);
  const parentNode = defineParentNode(nodeRef.node);
  const parentIdentifier = parentNode ? identifierAt(parentNode, ctx) : null;
  const defineType = (kindIdentifier ?? nameIdentifier).name;
  if (defineType === "animation" || defineType === "texteffect") {
    for (const prop of properties) {
      if (
        !prop.key &&
        prop.name === KEYFRAMES_KEY &&
        isMapTable(prop.expr) &&
        (defineType !== "texteffect" ||
          (prop.expr instanceof ObjectExpression && prop.expr.entries.length > 0))
      ) {
        prop.expr = new ObjectExpression([new ObjectExpressionEntry(1, prop.expr)]);
      }
    }
  }

  if (defineType === "typewriter") validateTypewriterBody(properties, ctx);

  const { initial, onLine } = splitLineProperties(properties, methodNodes, ctx);
  const { entries, cellBindings } = buildDefineEntries(
    initial,
    properties,
    methodNodes,
    body,
    kindIdentifier,
    nameIdentifier,
    ctx,
  );
  const defineExpr = new FunctionCall(new Identifier("__def"), [
    ObjectExpression.ofProperties(entries),
    new StringExpression([new Text(nameIdentifier.name ?? "")]),
    new StringExpression([new Text(kindIdentifier?.name ?? "")]),
    new StringExpression([new Text(parentIdentifier?.name ?? "")]),
  ]);

  const published = publishedProperties(initial);
  const propertyDefs = propertyDefinitions(nodeRef.node, kindIdentifier, published, ctx);
  const structDef = structDefinition(propertyDefs, kindIdentifier, nameIdentifier, parentIdentifier);

  const declaration = new VariableAssignment({
    variableIdentifier: nameIdentifier,
    assignedExpression: defineExpr,
    ...(structDef ? { structDef } : {}),
    isGlobalDeclaration: true,
    isDefineDeclaration: true,
  });
  const stores = onLine.map(({ key, value, keptNames, node }) => {
    const written = value instanceof ObjectExpression ? value.asWrittenInPlace() : value;
    const store = storeDefineProperty(declaration, key, written, keptNames, node, ctx);
    stampDebugMetadata([store], node.from, node.to, ctx);
    return store;
  });
  const block = wrapInWeave([declaration, ...cellBindings, ...stores]);
  const { context, writtenValues } = buildDefineContext(kindIdentifier, nameIdentifier, parentIdentifier, published, ctx);
  const own = ownValuesOf(properties, methodNodes);
  return Object.assign(block, context && { context }, writtenValues && { writtenValues: { ...writtenValues, own } });
}
