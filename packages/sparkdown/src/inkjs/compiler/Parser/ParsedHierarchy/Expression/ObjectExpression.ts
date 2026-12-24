import { Expression } from "./Expression";
import { ParsedObject } from "../Object";
import { Text } from "../Text";
import { StringExpression } from "./StringExpression";
import type { VariableReference } from "../Variable/VariableReference";
import type { ProgramEmitter } from "../../../../../program/ProgramEmitter";
import { Op, TABLE_SPREAD } from "../../../../../program/ProgramInstructions";

export type ObjectExpressionKey = string | number | Expression;

export class ObjectExpressionEntry {
  constructor(
    public readonly key: ObjectExpressionKey,
    public readonly value: Expression,
  ) {}
}

export class ObjectExpression extends Expression {
  private _entries: ObjectExpressionEntry[];
  private _checkedReferences: VariableReference[] = [];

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

  get entries(): readonly ObjectExpressionEntry[] {
    return this._entries;
  }

  get checkedReferences(): readonly VariableReference[] {
    return this._checkedReferences;
  }

  public readonly addCheckedReferences = (references: readonly VariableReference[]): void => {
    for (const reference of references) {
      this._checkedReferences.push(reference);
      this.AddContent(reference);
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
    for (const entry of this._entries) {
      if (entry.key instanceof Expression) {
        emitter.emitObject(entry.key);
      } else if (typeof entry.key === "number") {
        emitter.tableKey(entry.key);
      } else {
        emitter.emit(Op.Str, emitter.string(entry.key));
      }
      emitter.emitObject(entry.value);
    }
    emitter.emit(
      Op.MakeTable,
      this._entries.length,
      0,
      this.spreadsLast ? TABLE_SPREAD : 0,
    );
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
