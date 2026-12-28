export const GLOBAL_PLACE = "~global";

export const placeOfDepth = (depth: number): string => (depth > 0 ? `~${depth}` : "");

export const placeOfDepths = (depths: readonly number[]): string => {
  const [first = 0] = depths;
  const isEveryDepth = depths.length === first + 1;
  return isEveryDepth ? placeOfDepth(first) : `~${depths.join(",")}${depths.length > 1 ? "" : ","}`;
};

export const placedPath = ([first, ...rest]: readonly string[], place: string): string =>
  [`${first ?? ""}${place}`, ...rest].join(".");

export interface PlacedName {
  readonly name: string;
  readonly members: string;
  readonly keys: readonly string[];
}

const PLACED_NAME = /^([^~.]+)~(global|[1-9][\d,]*)(\..*)?$/;

const depthsOf = (place: string): number[] =>
  place.includes(",")
    ? place.split(",").filter(Boolean).map(Number)
    : Array.from({ length: Number(place) + 1 }, (_, i) => Number(place) - i);

const parsePlacedName = (text: string): PlacedName | null => {
  const read = PLACED_NAME.exec(text);
  if (!read) return null;
  const name = read[1]!;
  const keys = read[2] === "global" ? [] : depthsOf(read[2]!).map((depth) => `${name}${placeOfDepth(depth)}`);
  return { name, members: read[3] ?? "", keys };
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

const depthOf = (key: string): number => Number(key.split("~")[1] ?? 0);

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
