import type { Expression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NumberExpression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import { ObjectExpression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Text } from "../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import type { VariableAssignment } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { VariableReference } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import { setStructField } from "../../runtime/StructDefinition";

export type VariableLiteral = string | number | boolean;

export type VariableLiterals = ReadonlyMap<string, VariableLiteral | null>;

export type VariableLookup = (name: string) => VariableLiteral | null | undefined;

export interface VariableFields {
  [key: string]: string | VariableFields;
}

export interface DefineVariables {
  type: string;
  name: string;
  fields: VariableFields;
}

const DEFINE_CALL = "__defs";

export function literalOfExpression(expression: Expression | null): VariableLiteral | null {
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

function variableFieldsOf(expression: ObjectExpression): VariableFields {
  const fields: VariableFields = {};
  for (const entry of expression.entries) {
    if (typeof entry.key !== "string") continue;
    if (entry.value instanceof VariableReference && entry.value.path.length === 1) {
      setStructField(fields, entry.key, entry.value.name);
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

export function resolveVariableFields(fields: VariableFields, lookup: VariableLookup): Record<string, unknown> | null {
  let resolved: Record<string, unknown> | null = null;
  for (const [key, field] of Object.entries(fields)) {
    const value = typeof field === "string" ? lookup(field) : resolveVariableFields(field, lookup);
    if (value === null || value === undefined) continue;
    setStructField((resolved ??= {}), key, value);
  }
  return resolved;
}

export function withResolvedFields(struct: unknown, resolved: Record<string, unknown>): Record<string, unknown> {
  const base = struct && typeof struct === "object" && !Array.isArray(struct) ? (struct as Record<string, unknown>) : {};
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) setStructField(merged, key, value);
  for (const [key, value] of Object.entries(resolved)) {
    const inner = Object.hasOwn(base, key) ? base[key] : undefined;
    setStructField(
      merged,
      key,
      value && typeof value === "object" && !Array.isArray(value) ? withResolvedFields(inner, value as Record<string, unknown>) : value,
    );
  }
  return merged;
}

export function recordVariableReads(literals: VariableLiterals): {
  lookup: VariableLookup;
  reads: Map<string, VariableLiteral | null | undefined>;
} {
  const reads = new Map<string, VariableLiteral | null | undefined>();
  const lookup: VariableLookup = (name) => {
    const value = literals.get(name);
    reads.set(name, value);
    return value;
  };
  return { lookup, reads };
}

export function holdsVariableReads(
  literals: VariableLiterals,
  reads: ReadonlyMap<string, VariableLiteral | null | undefined>,
): boolean {
  for (const [name, value] of reads) {
    if (literals.get(name) !== value) return false;
  }
  return true;
}
