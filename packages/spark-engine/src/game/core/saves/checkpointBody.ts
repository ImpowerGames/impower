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

const MODULES = "modules";

const partsOf = (module: string, { parts }: HeldState): HeldPart[] =>
  parts.map(({ path, items }) => ({ path: [MODULES, module, ...path], items }));

export const checkpointBody = (
  save: Omit<SaveData, "modules">,
  modules: Iterable<readonly [name: string, held: HeldState]>,
): CheckpointBody => {
  const states: SaveData["modules"] = {};
  const parts: HeldPart[] = [];
  for (const [name, held] of modules) {
    states[name] = held.state;
    parts.push(...partsOf(name, held));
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

export const withModuleState = (body: CheckpointBody, module: string, held: HeldState): CheckpointBody | null => {
  const save = JSON.parse(body.json);
  if (!save[MODULES] || !Object.hasOwn(save[MODULES], module)) {
    return null;
  }
  save[MODULES][module] = held.state;
  return {
    json: JSON.stringify(save),
    parts: [...body.parts.filter(({ path }) => path[1] !== module), ...partsOf(module, held)],
  };
};

const itemsOf = (part: HeldPart | undefined): readonly object[] => (part ? Object.values(part.items) : []);

export const itemCount = (part: HeldPart): number => itemsOf(part).length;

export const itemsAddedAfter = (previous: CheckpointBody | undefined, { parts }: CheckpointBody): object[] =>
  parts.flatMap((part) => {
    const items = itemsOf(part);
    const before = itemsOf(
      previous?.parts.find(({ path }) => path.length === part.path.length && path.every((key, i) => key === part.path[i])),
    );
    if (before.every((item, i) => item === items[i])) {
      return items.slice(before.length);
    }
    const held = new Set(before);
    return items.filter((item) => !held.has(item));
  });
