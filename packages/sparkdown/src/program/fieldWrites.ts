import { memoOf } from "../inkjs/compiler/Parser/ParsedHierarchy/MemoizedStatement";
import type { Expression } from "../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { IndexExpression } from "../inkjs/compiler/Parser/ParsedHierarchy/Expression/IndexExpression";
import { StringExpression } from "../inkjs/compiler/Parser/ParsedHierarchy/Expression/StringExpression";
import type { ParsedObject } from "../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { definitionIn, writtenFieldsOf } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/definedFields";
import { DefineTableExpression } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefineTableExpression";
import { StorePropertyAssignment } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/StorePropertyAssignment";
import { VariableAssignment } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { VariableReference } from "../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import type { StatementMemoEntry } from "../compiler/lower/memo/memoTypes";
import { parsedChildren } from "../compiler/lower/weave/parsedChildren";

export const fieldKey = (table: string, field: string): string => `${table}.${field}`;

export const ANY_FIELD = "*";

export const parentKey = (table: string, parent = ""): string => `${table}^${parent}`;

export const blockKey = (table: string): string => `${table}{}`;

export const functionKey = (field: string): string => `${field}()`;

const writtenDefinition = (declaration: VariableAssignment) =>
  declaration.isPreludeDeclaration ? null : definitionIn(declaration);

const tableOf = ({ kind, name }: { kind: string; name: string }): string => (kind ? fieldKey(kind, name) : name);

const fieldName = (key: Expression): string =>
  key instanceof StringExpression && key.isSingleString ? key.toString() : ANY_FIELD;

function writtenTable(base: Expression, write: ParsedObject): string | null {
  if (base instanceof IndexExpression) {
    const table = writtenTable(base.baseExpression, write);
    return table && fieldKey(table, fieldName(base.keyExpression));
  }
  if (base instanceof DefineTableExpression) {
    const definition = writtenDefinition(base.declaration);
    return definition && tableOf(definition);
  }
  return base instanceof VariableReference && !write.story.BindsLocally(base.path[0]!, write) ? base.name : null;
}

function definitionWrites(declaration: VariableAssignment): string[] {
  const definition = writtenDefinition(declaration);
  if (!definition) return [];
  const { kind, parent, body } = definition;
  const table = tableOf(definition);
  const fields = writtenFieldsOf(body).flatMap(({ path, holdsUnknownFields, isBlock }) => {
    if (path.length === 0) return kind ? [fieldKey(table, ANY_FIELD)] : [];
    const written = [table, ...path].join(".");
    if (isBlock) return [written, blockKey(written)];
    return holdsUnknownFields ? [written, fieldKey(written, ANY_FIELD)] : [written];
  });
  return parent ? [...fields, parentKey(table), parentKey(table, parent)] : fields;
}

function ownFieldWrites(obj: ParsedObject): readonly string[] {
  if (obj instanceof VariableAssignment) return definitionWrites(obj);
  if (obj instanceof StorePropertyAssignment) {
    const { base, key } = obj.writtenTarget ?? { base: obj.baseExpression, key: obj.keyExpression };
    const table = writtenTable(base, obj);
    const name = fieldName(key);
    const inAnyTable = name === ANY_FIELD ? [] : [fieldKey(ANY_FIELD, name)];
    if (table === null) return inAnyTable;
    const written = fieldKey(table, name);
    const definedFunction = obj.definesFunction ? [functionKey(written)] : [];
    return [written, fieldKey(written, ANY_FIELD), ...definedFunction, ...inAnyTable];
  }
  const memo = memoOf(obj) as StatementMemoEntry | undefined;
  return memo?.resolution?.fieldWrites ?? [];
}

export const fieldWritesUnder = (objects: readonly ParsedObject[]): string[] =>
  objects.flatMap((obj) => [...ownFieldWrites(obj), ...fieldWritesUnder(parsedChildren(obj))]);

export function writtenIn(writes: () => readonly ReadonlySet<string>[]): (key: string) => boolean {
  let written: ReadonlySet<string> | null = null;
  return (key) => (written ??= new Set(writes().flatMap((fields) => [...fields]))).has(key);
}
