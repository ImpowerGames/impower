export const CONTEXT_ENTRY_READER = Symbol("contextEntryReader");

export const getContextEntry = (
  context: { [type: string]: { [name: string]: any } } | undefined,
  type: string,
  name: string,
): any => {
  if (!context) return undefined;
  const reader = (context as any)[CONTEXT_ENTRY_READER] as
    | ((type: string, name: string) => any)
    | undefined;
  if (reader) return reader(type, name);
  if (!Object.hasOwn(context, type)) return undefined;
  const table = context[type];
  return table && Object.hasOwn(table, name) ? table[name] : undefined;
};
