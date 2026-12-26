import { NumberExpression } from "../Expression/NumberExpression";
import { StringExpression } from "../Expression/StringExpression";
import type { ParsedObject } from "../Object";
import { DefinitionFieldReference } from "./DefinitionFieldReference";
import { DefinitionReference } from "./DefinitionReference";
import { VariableReference } from "./VariableReference";

export function namesReadAtRunTime(object: ParsedObject): string[] {
  if (object instanceof DefinitionReference) return object.namesDefinition ? [] : [object.name];
  if (object instanceof DefinitionFieldReference) return object.readsValue ? [object.name] : [];
  if (object instanceof VariableReference) return [object.name];
  const isLiteral = object instanceof NumberExpression || object instanceof StringExpression;
  if (isLiteral) return object.library?.hidden ? [object.library.path.join(".")] : [];
  return (object.content ?? []).flatMap(namesReadAtRunTime);
}
