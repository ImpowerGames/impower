type Struct = Record<string, unknown>;

const NAME_FIELDS = ["$type", "$name"];

const namesOf = (value: Struct): Struct =>
  Object.fromEntries(NAME_FIELDS.filter((field) => field in value).map((field) => [field, value[field]]));

export const namesDefinition = (value: Struct): boolean => NAME_FIELDS.some((field) => field in value);

export const isReference = (value: Struct): boolean => namesDefinition(value) && Object.keys(value).every((key) => NAME_FIELDS.includes(key));

export const mergedBlock = <Merged extends Struct>(above: Struct, own: Struct, merge: () => Merged): Merged =>
  namesDefinition(own) ? (own as Merged) : { ...namesOf(above), ...merge() };
