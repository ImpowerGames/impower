type Struct = Record<string, unknown>;

const NAME_FIELDS = ["$type", "$name"];

const namesDefinition = (value: Struct): boolean => NAME_FIELDS.every((field) => typeof value[field] === "string");

export const mergedBlock = <Merged extends Struct>(above: Struct, own: Struct, merge: () => Merged): Merged => {
  if (namesDefinition(own)) return own as Merged;
  return namesDefinition(above) ? { ...Object.fromEntries(NAME_FIELDS.map((field) => [field, above[field]])), ...merge() } : merge();
};
