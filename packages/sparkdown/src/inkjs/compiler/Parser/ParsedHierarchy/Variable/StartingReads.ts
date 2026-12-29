import { DivertTarget } from "../Divert/DivertTarget";
import { ClosureExpression } from "../Expression/ClosureExpression";
import type { Expression } from "../Expression/Expression";
import { IndexExpression } from "../Expression/IndexExpression";
import { NullExpression } from "../Expression/NullExpression";
import { NumberExpression } from "../Expression/NumberExpression";
import { ObjectExpression, type ObjectExpressionKey } from "../Expression/ObjectExpression";
import { StringExpression } from "../Expression/StringExpression";
import { ValueCheck } from "../Expression/ValueCheck";
import { FunctionCall } from "../FunctionCall";
import type { ParsedObject } from "../Object";
import { VariableReference } from "./VariableReference";

type FieldKey = string | number | boolean;

export type FieldPath = readonly FieldKey[];

export interface StartingRead {
  readonly reference: VariableReference;
  readonly path: FieldPath;
}

const startsWith = (path: FieldPath, start: FieldPath): boolean =>
  start.length <= path.length && start.every((name, at) => name === path[at]);

const writtenKey = (key: ObjectExpressionKey): FieldKey | null => {
  if (typeof key === "string" || typeof key === "number") return key;
  if (key instanceof NumberExpression) return key.value;
  return key instanceof StringExpression && key.isSingleString ? key.toString() : null;
};

export function namesLeading(path: FieldPath): string[] {
  const names: string[] = [];
  for (const key of path) {
    if (typeof key !== "string") break;
    names.push(key);
  }
  return names;
}

function pathReadBy(object: ParsedObject): StartingRead | null {
  if (object instanceof VariableReference) return { reference: object, path: object.globalPath };
  if (!(object instanceof IndexExpression)) return null;
  const base = pathReadBy(object.baseExpression);
  const key = writtenKey(object.keyExpression);
  return base && key !== null ? { ...base, path: [...base.path, key] } : null;
}

function calleeOf(call: FunctionCall): VariableReference | null {
  if (!call.identifier || FunctionCall.IsBuiltIn(call.name)) return null;
  const callee = new VariableReference([call.identifier]);
  callee.identifier = call.identifier;
  callee.parent = call;
  return callee;
}

const readsByObject = new WeakMap<ParsedObject, readonly StartingRead[]>();

function readsWithin(object: ParsedObject): readonly StartingRead[] {
  if (object instanceof ClosureExpression || object instanceof DivertTarget || object instanceof ValueCheck) return [];
  const read = pathReadBy(object);
  if (read) return [read];
  if (object instanceof FunctionCall) {
    const callee = calleeOf(object);
    return [...(callee ? readsWithin(callee) : []), ...object.args.flatMap(readsWithin)];
  }
  return object.content.flatMap(readsWithin);
}

export function startingReadsOf(object: ParsedObject): readonly StartingRead[] {
  const reads = readsByObject.get(object) ?? readsWithin(object);
  readsByObject.set(object, reads);
  return reads;
}

export function fieldsAmendedBy(body: ObjectExpression | null): string[] | null {
  const keys = body?.entries.map(({ key }) => writtenKey(key)) ?? [null];
  return keys.includes(null) ? null : keys.map(String);
}

export class FieldReads {
  readonly reads: StartingRead[] = [];
  private readonly _written: FieldPath[] = [];
  private readonly _tables: FieldPath[] = [];

  constructor(
    private readonly _field: FieldPath,
    private readonly _amended: ReadonlySet<string>,
  ) {}

  addLevel(body: ObjectExpression): void {
    const above = [...this._written];
    if (!above.some((path) => startsWith(this._field, path))) this.addEntries(body, [], above);
  }

  private addEntries(table: ObjectExpression, within: FieldPath, above: readonly FieldPath[]): void {
    for (const { key, value } of table.entries) {
      const field = writtenKey(key);
      if (field !== null) {
        if (within.length > 0 || !this._amended.has(String(field))) this.addField([...within, field], value, above);
      } else if (startsWith(within, this._field) && (within.length > 0 || this._amended.size === 0)) {
        this.reads.push(...startingReadsOf(key as Expression), ...startingReadsOf(value));
      }
      if (field === null) this._written.push(within);
    }
  }

  private addField(path: FieldPath, value: Expression, above: readonly FieldPath[]): void {
    const isRead = startsWith(path, this._field) || startsWith(this._field, path);
    if (!isRead || above.some((written) => startsWith(path, written))) return;
    if (value instanceof ObjectExpression) {
      const isList = value.writtenFields?.isList;
      if (isList && this._tables.some((table) => startsWith(table, path))) return;
      (isList ? this._written : this._tables).push(path);
      this.addEntries(value, path, above);
      return;
    }
    if (value instanceof NullExpression) return;
    this._written.push(path);
    if (above.some((written) => startsWith(written, path))) return;
    const alone = pathReadBy(value);
    this.reads.push(
      ...(alone ? [{ ...alone, path: [...alone.path, ...this._field.slice(path.length)] }] : startingReadsOf(value)),
    );
  }
}
