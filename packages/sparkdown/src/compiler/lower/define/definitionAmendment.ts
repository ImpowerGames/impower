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
import { OWN_KEYWORD_KINDS } from "../../syntax/defineSyntax";
import type { AmendMode, DefinitionAmendment } from "../../types/definitionTypes";
import type { LowerContext } from "../context";
import type { CompiledBlock } from "../types";
import { wrapInWeave } from "../weave/blockWrappers";
import { buildDebugMetadata } from "../weave/debugMetadata";
import { contextValueToExpression } from "./defineScalars";

export const KIND_DEFAULTS = "$default";

const isMap = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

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
    if (value instanceof VariableReference && value.path.length === 1) setStructField(names, key, value.name);
    else if (value instanceof ObjectExpression && !isListed(value)) setStructField(names, key, variableNames(value));
    else setStructField(names, key, true);
  }
  return names;
}

function literalKeys(struct: Record<string, unknown>): Record<string, unknown> {
  const keys: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(struct)) {
    // value-level: an already-read property name, whose `$` marks a field the compiler adds
    if (!key.startsWith("$")) setStructField(keys, key, isMap(value) ? literalKeys(value) : true);
  }
  return keys;
}

const textExpression = (text: string): Expression => new StringExpression([new Text(text)]);

function amendmentDeclaration(
  record: DefinitionAmendment,
  table: ObjectExpression | undefined,
  at: SyntaxNode,
  ctx: LowerContext,
): VariableAssignment {
  const { mode, type, name, struct } = record;
  const changesKind = name === KIND_DEFAULTS;
  const variableIdentifier = new Identifier(`$amend_${type}_${name}`);
  variableIdentifier.debugMetadata = buildDebugMetadata(at.from, at.to, ctx);
  return new VariableAssignment({
    variableIdentifier,
    assignedExpression: new FunctionCall(new Identifier("__amend"), [
      new ObjectExpression((table?.entries ?? []).map(({ key, value }) => new ObjectExpressionEntry(key, value))),
      textExpression(changesKind ? type : name),
      textExpression(changesKind ? "" : type),
      textExpression(mode),
      contextValueToExpression(type === "style" ? literalKeys(struct) : {}),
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
  const { context, content, definitionLayers, sparkle, ...rest } = block;
  const [type, structs] = Object.entries(context ?? {})[0] ?? [];
  const [name, struct] = Object.entries(structs ?? {})[0] ?? [];
  if (!type || !name || !struct) return rest;
  if (OWN_KEYWORD_KINDS.has(type)) {
    return { ...rest, content: [], amendment: { record: { mode, type, name, struct }, ...(sparkle ? { sparkle } : {}) } };
  }
  const { $extends: _ignoredParent, ...fields } = struct;
  const table = definedTable(content);
  const variables = type === "style" && name !== KIND_DEFAULTS ? variableNames(table) : {};
  const record: DefinitionAmendment = {
    mode,
    type,
    name,
    struct: fields,
    ...(Object.keys(variables).length > 0 ? { variables } : {}),
  };
  const nameNode = getDescendent("LuauDefineName", node) ?? node;
  const statement = wrapInWeave([amendmentDeclaration(record, table, nameNode, ctx)]);
  return {
    ...rest,
    ...statement,
    amendment: { record, ...(definitionLayers ? { layers: definitionLayers } : {}) },
  };
}
