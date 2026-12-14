export type NameSet = Pick<ReadonlySet<string>, "has">;

export const NO_NAMES: NameSet = { has: () => false };

const typeNameSets = new WeakMap<object, ReadonlySet<string>>();

export function builtinTypeNames(builtins: object | undefined): NameSet {
  if (!builtins) return NO_NAMES;
  let names = typeNameSets.get(builtins);
  if (!names) {
    names = new Set(Object.keys(builtins));
    typeNameSets.set(builtins, names);
  }
  return names;
}
