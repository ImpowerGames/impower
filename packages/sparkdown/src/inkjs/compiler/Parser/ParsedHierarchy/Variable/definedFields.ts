import { ObjectExpression } from "../Expression/ObjectExpression";
import { StringExpression } from "../Expression/StringExpression";
import { FunctionCall } from "../FunctionCall";
import type { VariableAssignment } from "./VariableAssignment";

const defineArguments = ({ isDefineDeclaration, expression }: VariableAssignment) =>
  isDefineDeclaration && expression instanceof FunctionCall ? expression.args : [];

export function defines(declaration: VariableAssignment, kind: string, name: string): boolean {
  const [, writtenName, writtenKind] = defineArguments(declaration);
  return (
    writtenName instanceof StringExpression &&
    writtenKind instanceof StringExpression &&
    writtenName.toString() === name &&
    writtenKind.toString() === kind
  );
}

export function definedFieldsOf(declaration: VariableAssignment): string[] {
  const [body] = defineArguments(declaration);
  if (!(body instanceof ObjectExpression)) return [];
  return body.entries.flatMap(({ key }) => {
    if (typeof key === "string") return [key];
    return key instanceof StringExpression && key.isSingleString ? [key.toString()] : [];
  });
}
