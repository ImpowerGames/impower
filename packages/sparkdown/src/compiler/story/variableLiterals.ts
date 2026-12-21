import type { Expression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { NumberExpression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/NumberExpression";
import { ObjectExpression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ObjectExpression";
import { StringExpression } from "../../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import { FunctionCall } from "../../inkjs/compiler/Parser/ParsedHierarchy/FunctionCall";
import { Text } from "../../inkjs/compiler/Parser/ParsedHierarchy/Text";
import type { VariableAssignment } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { VariableReference } from "../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import { setStructField } from "../../runtime/StructDefinition";
import {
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
