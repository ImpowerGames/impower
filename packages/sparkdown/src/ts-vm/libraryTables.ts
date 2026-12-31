import { STDLIB_SIGNATURES } from "../program/stdlib/StdLibSignatures";
import { STDLIB_CONSTANTS } from "../program/stdlib/stdLibConstants";
import { stdLibMarker } from "./StdLibMarker";
import { ObjectValue, Value, type AbstractValue } from "./Value";

export const ALL_LIBRARIES = "";
export const STRING_METATABLE = 'getmetatable("")';

const tables = new Map<string, ObjectValue>();
const names = new WeakMap<object, string>();

const membersOf = (library: string): Map<string, AbstractValue> => {
  const prefix = library === ALL_LIBRARIES ? "" : `${library}.`;
  const members = new Map<string, AbstractValue>();
  for (const name of [...STDLIB_SIGNATURES.keys(), ...Object.keys(STDLIB_CONSTANTS)]) {
    if (!name.startsWith(prefix) || name.startsWith("__")) continue;
    const [member, ...rest] = name.slice(prefix.length).split(".");
    if (members.has(member!)) continue;
    const constant = STDLIB_CONSTANTS[name];
    if (rest.length > 0) members.set(member!, libraryTable(`${prefix}${member}`)!);
    else members.set(member!, constant === undefined ? stdLibMarker(name) : Value.Create(constant)!);
  }
  return members;
};

export const libraryTable = (library: string): ObjectValue | null => {
  const known = tables.get(library);
  if (known) return known;
  const members =
    library === STRING_METATABLE ? new Map<string, AbstractValue>([["__index", libraryTable("string")!]]) : membersOf(library);
  if (members.size === 0) return null;
  const table = new ObjectValue(members);
  table.Freeze();
  tables.set(library, table);
  names.set(members, library);
  return table;
};

export const libraryTableName = (value: unknown): string | null =>
  value instanceof ObjectValue && value.value !== null ? (names.get(value.value) ?? null) : null;
