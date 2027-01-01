type Struct = Record<string, unknown>;

const NAME_FIELDS = ["$type", "$name"];

const namesOf = (value: Struct): Struct =>
  Object.fromEntries(NAME_FIELDS.filter((field) => field in value).map((field) => [field, value[field]]));

export const namesDefinition = (value: Struct): boolean => NAME_FIELDS.some((field) => field in value);

export const isReference = (value: Struct): boolean => namesDefinition(value) && Object.keys(value).every((key) => NAME_FIELDS.includes(key));

export const namesLook = (value: Struct): boolean => {
  const { $type, $name } = value;
  return isReference(value) && $type === "filteredimage" && typeof $name === "string" && $name.includes(":");
};

export const mergedHalves = <Merged extends Struct>(above: Struct, own: Struct, merge: () => Merged): Merged =>
  namesDefinition(own) ? (own as Merged) : { ...namesOf(above), ...merge() };

export const mergedBlock = <Merged extends Struct>(above: Struct, own: Struct, merge: () => Merged, styled = false): Merged =>
  namesLook(above) || (styled && namesDefinition(above)) ? (own as Merged) : mergedHalves(above, own, merge);

export type BlockJoin = typeof mergedHalves;

export const mergedStyleBlock: BlockJoin = (above, own, merge) => mergedBlock(above, own, merge, true);
