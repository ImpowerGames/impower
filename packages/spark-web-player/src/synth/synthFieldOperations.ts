import { EFFECT, EffectChainState } from "@impower/spark-engine/src/game/modules/audio/utils/synthesizeSound";
import type { FieldOperation, FieldSetValue, FieldSources } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import { fieldTitle, valueAt, type DefinitionChange, type DraftValues } from "../inspector/fieldOperations";

export const REORDERABLE_EFFECTS = ["tremolo", "ring", "wahwah", "bitcrush", "delay"] as const;

type Table = Record<string, unknown>;

export function switchModulator(
  group: string,
  on: boolean,
  inherited: Table | undefined,
  fields: FieldSources | undefined,
  restore?: DraftValues,
): DefinitionChange {
  const inheritedOn = valueAt(inherited, `${group}.on`) === true;
  const local = fields?.[group] != null;
  const label = `${on ? "Enable" : "Disable"} ${fieldTitle(group)}`;
  if (on) {
    if (restore && Object.keys(restore).length && !local) {
      const values: DraftValues = { [`${group}.on`]: true, ...restore };
      const table = Object.fromEntries(Object.entries(values)
        .filter((entry): entry is [string, FieldSetValue] => entry[1] !== undefined)
        .map(([path, value]) => [path.slice(group.length + 1), value]));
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

export function moveEffect(synth: Table, group: string, direction: -1 | 1): DefinitionChange | undefined {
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
  const operations: FieldOperation[] = [];
  const values: DraftValues = {};
  for (const [effect, order] of orders) {
    if (order === orderOf(synth, effect)) continue;
    operations.push({ kind: "set", path: [effect, "order"], value: order });
    values[`${effect}.order`] = order;
  }
  return { label: `Move ${fieldTitle(group)} ${direction < 0 ? "earlier" : "later"}`, operations, values };
}
