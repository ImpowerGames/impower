import { ObjectExpression } from "../Expression/ObjectExpression";
import { StringExpression } from "../Expression/StringExpression";
import { FunctionCall } from "../FunctionCall";
import type { VariableAssignment } from "./VariableAssignment";

export function definedFieldsOf({ isDefineDeclaration, expression }: VariableAssignment): string[] {
  const body = isDefineDeclaration && expression instanceof FunctionCall ? expression.args[0] : null;
  if (!(body instanceof ObjectExpression)) return [];
  return body.entries.flatMap(({ key }) => {
    if (typeof key === "string") return [key];
    return key instanceof StringExpression && key.isSingleString ? [key.toString()] : [];
  });
}
