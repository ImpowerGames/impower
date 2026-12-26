import type { ProgramRoot } from "../program/ProgramRoot";
import { processHost } from "../program/processHost";
import { silentHost } from "../program/silentHost";
import type { InkObject } from "./Object";
import { ProgramStory } from "./ProgramStory";
import { copyStructuralLinks } from "./StdLib";
import { ObjectValue, type AbstractValue } from "./Value";
import { VmContext } from "./VmContext";

export type GlobalSource = (name: string) => InkObject | undefined;

export class BuiltinValues {
  protected static readonly _made = new WeakMap<ProgramRoot, BuiltinValues>();

  static of(root: ProgramRoot): BuiltinValues {
    let values = this._made.get(root);
    if (!values) {
      values = new BuiltinValues(root);
      this._made.set(root, values);
    }
    return values;
  }

  protected _globals: ReadonlyMap<string, InkObject> | undefined;

  protected constructor(protected readonly _root: ProgramRoot) {}

  protected get globals(): ReadonlyMap<string, InkObject> {
    this._globals ??= new ProgramStory(this._root, {
      context: new VmContext(silentHost(processHost)),
    }).variablesState.globalEntries;
    return this._globals;
  }

  copies(): GlobalSource {
    const made = new Map<ObjectValue, ObjectValue>();
    const copyOf = <T extends InkObject>(value: T): T | ObjectValue => {
      if (!(value instanceof ObjectValue)) {
        return value;
      }
      const held = made.get(value);
      if (held) {
        return held;
      }
      const entries = new Map<string, AbstractValue>();
      const copy = new ObjectValue(entries);
      made.set(value, copy);
      for (const [key, entry] of value.value!) {
        entries.set(key, copyOf(entry));
      }
      copy.metatable = value.metatable && (copyOf(value.metatable) as ObjectValue);
      copy.RestoreFrozen(value.isFrozen);
      copyStructuralLinks(value, copy, (table) => copyOf(table) as ObjectValue);
      return copy;
    };
    return (name) => {
      const value = this.globals.get(name);
      return value && copyOf(value);
    };
  }
}
