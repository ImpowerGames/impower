import { getContextEntry } from "../syntax/contextEntries";
import { isInputTable, type ProjectInputs, type ProjectReadView, type Table } from "./contracts";
import { tableKeyId } from "./contracts";

export type LiveInputs = Pick<ProjectInputs, "definitions" | "declaredParentTypes" | "definedEntries" | "writtenValues" | "builtinContext">;

export interface FinishedProgram extends Omit<ProjectInputs, keyof LiveInputs> {
  context?: { [type: string]: { [name: string]: any } };
}

export const finishedProgramView = (
  program: FinishedProgram | undefined | null,
  inputs: LiveInputs = {},
): ProjectReadView => {
  const context = program?.context;
  const allInputs: ProjectInputs = { ...program, ...inputs };
  const names = new Map<string, readonly string[]>();
  let types: readonly string[] | undefined;
  const values = new Map<Table<any, any>, Map<string, unknown>>();
  const view: ProjectReadView = {
    has: (type, name) => getContextEntry(context, type, name) !== undefined,
    entry: (type, name) => getContextEntry(context, type, name),
    names: (type) => {
      let found = names.get(type);
      if (!found) {
        const table = context && Object.hasOwn(context, type) ? context[type] : undefined;
        found = Object.freeze(Object.keys(table ?? {}).sort());
        names.set(type, found);
      }
      return found;
    },
    types: () =>
      (types ??= Object.freeze(
        Object.keys(context ?? {})
          .filter((type) => Object.keys(context![type] ?? {}).length > 0)
          .sort(),
      )),
    get: <Key, Value>(table: Table<Key, Value>, key: Key): Value => {
      let byKey = values.get(table);
      if (!byKey) {
        byKey = new Map();
        values.set(table, byKey);
      }
      const id = tableKeyId(key);
      if (byKey.has(id)) {
        return byKey.get(id) as Value;
      }
      const value = isInputTable(table) ? table.input(key, allInputs) : table.compute(key, view);
      byKey.set(id, value);
      return value;
    },
  };
  return view;
};
