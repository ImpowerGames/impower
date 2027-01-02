import { setStructField } from "../../program/StructDefinition";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { holdsContextVariable } from "../syntax/contextEntries";
import { inheritDefaults, isStructMap, withoutCleared, writtenKeys } from "../syntax/inheritDefaults";
import type { AmendMode, ClearedKeys, OwnValues, WrittenValues } from "../types/definitionTypes";
import type { Struct } from "./styleFields";

type Definitions = { [type: string]: { [name: string]: any } };

export interface WrittenKeys {
  type: string;
  name: string;
  mode?: AmendMode;
  keys: OwnValues;
  isRead: boolean;
}

const keyOf = (type: string, name: string): string => `${type}/${name}`;

const isRead = ({ values, own }: WrittenValues): boolean =>
  !values.some(({ runtime, value }) => runtime || holdsContextVariable(value)) && !(isStructMap(own) && Object.keys(own).length > values.length);

export function writtenKeysBesideUnread(written: readonly WrittenValues[]): WrittenKeys[] {
  const kinds = new Set(written.flatMap((values) => (isRead(values) ? [] : [values.type])));
  return written.flatMap((values) => {
    const { type, name, mode, own, keys = own } = values;
    return kinds.has(type) && keys !== undefined ? [{ type, name, ...(mode ? { mode } : {}), keys, isRead: isRead(values) }] : [];
  });
}

function givenIn(keys: OwnValues): Struct {
  const given: Struct = {};
  for (const [key, inner] of Object.entries(isStructMap(keys) ? keys : {})) {
    if (inner !== false) setStructField(given, key, inner === true ? true : givenIn(inner));
  }
  return given;
}

function clearedIn(keys: OwnValues): ClearedKeys {
  const cleared: ClearedKeys = {};
  for (const [key, inner] of Object.entries(isStructMap(keys) ? keys : {})) {
    if (inner !== true) setStructField(cleared, key, inner === false ? true : clearedIn(inner));
  }
  return cleared;
}

export class WrittenPlaces {
  protected _own = new Map<string, Struct>();

  protected _unread = new Set<string>();

  readonly kinds: ReadonlySet<string>;

  constructor(written: readonly WrittenKeys[], seeded: Definitions) {
    this.kinds = new Set(written.map(({ type }) => type));
    for (const type of this.kinds) {
      for (const [name, struct] of Object.entries(seeded[type] ?? {})) {
        if (isStructMap(struct)) this._own.set(keyOf(type, name), writtenKeys(struct));
      }
    }
    for (const each of written) if (!each.mode) this.write(each);
    for (const each of written) if (each.mode) this.write(each);
  }

  protected write({ type, name, mode, keys, isRead }: WrittenKeys): void {
    const key = keyOf(type, name);
    const held = mode === "replace" ? {} : withoutCleared(this._own.get(key) ?? {}, clearedIn(keys));
    this._own.set(key, inheritDefaults(held, givenIn(keys), type === "style"));
    if (!isRead) this._unread.add(key);
  }

  of(type: string, name: string, parents: ReadonlyMap<string, string>): Struct | undefined {
    const line = [name];
    for (let parent = parents.get(keyOf(type, name)); parent !== undefined && !line.includes(parent); parent = parents.get(keyOf(type, parent))) line.unshift(parent);
    const isStyle = type === "style";
    if (![KIND_DEFAULTS, ...line].some((each) => this._unread.has(keyOf(type, each)))) return undefined;
    const ownOf = (each: string): Struct => this._own.get(keyOf(type, each)) ?? {};
    const given = line.map(ownOf).reduce((above, below) => inheritDefaults(above, below, isStyle));
    return name === KIND_DEFAULTS ? given : inheritDefaults(ownOf(KIND_DEFAULTS), given, false, isStyle);
  }
}
