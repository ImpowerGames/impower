import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import type { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import {
  ObjectExpression,
  ObjectExpressionEntry,
} from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import type { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Text } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import { VariableAssignment } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import { Weave } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Weave";
import { setStructField } from "../../../program/StructDefinition";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { ownKeywordNode } from "../../syntax/defineSyntax";
import { withoutCleared, writtenKeys } from "../../syntax/inheritDefaults";
import type { AmendMode, DefinitionAmendment, OwnValues } from "../../types/definitionTypes";
import { SYNTH_TYPE } from "../../types/inspectionTypes";
import type { LowerContext } from "../context";
import type { CompiledBlock } from "../types";
import { wrapInWeave } from "../weave/blockWrappers";
import { buildDebugMetadata } from "../weave/debugMetadata";
import { contextValueToExpression } from "./defineScalars";
import { clearedKeys, markCleared } from "./nilProperties";

const isListed = ({ entries }: ObjectExpression): boolean =>
  entries.length > 0 && entries.every(({ key }) => typeof key === "number");

function definedTable(content: readonly ParsedObject[] | undefined): ObjectExpression | undefined {
  for (const object of content ?? []) {
    const statements = object instanceof Weave ? object.content : [object];
    for (const statement of statements) {
      if (!(statement instanceof VariableAssignment) || !(statement.expression instanceof FunctionCall)) continue;
      const [table] = statement.expression.args;
      if (table instanceof ObjectExpression) return table;
    }
  }
  return undefined;
}

function variableNames(table: ObjectExpression | undefined): Record<string, unknown> {
  const names: Record<string, unknown> = {};
  for (const { key, value } of table?.entries ?? []) {
    if (typeof key !== "string") continue;
    if (value instanceof VariableReference) setStructField(names, key, value.name);
    else if (value instanceof ObjectExpression && !isListed(value)) setStructField(names, key, variableNames(value));
    else setStructField(names, key, true);
  }
  return names;
}

type WrittenTable = Exclude<OwnValues, boolean>;

const tableOf = (keys: OwnValues | undefined): WrittenTable => (typeof keys === "object" ? keys : {});

function keysInPlace(written: WrittenTable, given: WrittenTable): WrittenTable {
  const keys: WrittenTable = {};
  for (const key of new Set([...Object.keys(written), ...Object.keys(given)])) {
    const [own, inner] = [Object.hasOwn(given, key) ? given[key]! : false, Object.hasOwn(written, key) ? written[key] : undefined];
    setStructField(keys, key, typeof own === "object" && typeof inner === "object" ? keysInPlace(inner, own) : own);
  }
  return keys;
}

const textExpression = (text: string): Expression => new StringExpression([new Text(text)]);

function amendmentDeclaration(
  record: DefinitionAmendment,
  table: ObjectExpression | undefined,
  at: SyntaxNode,
  ctx: LowerContext,
  written: OwnValues | undefined,
): VariableAssignment {
  const { mode, type, name, struct } = record;
  const changesKind = name === KIND_DEFAULTS;
  const entries = table?.entries ?? [];
  const clears = markCleared(entries);
  const amended = ObjectExpression.ofProperties(entries.map(({ key, value }) => new ObjectExpressionEntry(key, value)));
  amended.addChecks(table?.checks ?? []);
  const variableIdentifier = new Identifier(`$amend_${type}_${name}`);
  variableIdentifier.debugMetadata = buildDebugMetadata(at.from, at.to, ctx);
  return new VariableAssignment({
    variableIdentifier,
    assignedExpression: new FunctionCall(new Identifier("__amend"), [
      amended,
      textExpression(changesKind ? type : name),
      textExpression(changesKind ? "" : type),
      textExpression(mode),
      contextValueToExpression(type === "style" ? keysInPlace(tableOf(written), writtenKeys(struct) as WrittenTable) : {}),
      contextValueToExpression(type === SYNTH_TYPE),
      ...(clears ? [contextValueToExpression(true)] : []),
    ]),
    isGlobalDeclaration: true,
    isDefineDeclaration: true,
    amends: record,
  });
}

export function amendmentBlock(
  block: CompiledBlock,
  mode: AmendMode,
  node: SyntaxNode,
  ctx: LowerContext,
): CompiledBlock {
  const { context, content, definitionLayers, sparkle, writtenValues, ...rest } = block;
  const [type, structs] = Object.entries(context ?? {})[0] ?? [];
  const [name, struct] = Object.entries(structs ?? {})[0] ?? [];
  if (!type || !name || !struct) return rest;
  if (ownKeywordNode(node)) {
    return { ...rest, content: [], amendment: { record: { mode, type, name, struct, tree: true }, ...(sparkle ? { sparkle } : {}) } };
  }
  const { $extends: _ignoredParent, ...fields } = struct;
  const table = definedTable(content);
  const variables = type === "style" ? variableNames(table) : {};
  const cleared = clearedKeys(table?.entries ?? []);
  const record: DefinitionAmendment = {
    mode,
    type,
    name,
    struct: name === KIND_DEFAULTS ? fields : withoutCleared(fields, cleared),
    ...(Object.keys(cleared).length > 0 ? { cleared } : {}),
    ...(Object.keys(variables).length > 0 ? { variables } : {}),
  };
  const nameNode = getDescendent("LuauDefineName", node) ?? node;
  const statement = wrapInWeave([amendmentDeclaration(record, table, nameNode, ctx, writtenValues?.keys)]);
  return {
    ...rest,
    ...statement,
    ...(writtenValues ? { writtenValues: { ...writtenValues, mode } } : {}),
    amendment: { record, ...(definitionLayers ? { layers: definitionLayers } : {}) },
  };
}
