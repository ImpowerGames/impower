import { memoOf } from "../inkjs/compiler/Parser/ParsedHierarchy/MemoizedStatement";
import type { Expression } from "../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { StringExpression } from "../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import type { ParsedObject } from "../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { definedFieldsOf } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/definedFields";
import { DefineTableExpression } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefineTableExpression";
import { StorePropertyAssignment } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/StorePropertyAssignment";
import { VariableAssignment } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { VariableReference } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import type { StatementMemoEntry } from "../compiler/lower/memo/memoTypes";
import { parsedChildren } from "../compiler/lower/weave/parsedChildren";

export const fieldKey = (kind: string, field: string): string => `${kind}.${field}`;

export const ANY_FIELD = "*";

function definedKind(declaration: VariableAssignment): string | null {
  const { isDefineDeclaration, isPreludeDeclaration, structDefinition, amends } = declaration;
  const isKind = isDefineDeclaration && !isPreludeDeclaration && !structDefinition && !amends;
  return isKind ? declaration.variableName : null;
}

function writtenTable(base: Expression, write: ParsedObject): string | null {
  if (base instanceof DefineTableExpression) return definedKind(base.declaration);
  const isName = base instanceof VariableReference && base.path.length === 1;
  return isName && !write.story.BindsLocally(base.name, write) ? base.name : null;
}

function ownFieldWrites(obj: ParsedObject): readonly string[] {
  if (obj instanceof VariableAssignment) {
    const kind = definedKind(obj);
    return kind === null ? [] : definedFieldsOf(obj).map((field) => fieldKey(kind, field));
  }
  if (obj instanceof StorePropertyAssignment) {
    const { base, key } = obj.writtenTarget ?? { base: obj.baseExpression, key: obj.keyExpression };
    const table = writtenTable(base, obj);
    if (table === null) return [];
    return [fieldKey(table, key instanceof StringExpression && key.isSingleString ? key.toString() : ANY_FIELD)];
  }
  const memo = memoOf(obj) as StatementMemoEntry | undefined;
  return memo?.resolution?.fieldWrites ?? [];
}

export const fieldWritesUnder = (objects: readonly ParsedObject[]): string[] =>
  objects.flatMap((obj) => [...ownFieldWrites(obj), ...fieldWritesUnder(parsedChildren(obj))]);

export function writesFieldIn(
  writes: () => readonly ReadonlySet<string>[],
): (kind: string, field: string) => boolean {
  let written: ReadonlySet<string> | null = null;
  return (kind, field) => {
    written ??= new Set(writes().flatMap((fields) => [...fields]));
    return written.has(fieldKey(kind, field)) || written.has(fieldKey(kind, ANY_FIELD));
  };
}
