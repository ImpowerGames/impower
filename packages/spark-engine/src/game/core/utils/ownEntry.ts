export const ownEntry = <T>(
  table: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined => (table && Object.hasOwn(table, key) ? table[key] : undefined);

export const setOwnEntry = <T>(
  table: Record<string, T>,
  key: string,
  value: T,
): T => {
  Object.defineProperty(table, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return value;
};

export const ownList = <T>(table: Record<string, T[]>, key: string): T[] =>
  ownEntry(table, key) ?? setOwnEntry(table, key, []);
