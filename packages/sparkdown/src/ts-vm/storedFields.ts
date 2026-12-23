import { ObjectValue, StringValue } from "./Value";

export const INDEX_DEPTH_LIMIT = 32;

const STORE_PROPS = "__storeProps";
const INDEX_MARKER = "__index";

export const storedFieldNames = (start: ObjectValue, levels: number): string[] => {
  const names = new Set<string>();
  let level: unknown = start;
  for (let depth = 0; level instanceof ObjectValue && depth < levels; depth += 1) {
    const listed: unknown = level.value?.get(STORE_PROPS);
    if (listed instanceof ObjectValue) {
      for (const name of listed.value?.values() ?? []) {
        if (name instanceof StringValue && name.value !== null) {
          names.add(name.value);
        }
      }
    }
    const meta: unknown = level.metatable;
    level = meta instanceof ObjectValue ? meta.value?.get(INDEX_MARKER) : null;
  }
  return [...names];
};
