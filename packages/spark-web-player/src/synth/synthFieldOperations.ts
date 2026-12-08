import { EFFECT, EffectChainState } from "@impower/spark-engine/src/game/modules/audio/utils/synthesizeSound";
import type { SynthFieldSources, SynthFieldValue, SynthOperation, SynthSetValue } from "@impower/sparkdown/src/compiler/utils/synthFieldSources";

export type SynthDraftValues = Record<string, SynthFieldValue | readonly unknown[] | undefined>;

export interface SynthChange {
  label: string;
  operations: SynthOperation[];
  values: SynthDraftValues;
}

export const REORDERABLE_EFFECTS = ["tremolo", "ring", "wahwah", "bitcrush", "delay"] as const;

type Table = Record<string, unknown>;

const isTable = (value: unknown): value is Table =>
  value != null && typeof value === "object" && !Array.isArray(value);

const isIndex = (key: string) => /^\d+$/.test(key);

export const valueAt = (table: unknown, path: string): unknown => {
  if (!path) return table;
  let value = table;
  for (const key of path.split(".")) {
    if (Array.isArray(value) && isIndex(key)) {
      value = value[Number(key)];
      continue;
    }
    if (!isTable(value)) return undefined;
    value = value[key];
  }
  return value;
};

const clone = <T>(value: T): T => (value === undefined ? value : structuredClone(value));

export function applySynthValues(synth: Table, inherited: Table | undefined, values: SynthDraftValues): Table {
  let result = clone(synth);
  for (const [path, value] of Object.entries(values)) {
    const next = value === undefined ? clone(valueAt(inherited, path)) : value;
    if (!path) {
      if (isTable(next)) result = { ...clone(next), ...(result["$type"] ? { $type: result["$type"] } : {}), ...(result["$name"] ? { $name: result["$name"] } : {}) };
      continue;
    }
    if (next === undefined) continue;
    const keys = path.split(".");
    let table = result;
    for (const key of keys.slice(0, -1)) {
      if (!isTable(table[key]) && !Array.isArray(table[key])) table[key] = {};
      table = table[key] as Table;
    }
    table[keys[keys.length - 1]!] = next;
  }
  return result;
}

const title = (path: string) => path.split(".").map((part) => part.replaceAll("_", " ")).join(" ");

export function setField(path: string, value: SynthFieldValue, step?: number): SynthChange {
  return {
    label: `Change ${title(path)}`,
    operations: [{ kind: "set", path: path.split("."), value, ...(step ? { step } : {}) }],
    values: { [path]: value },
  };
}

export function resetField(path: string): SynthChange {
  return {
    label: path ? `Reset ${title(path)}` : "Reset synth",
    operations: [{ kind: "reset", path: path ? path.split(".") : [] }],
    values: { [path]: undefined },
  };
}

export function restorableValues(group: string, fields: SynthFieldSources | undefined): SynthDraftValues {
  const values: SynthDraftValues = {};
  const lists = new Map<string, unknown[] | null>();
  for (const [path, source] of Object.entries(fields ?? {})) {
    if (!path.startsWith(`${group}.`)) continue;
    const keys = path.split(".");
    const index = keys.findIndex(isIndex);
    if (index < 0) {
      if (source.kind === "literal" && !path.endsWith(".on")) values[path] = source.value;
      continue;
    }
    const list = keys.slice(0, index).join(".");
    if (lists.get(list) === null) continue;
    if (source.kind === "expression") {
      lists.set(list, null);
      continue;
    }
    if (source.kind !== "literal") continue;
    const items = lists.get(list) ?? [];
    lists.set(list, items);
    let container: Record<string, unknown> = items as unknown as Record<string, unknown>;
    const rest = keys.slice(index);
    rest.slice(0, -1).forEach((key, depth) => {
      container[key] ??= isIndex(rest[depth + 1]!) ? [] : {};
      container = container[key] as Record<string, unknown>;
    });
    container[rest[rest.length - 1]!] = source.value;
  }
  for (const [list, items] of lists) {
    if (items) values[list] = items;
  }
  return values;
}

export function switchModulator(
  group: string,
  on: boolean,
  inherited: Table | undefined,
  fields: SynthFieldSources | undefined,
  restore?: SynthDraftValues,
): SynthChange {
  const inheritedOn = valueAt(inherited, `${group}.on`) === true;
  const local = fields?.[group] != null;
  const label = `${on ? "Enable" : "Disable"} ${title(group)}`;
  if (on) {
    if (restore && Object.keys(restore).length && !local) {
      const values: SynthDraftValues = { [`${group}.on`]: true, ...restore };
      const table: Record<string, SynthSetValue> = Object.fromEntries(Object.entries(values)
        .filter((entry) => entry[1] !== undefined)
        .map(([path, value]) => [path.slice(group.length + 1), value as SynthSetValue]));
      return { label, operations: [{ kind: "set", path: [group], value: table }], values };
    }
    if (inheritedOn && fields?.[`${group}.on`]) {
      return { label, operations: [{ kind: "reset", path: [group, "on"] }], values: { [`${group}.on`]: true } };
    }
    return { label, operations: [{ kind: "set", path: [group, "on"], value: true }], values: { [`${group}.on`]: true } };
  }
  if (!inheritedOn && local && fields?.[`${group}.on`]?.kind !== "expression") {
    return { label, operations: [{ kind: "reset", path: [group] }], values: { [group]: undefined } };
  }
  return { label, operations: [{ kind: "set", path: [group, "on"], value: false }], values: { [`${group}.on`]: false } };
}

const EFFECT_TYPES: Record<(typeof REORDERABLE_EFFECTS)[number], number> = {
  tremolo: EFFECT.TREMOLO,
  ring: EFFECT.RING,
  wahwah: EFFECT.WAHWAH,
  bitcrush: EFFECT.BITCRUSH,
  delay: EFFECT.DELAY,
};

const typeOf = (group: string) => EFFECT_TYPES[group as (typeof REORDERABLE_EFFECTS)[number]];

const authoredOrder = (synth: Table, group: string) => {
  const order = valueAt(synth, `${group}.order`);
  return typeof order === "number" && Number.isFinite(order) ? order : undefined;
};

const orderOf = (synth: Table, group: string) => (authoredOrder(synth, group) ?? typeOf(group)) | 0;

export function effectChain(synth: Table): string[] {
  const chain = new EffectChainState();
  for (const group of REORDERABLE_EFFECTS) chain.addEffect(typeOf(group), authoredOrder(synth, group));
  chain.orderEffects();
  return Array.from(chain.effectChain.subarray(0, chain.effectChainLength),
    (type) => REORDERABLE_EFFECTS.find((group) => typeOf(group) === type)!);
}

export function moveEffect(synth: Table, group: string, direction: -1 | 1): SynthChange | undefined {
  const chain = effectChain(synth);
  const index = chain.indexOf(group);
  const swap = index + direction;
  if (index < 0 || swap < 0 || swap >= chain.length) return undefined;
  const next = [...chain];
  [next[index], next[swap]] = [next[swap]!, next[index]!];
  const orders = new Map<string, number>();
  let previous: [number, number] | undefined;
  for (const effect of next) {
    const effective = orderOf(synth, effect);
    const type = typeOf(effect);
    let order = effective;
    if (previous && !(effective > previous[0] || (effective === previous[0] && type > previous[1]))) {
      order = type > previous[1] ? previous[0] : previous[0] + 1;
    }
    orders.set(effect, order);
    previous = [order, type];
  }
  if ([...orders.values()].some((order) => order !== (order | 0))) {
    next.forEach((effect, position) => orders.set(effect, position));
  }
  const operations: SynthOperation[] = [];
  const values: SynthDraftValues = {};
  for (const [effect, order] of orders) {
    if (order === orderOf(synth, effect)) continue;
    operations.push({ kind: "set", path: [effect, "order"], value: order });
    values[`${effect}.order`] = order;
  }
  return { label: `Move ${title(group)} ${direction < 0 ? "earlier" : "later"}`, operations, values };
}
