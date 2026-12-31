import type { SaveData } from "../types/SaveData";

export type HeldItems = readonly object[] | Readonly<Record<string, object>>;

export interface HeldPart {
  readonly path: readonly string[];
  readonly items: HeldItems;
}

export interface HeldState {
  readonly state: unknown;
  readonly parts: readonly HeldPart[];
}

export interface CheckpointBody {
  readonly json: string;
  readonly parts: readonly HeldPart[];
}

export interface AddedItem {
  readonly path: HeldPart["path"];
  readonly key: string | number;
  readonly item: object;
  readonly bytes: number;
}

const MODULES = "modules";

export const checkpointBody = (
  save: Omit<SaveData, "modules">,
  modules: Iterable<readonly [name: string, held: HeldState]>,
): CheckpointBody => {
  const states: SaveData["modules"] = {};
  const parts: HeldPart[] = [];
  for (const [name, held] of modules) {
    states[name] = held.state;
    for (const { path, items } of held.parts) {
      parts.push({ path: [MODULES, name, ...path], items });
    }
  }
  return { json: JSON.stringify({ [MODULES]: states, ...save }), parts };
};

export const readCheckpointBody = ({ json, parts }: CheckpointBody): SaveData => {
  const save = JSON.parse(json);
  for (const { path, items } of parts) {
    const parent = path.slice(0, -1).reduce((record, key) => record[key], save);
    parent[path.at(-1)!] = JSON.parse(JSON.stringify(items));
  }
  return save;
};

export const withModuleState = (body: CheckpointBody, module: string, state: unknown): CheckpointBody | null => {
  const save = JSON.parse(body.json);
  if (!save[MODULES] || !Object.hasOwn(save[MODULES], module)) {
    return null;
  }
  save[MODULES][module] = state;
  return {
    json: JSON.stringify(save),
    parts: body.parts.filter(({ path }) => path[1] !== module),
  };
};

const itemsAt = (body: CheckpointBody | undefined, path: HeldPart["path"]): HeldItems | undefined =>
  body?.parts.find((part) => part.path.length === path.length && part.path.every((key, i) => key === path[i]))?.items;

const itemOf = (items: HeldItems | undefined, key: string | number): object | undefined =>
  (items as Readonly<Record<string | number, object>> | undefined)?.[key];

export const itemCount = ({ items }: HeldPart): number =>
  Array.isArray(items) ? items.length : Object.keys(items).length;

export const holdsItem = (body: CheckpointBody, { path, key, item }: AddedItem): boolean =>
  itemOf(itemsAt(body, path), key) === item;

export const itemsAddedAfter = (previous: CheckpointBody | undefined, body: CheckpointBody): AddedItem[] =>
  body.parts.flatMap(({ path, items }) => {
    const before = itemsAt(previous, path);
    const added: AddedItem[] = [];
    const add = (key: string | number): boolean => {
      const item = itemOf(items, key)!;
      if (item === itemOf(before, key)) {
        return false;
      }
      added.push({ path, key, item, bytes: JSON.stringify(item).length * 2 });
      return true;
    };
    if (Array.isArray(items)) {
      for (let at = items.length - 1; at >= 0 && add(at); at -= 1);
    } else {
      Object.keys(items).forEach(add);
    }
    return added;
  });
