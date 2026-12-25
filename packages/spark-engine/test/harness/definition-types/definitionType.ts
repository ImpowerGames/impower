import { STORY_TEXT_KEY } from "@impower/sparkdown/src/display/storyParts";

export type DefinitionType =
  | { kind: "named"; name: string }
  | { kind: "word"; value: string }
  | { kind: "union"; types: DefinitionType[] }
  | { kind: "array"; element: DefinitionType }
  | { kind: "table"; properties: Map<string, DefinitionType>; values?: DefinitionType; isDefault?: boolean };

export type TableType = Extract<DefinitionType, { kind: "table" }>;

export const named = (name: string): DefinitionType => ({ kind: "named", name });
export const word = (value: string): DefinitionType => ({ kind: "word", value });
export const array = (element: DefinitionType): DefinitionType => ({ kind: "array", element });
export const table = (properties: Iterable<[string, DefinitionType]> = [], values?: DefinitionType): TableType => ({
  kind: "table",
  properties: new Map(properties),
  ...(values && { values }),
});

export const defaultTable = (properties: Iterable<[string, DefinitionType]>, values?: DefinitionType): TableType => ({
  ...table(properties, values),
  isDefault: true,
});

export const ANY = named("any");
export const NIL = named("nil");

const isNamed = (type: DefinitionType, name: string) => type.kind === "named" && type.name === name;
const isNil = (type: DefinitionType) => isNamed(type, "nil");
const isAny = (type: DefinitionType) => isNamed(type, "any");
const membersOf = (type: DefinitionType) => (type.kind === "union" ? type.types : [type]);

export function union(types: readonly DefinitionType[]): DefinitionType {
  const members = [...new Map(types.flatMap(membersOf).map((type) => [printType(type), type])).values()];
  if (members.some(isAny)) return ANY;
  return members.length === 1 ? members[0]! : { kind: "union", types: members };
}

export const optional = (type: DefinitionType): DefinitionType => union([type, NIL]);

export function withoutMembers(type: DefinitionType, removed: readonly DefinitionType[]): DefinitionType {
  const names = new Set(removed.flatMap(membersOf).map(printType));
  const kept = membersOf(type).filter((member) => !names.has(printType(member)));
  return kept.length ? union(kept) : type;
}

export function printType(type: DefinitionType): string {
  switch (type.kind) {
    case "named":
      return type.name;
    case "word":
      return JSON.stringify(type.value);
    case "array":
      return `{ ${printType(type.element)} }`;
    case "table": {
      const fields = [...type.properties].map(([key, value]) => `${key}: ${printType(value)}`).sort();
      if (type.values) fields.push(`[string]: ${printType(type.values)}`);
      return fields.length ? `{ ${fields.join(", ")} }` : "{}";
    }
    case "union": {
      const present = type.types.filter((member) => !isNil(member)).map(printType);
      const text = present.sort().join(" | ");
      if (present.length === type.types.length) return text;
      return present.length > 1 ? `(${text})?` : `${text}?`;
    }
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fieldsOf = (value: Record<string, unknown>) => Object.entries(value).filter(([key]) => !key.startsWith("$"));

function typeNameOf(value: Record<string, unknown>): string | undefined {
  if (STORY_TEXT_KEY in value) return "StoryText";
  return typeof value["$type"] === "string" && typeof value["$name"] === "string" ? value["$type"] : undefined;
}

export function typeOfValue(value: unknown): DefinitionType {
  if (value === null || value === undefined) return NIL;
  if (Array.isArray(value)) return value.length ? array(union(value.map(typeOfValue))) : table();
  if (!isRecord(value)) return named(typeof value);
  const name = typeNameOf(value);
  return name ? named(name) : defaultTable(fieldsOf(value).map(([key, field]) => [key, typeOfValue(field)]));
}

const isEmpty = (value: unknown) =>
  Array.isArray(value) ? value.length === 0 : isRecord(value) && Object.keys(value).length === 0;

export function valueFits(value: unknown, type: DefinitionType): boolean {
  switch (type.kind) {
    case "named":
      if (type.name === "any") return true;
      if (type.name === "nil") return value === null || value === undefined;
      return isRecord(value) ? typeNameOf(value) === type.name : typeof value === type.name;
    case "word":
      return value === type.value;
    case "union":
      return type.types.some((member) => valueFits(value, member));
    case "array":
      return isEmpty(value) || (Array.isArray(value) && value.every((item) => valueFits(item, type.element)));
    case "table": {
      if (!isEmpty(value) && (!isRecord(value) || typeNameOf(value))) return false;
      const fields = new Map(isRecord(value) ? fieldsOf(value) : []);
      return (
        [...type.properties].every(([key, property]) => valueFits(fields.get(key), property)) &&
        [...fields].every(([key, field]) => type.properties.has(key) || (!!type.values && valueFits(field, type.values)))
      );
    }
  }
}

export interface TypeMismatch {
  property: string;
  builtin: string;
  engine: string;
}

export interface TypeComparison {
  mismatches: TypeMismatch[];
  builtinLacks: string[];
  engineLacks: string[];
}

const ANY_NAME = "[string]";

const hasMember = (type: DefinitionType, member: DefinitionType) =>
  membersOf(type).some((each) => printType(each) === printType(member));

const holds = (type: DefinitionType, held: DefinitionType) =>
  isAny(type) || membersOf(held).every((member) => hasMember(type, member));

function openTypeFor(ours: DefinitionType, { properties, values }: TableType & { values: DefinitionType }): DefinitionType {
  const onlyNamed = [...properties.values()].flatMap(membersOf).filter((member) => !hasMember(ours, member));
  const open = withoutMembers(values, onlyNamed);
  return membersOf(open).every(isNil) ? values : open;
}

export function compareDefinition(definition: string, builtin: TableType, engine: TableType): TypeComparison {
  const found: TypeComparison = { mismatches: [], builtinLacks: [], engineLacks: [] };
  const mismatch = (property: string, ours: DefinitionType, theirs: DefinitionType) =>
    found.mismatches.push({ property, builtin: printType(ours), engine: printType(theirs) });

  const compareTables = (path: string, ours: TableType, theirs: TableType, hasDefault: boolean) => {
    for (const [key, type] of ours.properties) {
      const property = `${path}.${key}`;
      const read = theirs.properties.get(key);
      if (read) compare(property, type, read, hasDefault);
      else if (!theirs.values) found.engineLacks.push(property);
      else if (!holds(theirs.values, type)) mismatch(property, type, theirs.values);
    }
    for (const key of theirs.properties.keys()) if (!ours.properties.has(key)) found.builtinLacks.push(`${path}.${key}`);
    if (ours.values && theirs.values) compare(`${path}${ANY_NAME}`, ours.values, openTypeFor(ours.values, { ...theirs, values: theirs.values }), false);
    else if (ours.values) found.engineLacks.push(`${path}${ANY_NAME}`);
    else if (theirs.values) found.builtinLacks.push(`${path}${ANY_NAME}`);
  };

  const compare = (property: string, ours: DefinitionType, read: DefinitionType, hasDefault: boolean) => {
    const theirs = hasDefault && !membersOf(ours).some(isNil) ? withoutMembers(read, [NIL]) : read;
    if (ours.kind === "array" && theirs.kind === "array") compare(`${property}[]`, ours.element, theirs.element, false);
    else if (ours.kind === "table" && theirs.kind === "table" && (ours.properties.size > 0 || ours.values || !theirs.values)) {
      compareTables(property, ours, theirs, hasDefault && !!ours.isDefault);
    } else if (printType(ours) !== printType(theirs)) mismatch(property, ours, theirs);
  };

  compareTables(definition, builtin, engine, true);
  return found;
}
