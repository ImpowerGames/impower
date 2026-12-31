import { ownEntry } from "../../program/startingValueLiterals";
import type { Expression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NumberExpression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import { ObjectExpression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Text } from "../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import type { VariableAssignment } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { namesReadAtRunTime } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/namesReadAtRunTime";
import { VariableReference } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import { setStructField } from "../../program/StructDefinition";
import { inheritDefaults, isStructMap, writtenKeys } from "../syntax/inheritDefaults";
import {
  GIVEN_TABLE,
  holdsVariableReads,
  recordVariableReads,
  resolveVariableFields,
  withResolvedFields,
  type DefineVariables,
  type VariableFields,
  type VariableLiteral,
  type VariableLiterals,
  type VariableLookup,
} from "../syntax/contextEntries";
import { isConfigDefineKind } from "../syntax/defineSyntax";
import type { DefinitionAmendment } from "../types/definitionTypes";

export {
  holdsVariableReads,
  recordVariableReads,
  resolveVariableFields,
  withResolvedFields,
  type DefineVariables,
  type VariableFields,
  type VariableLiteral,
  type VariableLiterals,
  type VariableLookup,
};

const DEFINE_CALL = "__defs";

export function literalOfExpression(expression: Expression | null): VariableLiteral | null {
  if ((expression instanceof NumberExpression || expression instanceof StringExpression) && expression.library?.hidden) {
    return null;
  }
  if (expression instanceof NumberExpression) return expression.value;
  if (expression instanceof StringExpression) {
    if (expression.content.length === 0) return "";
    return expression.content.length === 1 && expression.content[0] instanceof Text ? expression.content[0].text : null;
  }
  return null;
}

export function variableLiteralOf(assignment: VariableAssignment): VariableLiteral | null | undefined {
  if (!assignment.isGlobalDeclaration || assignment.isDefineDeclaration || assignment.structDefinition) return undefined;
  if (assignment.isPropertyDeclaration || assignment.isRefusedAsDuplicate) return undefined;
  return literalOfExpression(assignment.expression);
}

const isListed = ({ entries }: ObjectExpression): boolean => entries.length > 0 && entries.every(({ key }) => typeof key === "number");

function storyNameOf(value: Expression): string | undefined {
  if (value instanceof VariableReference) return value.name;
  if (value instanceof NumberExpression || value instanceof StringExpression) return namesReadAtRunTime(value)[0];
  return value instanceof ObjectExpression && isListed(value) && namesReadAtRunTime(value).length > 0 ? GIVEN_TABLE : undefined;
}

function variableFieldsOf(expression: ObjectExpression): VariableFields {
  const fields: VariableFields = {};
  for (const entry of expression.entries) {
    if (typeof entry.key !== "string") continue;
    const name = storyNameOf(entry.value);
    if (name !== undefined) {
      setStructField(fields, entry.key, name);
    } else if (entry.value instanceof ObjectExpression) {
      const inner = variableFieldsOf(entry.value);
      if (Object.keys(inner).length > 0) setStructField(fields, entry.key, inner);
    }
  }
  return fields;
}

export function defineVariablesOf(assignment: VariableAssignment): DefineVariables | null {
  if (!assignment.isDefineDeclaration) return null;
  const call = assignment.expression;
  if (!(call instanceof FunctionCall) || call.name !== DEFINE_CALL) return null;
  const [body, name, type] = call.args;
  if (!(body instanceof ObjectExpression)) return null;
  const nameText = literalOfExpression(name ?? null);
  const typeText = literalOfExpression(type ?? null);
  if (typeof nameText !== "string" || typeof typeText !== "string") return null;
  const fields = variableFieldsOf(body);
  return Object.keys(fields).length > 0 ? { type: typeText, name: nameText, fields } : null;
}

export function configNamesReadAtRunTime({ amends, expression }: VariableAssignment): string[] {
  const isConfig = amends ? isConfigDefineKind(amends.type) : expression instanceof FunctionCall && expression.name === DEFINE_CALL;
  if (!isConfig || !(expression instanceof FunctionCall)) return [];
  const [body] = expression.args;
  return body ? namesReadAtRunTime(body).filter((name) => name.includes(".")) : [];
}

const withVariableFields = (fields: Record<string, unknown>, variables: Record<string, unknown>): Record<string, unknown> => {
  const all = { ...fields };
  for (const [key, variable] of Object.entries(variables)) {
    const own = ownEntry(fields, key);
    setStructField(all, key, isStructMap(own) && isStructMap(variable) ? withVariableFields(own, variable) : variable);
  }
  return all;
};

const variableFieldsIn = (fields: Record<string, unknown>): VariableFields => {
  const named: VariableFields = {};
  for (const [key, value] of Object.entries(fields)) {
    const inner = isStructMap(value) ? variableFieldsIn(value) : value;
    if (typeof inner === "string" || (isStructMap(inner) && Object.keys(inner).length > 0)) setStructField(named, key, inner);
  }
  return named;
};

const withGivenTables = (fields: VariableFields, changed: Record<string, unknown>): VariableFields => {
  const kept: VariableFields = { ...fields };
  for (const [key, change] of Object.entries(changed)) {
    const field = ownEntry(fields, key);
    if (field === undefined || !isStructMap(change)) continue;
    setStructField(kept, key, typeof field === "string" ? { [GIVEN_TABLE]: field } : withGivenTables(field, change));
  }
  return kept;
};

export function amendStyleVariables(
  styles: Map<string, VariableFields>,
  { mode, name, struct, variables = {} }: DefinitionAmendment,
  expression: Expression | null,
): void {
  const [body] = expression instanceof FunctionCall ? expression.args : [];
  const named = body instanceof ObjectExpression ? variableFieldsOf(body) : {};
  const changed = withVariableFields(writtenKeys(struct), withVariableFields(variables, named));
  const held = mode === "override" ? styles.get(name) : undefined;
  const fields = variableFieldsIn(held ? inheritDefaults(withGivenTables(held, changed), changed, true) : changed);
  if (Object.keys(fields).length > 0) styles.set(name, fields);
  else styles.delete(name);
}
