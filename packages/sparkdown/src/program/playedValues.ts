import {
  SEED_KEY,
  definedNameOf,
  fieldId,
  fieldKeyOf,
  formatLiteral,
  isCountKey,
  isLiteralTable,
  listingItems,
  literalTableFields,
  movePlaceKey,
  ownEntry,
  parseLiteral,
  placeLineMove,
  placeLinesOf,
  setOwnEntry,
  type LiteralTable,
  type StartingValueItem,
  type StartingValueListing,
  type StartingValueSet,
  type StartingValues,
} from "./startingValueLiterals";

export interface PlayedValueSet {
  values: StartingValueSet;
  draw?: number;
  turn?: number;
  visitedAt?: Record<string, number>;
}

export type PlayedValues = Record<string, PlayedValueSet>;

const holdsValues = (set: PlayedValueSet): boolean => Object.keys(set.values).length > 0;

const withVisitedAt = (
  { visitedAt: _, ...set }: PlayedValueSet,
  visitedAt: Record<string, number>,
): PlayedValueSet => (Object.keys(visitedAt).length > 0 ? { ...set, visitedAt } : set);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const formattedText = (text: string): string => {
  const parsed = parseLiteral(text);
  return parsed.ok ? formatLiteral(parsed.value) : text;
};

const tableOf = (text: string | undefined): LiteralTable | undefined => {
  const parsed = text === undefined ? undefined : parseLiteral(text);
  return parsed?.ok && isLiteralTable(parsed.value) ? parsed.value : undefined;
};

const fieldTexts = (table: LiteralTable): Map<string, string> =>
  new Map([...literalTableFields(table)].map(([id, { value }]) => [id, formatLiteral(value)]));

const keepTableOnce = (values: StartingValueSet, item: StartingValueItem): void => {
  const table = tableOf(ownEntry(values, item.key));
  const firstTable = tableOf(item.first);
  if (!table || !firstTable) {
    return;
  }
  const run = fieldTexts(table);
  const first = fieldTexts(firstTable);
  const listed = new Map(
    (item.fields ?? []).flatMap(({ key }) => {
      const field = fieldKeyOf(key.slice(item.key.length));
      return field === undefined ? [] : [[fieldId(field), key] as const];
    }),
  );
  const heldByFields = [...new Set([...run.keys(), ...first.keys()])].every(
    (id) =>
      run.get(id) === first.get(id) ||
      (listed.has(id) && Object.hasOwn(values, listed.get(id)!)),
  );
  if (heldByFields) {
    delete values[item.key];
    return;
  }
  const absent = definedNameOf(table) ? undefined : "nil";
  for (const [id, key] of listed) {
    if (Object.hasOwn(values, key) && (run.get(id) ?? absent) === formattedText(values[key]!)) {
      delete values[key];
    }
  }
};

export const playedRowsOf = (
  brought: Readonly<StartingValueSet>,
  listing: StartingValueListing,
  draw: number,
): StartingValueSet => {
  const values = { ...brought };
  listing.items.forEach((item) => keepTableOnce(values, item));
  const seed = listingItems(listing).find(({ key }) => key === SEED_KEY);
  return seed && draw !== 0 ? { ...values, [SEED_KEY]: values[SEED_KEY] ?? seed.first } : values;
};

const playedSetFrom = (stored: unknown): PlayedValueSet | null => {
  if (!isRecord(stored) || !isRecord(stored["values"])) {
    return null;
  }
  const values: StartingValueSet = {};
  for (const [key, value] of Object.entries(stored["values"])) {
    if (typeof value === "string") {
      values[key] = value;
    }
  }
  const visitedAt: Record<string, number> = {};
  for (const [key, turn] of Object.entries(isRecord(stored["visitedAt"]) ? stored["visitedAt"] : {})) {
    if (isCountKey(key) && Number.isInteger(turn) && Object.hasOwn(values, key)) {
      visitedAt[key] = turn as number;
    }
  }
  const { draw, turn } = stored;
  return withVisitedAt(
    {
      values,
      ...(Number.isInteger(draw) ? { draw: draw as number } : {}),
      ...(Number.isInteger(turn) ? { turn: turn as number } : {}),
    },
    visitedAt,
  );
};

export const playedValuesFrom = (stored: unknown): PlayedValues => {
  const out: PlayedValues = {};
  for (const [scene, storedSet] of Object.entries(isRecord(stored) ? stored : {})) {
    const set = playedSetFrom(storedSet);
    if (set && holdsValues(set)) {
      setOwnEntry(out, scene, set);
    }
  }
  return out;
};

export const recordPlayedValues = (played: PlayedValues, run: PlayedValues): PlayedValues => {
  const out = { ...played };
  for (const [scene, set] of Object.entries(run)) {
    if (holdsValues(set)) {
      setOwnEntry(out, scene, set);
    } else {
      delete out[scene];
    }
  }
  return out;
};

export const forgetPlayedScene = (played: PlayedValues, scene: string): PlayedValues => {
  const out = { ...played };
  delete out[scene];
  return out;
};

export const forgetPlayedValues = (
  played: PlayedValues,
  scene: string,
  keys: readonly string[],
): PlayedValues => {
  const set = ownEntry(played, scene);
  if (!set) {
    return played;
  }
  const values = { ...set.values };
  const visitedAt = { ...set.visitedAt };
  for (const key of keys) {
    delete values[key];
    delete visitedAt[key];
  }
  const { draw: _, ...undrawn } = set;
  const kept = withVisitedAt({ ...(keys.includes(SEED_KEY) ? undrawn : set), values }, visitedAt);
  if (!holdsValues(kept)) {
    return forgetPlayedScene(played, scene);
  }
  const out = { ...played };
  setOwnEntry(out, scene, kept);
  return out;
};

export const playedPlaceLinesOf = (played: PlayedValues, uri: string): number[] => {
  const values: StartingValues = {};
  for (const [scene, set] of Object.entries(played)) {
    setOwnEntry(values, scene, set.values);
  }
  return placeLinesOf(values, uri);
};

export const movePlayedPlaceLines = (
  played: PlayedValues,
  uri: string,
  moves: ReadonlyMap<number, number | null>,
): PlayedValues => {
  let changed = false;
  const moved = <T>(record: Readonly<Record<string, T>>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [key, value] of Object.entries(record)) {
      const to = placeLineMove(key, uri, moves);
      changed ||= to !== undefined;
      if (to !== null) {
        out[to === undefined ? key : movePlaceKey(key, to)] = value;
      }
    }
    return out;
  };
  const out: PlayedValues = {};
  for (const [scene, set] of Object.entries(played)) {
    const kept = withVisitedAt({ ...set, values: moved(set.values) }, moved(set.visitedAt ?? {}));
    if (holdsValues(kept)) {
      setOwnEntry(out, scene, kept);
    }
  }
  return changed ? out : played;
};
