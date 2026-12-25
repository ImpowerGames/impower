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
import { assignmentValues, propertyNameNode } from "../../syntax/declarations";
import { defineMemberContent, ownKeywordNode } from "../../syntax/defineSyntax";
import { writtenKeys } from "../../syntax/inheritDefaults";
import type { AmendMode, DefinitionAmendment } from "../../types/definitionTypes";
import { SYNTH_TYPE } from "../../types/inspectionTypes";
import type { LowerContext } from "../context";
import type { CompiledBlock } from "../types";
import { wrapInWeave } from "../weave/blockWrappers";
import { buildDebugMetadata } from "../weave/debugMetadata";
import { contextValueToExpression } from "./defineScalars";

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

function writtenValues(node: SyntaxNode, ctx: LowerContext): Record<string, string> {
  const written: Record<string, string> = {};
  for (let member = defineMemberContent(node)?.firstChild ?? null; member; member = member.nextSibling) {
    if (member.name !== "LuauPropertyDefinition") continue;
    const name = propertyNameNode(member);
    const values = assignmentValues(member);
    const [first, last] = [values[0], values.at(-1)];
    if (name && first && last) setStructField(written, ctx.read(name.from, name.to).trim(), ctx.read(first.from, last.to));
  }
  return written;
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
  const amended = ObjectExpression.ofProperties(
    (table?.entries ?? []).map(({ key, value }) => new ObjectExpressionEntry(key, value)),
  );
  amended.addCheckedReferences(table?.checkedReferences ?? []);
  const variableIdentifier = new Identifier(`$amend_${type}_${name}`);
  variableIdentifier.debugMetadata = buildDebugMetadata(at.from, at.to, ctx);
  return new VariableAssignment({
    variableIdentifier,
    assignedExpression: new FunctionCall(new Identifier("__amend"), [
      amended,
      textExpression(changesKind ? type : name),
      textExpression(changesKind ? "" : type),
      textExpression(mode),
      contextValueToExpression(type === "style" ? writtenKeys(struct) : {}),
      contextValueToExpression(type === SYNTH_TYPE),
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
  if (ownKeywordNode(node)) {
    return { ...rest, content: [], amendment: { record: { mode, type, name, struct, written: {}, tree: true }, ...(sparkle ? { sparkle } : {}) } };
  }
  const { $extends: _ignoredParent, ...fields } = struct;
  const table = definedTable(content);
  const variables = type === "style" ? variableNames(table) : {};
  const record: DefinitionAmendment = {
    mode,
    type,
    name,
    struct: fields,
    written: writtenValues(node, ctx),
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
