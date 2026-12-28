import { Expression } from "./Expression";
import { NullExpression } from "./NullExpression";
import { ParsedObject } from "../Object";
import { Text } from "../Text";
import { StringExpression } from "./StringExpression";
import type { ValueCheck } from "./ValueCheck";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { Op, TABLE_SPREAD, TABLE_WRITTEN } from "../../../../../program/ProgramInstructions";

export type ObjectExpressionKey = string | number | Expression;

export class ObjectExpressionEntry {
  constructor(
    public readonly key: ObjectExpressionKey,
    public readonly value: Expression,
  ) {}
}

export interface WrittenFields {
  isList: boolean;
  fields: [key: string, value: Expression][];
  cleared: string[];
}

export function writtenKeyText(key: ObjectExpressionKey): string | null {
  if (!(key instanceof Expression)) return String(key);
  return key instanceof StringExpression && key.isSingleString ? key.toString() : null;
}

export class ObjectExpression extends Expression {
  private _entries: ObjectExpressionEntry[];
  private _checks: ValueCheck[] = [];

  private _holdsProperties = false;
  private _isWrittenInPlace = false;

  constructor(
    entries?: ObjectExpressionEntry[],
    public readonly spreadsLast = false,
  ) {
    super();
    this._entries = entries ?? [];
    for (const entry of this._entries) {
      if (entry.key instanceof Expression) {
        this.AddContent(entry.key);
      }
      this.AddContent(entry.value);
    }
  }

  static ofProperties(entries: ObjectExpressionEntry[]): ObjectExpression {
    return new ObjectExpression(entries).withTablesInPlace().asProperties();
  }

  withTablesInPlace(): this {
    for (const { value } of this._entries) {
      if (value instanceof ObjectExpression) value.asWrittenInPlace();
    }
    return this;
  }

  asWrittenInPlace(): this {
    this._isWrittenInPlace = true;
    return this.withTablesInPlace();
  }

  private asProperties(): this {
    this._holdsProperties = true;
    for (const { value } of this._entries) {
      if (
        value instanceof ObjectExpression &&
        value._entries.every((entry) => typeof entry.key !== "number")
      ) {
        value.asProperties();
      }
    }
    return this;
  }

  override get canFail(): boolean {
    return this._entries.some(
      ({ key, value }) => value.canFail || (key instanceof Expression && key.canFail),
    );
  }

  get entries(): readonly ObjectExpressionEntry[] {
    return this._entries;
  }

  get writtenFields(): WrittenFields | null {
    const fields = new Map<string, Expression>();
    const cleared = new Set<string>();
    for (const { key, value } of this._entries) {
      const text = writtenKeyText(key);
      if (text === null) return null;
      if (value instanceof NullExpression) {
        fields.delete(text);
        cleared.add(text);
      } else {
        fields.set(text, value);
        cleared.delete(text);
      }
    }
    const items = Array.from({ length: fields.size }, (_, i) => fields.get(String(i + 1)));
    return items.length > 0 && items.every((item) => item !== undefined)
      ? { isList: true, fields: items.map((item, i) => [String(i + 1), item!]), cleared: [] }
      : { isList: false, fields: [...fields], cleared: [...cleared] };
  }

  get checks(): readonly ValueCheck[] {
    return this._checks;
  }

  public readonly addChecks = (checks: readonly ValueCheck[]): void => {
    for (const check of checks) {
      this._checks.push(check);
      this.AddContent(check);
    }
  };

  /** Append an entry after construction, parenting its expressions the same way
   *  the constructor does. */
  public readonly addEntry = (entry: ObjectExpressionEntry): void => {
    this._entries.push(entry);
    if (entry.key instanceof Expression) {
      this.AddContent(entry.key);
    }
    this.AddContent(entry.value);
  };

  override get typeName(): string {
    return "Object";
  }

  public override PrepareIntoContainer(): void {
    for (const entry of this._entries) {
      if (entry.key instanceof Expression) {
        entry.key.PrepareIntoContainer();
      } else if (typeof entry.key === "string") {
        // A static key's string, parented and kept by nothing.
        const keyExpr = new StringExpression([new Text(entry.key)]);
        keyExpr.parent = this;
        keyExpr.PrepareIntoContainer();
      }
      entry.value.PrepareIntoContainer();
    }
  }

  public override EmitExpression(emitter: ProgramEmitter): void {
    let emitted = 0;
    for (const entry of this._entries) {
      if (entry.value.isOmittedFrom(emitter)) continue;
      emitted += 1;
      if (this._holdsProperties && entry.key instanceof Expression && entry.key.canFail) {
        emitter.emitGuarded(2, () => this.emitEntry(entry, emitter));
      } else {
        this.emitEntry(entry, emitter);
      }
    }
    emitter.emit(
      Op.MakeTable,
      emitted,
      0,
      (this.spreadsLast ? TABLE_SPREAD : 0) | (this._isWrittenInPlace ? TABLE_WRITTEN : 0),
    );
  }

  private emitEntry({ key, value }: ObjectExpressionEntry, emitter: ProgramEmitter): void {
    if (key instanceof Expression) {
      emitter.emitObject(key);
    } else if (typeof key === "number") {
      emitter.tableKey(key);
    } else {
      emitter.emit(Op.Str, emitter.string(key));
    }
    const guardsItself = value instanceof ObjectExpression && value._holdsProperties;
    if (this._holdsProperties && value.canFail && !guardsItself) {
      emitter.emitGuarded(1, () => emitter.emitObject(value));
    } else {
      emitter.emitObject(value);
    }
  }

  public override readonly toString = (): string => {
    if (this._entries.length === 0) return "{}";
    return `{${this._entries
      .map((e) =>
        typeof e.key === "number"
          ? `[${e.key}] = ${e.value.toString()}`
          : `${e.key.toString()} = ${e.value.toString()}`,
      )
      .join(", ")}}`;
  };

  public override Equals(obj: ParsedObject): boolean {
    if (!(obj instanceof ObjectExpression)) return false;
    if (obj._entries.length !== this._entries.length) return false;
    if (obj.spreadsLast !== this.spreadsLast) return false;
    for (let i = 0; i < this._entries.length; i++) {
      const a = this._entries[i]!;
      const b = obj._entries[i]!;
      if (a.key instanceof Expression || b.key instanceof Expression) {
        if (
          !(a.key instanceof Expression) ||
          !(b.key instanceof Expression) ||
          !a.key.Equals(b.key)
        ) {
          return false;
        }
      } else if (a.key !== b.key) {
        return false;
      }
      if (!a.value.Equals(b.value)) return false;
    }
    return true;
  }
}
