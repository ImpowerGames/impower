import type { Expression } from "../Expression/Expression";
import { NumberExpression } from "../Expression/NumberExpression";
import { ObjectExpression } from "../Expression/ObjectExpression";
import { StringExpression } from "../Expression/StringExpression";
import { FunctionCall } from "../FunctionCall";
import type { VariableAssignment } from "./VariableAssignment";

const defineArguments = ({ isDefineDeclaration, amends, expression }: VariableAssignment) =>
  isDefineDeclaration && !amends && expression instanceof FunctionCall ? expression.args : [];

const textOf = (expression: Expression | undefined): string =>
  expression instanceof StringExpression ? expression.toString() : "";

export function defines(declaration: VariableAssignment, kind: string, name: string): boolean {
  const [, writtenName, writtenKind] = defineArguments(declaration);
  return textOf(writtenName) === name && textOf(writtenKind) === kind;
}

export interface Definition {
  readonly kind: string;
  readonly name: string;
  readonly parent: string;
  readonly body: ObjectExpression;
}

export function definitionIn(declaration: VariableAssignment): Definition | null {
  const [body, name, kind, parent] = defineArguments(declaration);
  return body instanceof ObjectExpression && textOf(name)
    ? { kind: textOf(kind), name: textOf(name), parent: textOf(parent), body }
    : null;
}

export interface WrittenField {
  readonly path: readonly string[];
  readonly holdsUnknownFields: boolean;
  readonly isBlock?: boolean;
}

export function writtenFieldsOf(body: ObjectExpression, within: readonly string[] = []): WrittenField[] {
  return body.entries.flatMap(({ key, value }): WrittenField[] => {
    if (typeof key === "number") return [];
    const name = typeof key === "string" ? key : key instanceof StringExpression && key.isSingleString ? key.toString() : null;
    if (name === null) return [{ path: within, holdsUnknownFields: true }];
    const path = [...within, name];
    if (value instanceof ObjectExpression) return [{ path, holdsUnknownFields: false, isBlock: !value.writtenFields?.isList }, ...writtenFieldsOf(value, path)];
    const isScalar = value instanceof NumberExpression || value instanceof StringExpression;
    return [{ path, holdsUnknownFields: !isScalar }];
  });
}

export const writesField = (body: ObjectExpression, field: readonly string[]): boolean =>
  writtenFieldsOf(body).some(
    ({ path, holdsUnknownFields }) =>
      (path.length >= field.length || holdsUnknownFields) && path.every((name, at) => at >= field.length || name === field[at]),
  );
