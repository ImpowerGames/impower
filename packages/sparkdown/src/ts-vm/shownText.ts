import { shownFields } from "./definitionBlocks";
import { ObjectValue, type AbstractValue } from "./Value";

interface ShownTables {
  readonly texts: Map<ObjectValue, string>;
  cuts: number;
}

const CUT = "{...}";

export function shownText(value: AbstractValue, open = new Set<ObjectValue>(), shown: ShownTables | null = null): string {
  if (!(value instanceof ObjectValue) || value.value === null) return value.toString();
  const known = shown && (open.has(value) ? CUT : shown.texts.get(value));
  if (known) {
    if (known === CUT) shown.cuts += 1;
    return known;
  }
  const cuts = shown?.cuts;
  const texts: string[] = [];
  open.add(value);
  for (const [key, { field, isOwn }] of shownFields(value)) {
    const tables = shown ?? (isOwn ? null : { texts: new Map(), cuts: 0 });
    texts.push(`${key} = ${field ? shownText(field, open, tables) : "null"}`);
  }
  open.delete(value);
  const text = `{${texts.join(", ")}}`;
  shown?.texts.set(value, shown.cuts === cuts ? text : CUT);
  return text;
}
