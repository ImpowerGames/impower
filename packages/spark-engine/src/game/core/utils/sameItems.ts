export const sameFields = (
  a: object,
  b: object,
  same: (x: unknown, y: unknown) => boolean = Object.is,
): boolean => {
  const fields = Object.entries(a);
  return (
    fields.length === Object.keys(b).length &&
    fields.every(([key, value]) => Object.hasOwn(b, key) && same(value, (b as Record<string, unknown>)[key]))
  );
};

const isRecord = (value: unknown): value is object => typeof value === "object" && value !== null;

const sameItem = (a: object, b: object): boolean =>
  sameFields(a, b, (x, y) => x === y || (isRecord(x) && isRecord(y) && sameFields(x, y)));

export const keepSame = <T extends object>(items: readonly T[], held: readonly T[]): T[] => {
  const [first] = items;
  const from = first ? held.findIndex((other) => sameItem(other, first)) : -1;
  return items.map((item, index) => {
    const other = from < 0 ? undefined : held[from + index];
    return other && sameItem(other, item) ? other : item;
  });
};
