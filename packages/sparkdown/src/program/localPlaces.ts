export const GLOBAL_PLACE = "~global";

export const placeOfDepth = (depth: number): string => (depth > 0 ? `~${depth}` : "");

export const placedPath = ([first, ...rest]: readonly string[], place: string): string =>
  [`${first ?? ""}${place}`, ...rest].join(".");

export interface PlacedName {
  readonly name: string;
  readonly members: string;
  readonly keys: readonly string[];
  readonly isGlobal: boolean;
}

const PLACED_NAME = /^([^~.]+)~(global|[1-9]\d*)(\..*)?$/;

const parsePlacedName = (text: string): PlacedName | null => {
  const read = PLACED_NAME.exec(text);
  if (!read) return null;
  const name = read[1]!;
  const isGlobal = read[2] === "global";
  const keys = isGlobal
    ? []
    : Array.from({ length: Number(read[2]) + 1 }, (_, i, depth = Number(read[2]) - i) => `${name}${placeOfDepth(depth)}`);
  return { name, members: read[3] ?? "", keys, isGlobal };
};

const placedNames = new Map<string, PlacedName | null>();

export const readPlacedName = (text: string): PlacedName | null => {
  if (!text.includes("~")) return null;
  let placed = placedNames.get(text);
  if (placed === undefined) {
    placed = parsePlacedName(text);
    placedNames.set(text, placed);
  }
  return placed;
};

export const authoredPath = (text: string): string => {
  const placed = readPlacedName(text);
  return placed ? `${placed.name}${placed.members}` : text;
};

export const isAuthoredLocal = (key: string): boolean => !key.includes("$");

const depthOf = (key: string): number => (readPlacedName(key)?.keys.length ?? 1) - 1;

export const newestLocals = (scope: ReadonlyMap<string, unknown>): Map<string, string> => {
  const newest = new Map<string, string>();
  for (const key of scope.keys()) {
    if (!isAuthoredLocal(key)) continue;
    const name = authoredPath(key);
    const held = newest.get(name);
    if (held === undefined || depthOf(held) < depthOf(key)) newest.set(name, key);
  }
  return newest;
};

export const newestLocal = (scope: ReadonlyMap<string, unknown>, name: string): string | undefined =>
  newestLocals(scope).get(name);
