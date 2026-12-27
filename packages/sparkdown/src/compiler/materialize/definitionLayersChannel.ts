import { joinBlockShapes } from "../syntax/definitionShapes";
import type {
  DefinitionLayer,
  DefinitionLayerByName,
  DefinitionLayers,
  DefinitionLayersByName,
} from "../types/definitionTypes";

const layerOf = (a: DefinitionLayer | undefined, b: DefinitionLayer): DefinitionLayer => {
  if (!a) return b;
  const parents = [...new Set([...(a.parents ?? []), ...(b.parents ?? [])])];
  return {
    ...(parents.length > 0 ? { parents } : {}),
    ...(a.shape || b.shape ? { shape: joinBlockShapes(a.shape, b.shape) } : {}),
  };
};

type LayerTables = Map<string, Map<string, DefinitionLayers>>;

const addLayers = (
  tables: LayerTables,
  origin: keyof DefinitionLayers,
  contribution: DefinitionLayerByName,
): void => {
  for (const [type, layers] of Object.entries(contribution)) {
    let table = tables.get(type);
    if (!table) tables.set(type, (table = new Map()));
    for (const [name, layer] of Object.entries(layers)) {
      const found = table.get(name);
      table.set(name, { ...found, [origin]: layerOf(found?.[origin], layer) });
    }
  }
};

const sameItems = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((item, i) => item === b[i]);

interface Held {
  builtin: DefinitionLayerByName | undefined;
  project: readonly DefinitionLayerByName[];
  amended: readonly DefinitionLayerByName[];
  value: DefinitionLayersByName;
}

export class DefinitionLayersChannel {
  protected _held?: Held;

  build(
    builtin: DefinitionLayerByName | undefined,
    project: readonly DefinitionLayerByName[],
    amended: readonly DefinitionLayerByName[],
    commit: boolean,
  ): DefinitionLayersByName {
    const held = this._held;
    if (held && held.builtin === builtin && sameItems(held.project, project) && sameItems(held.amended, amended)) {
      return held.value;
    }
    const tables: LayerTables = new Map();
    if (builtin) addLayers(tables, "builtin", builtin);
    for (const contribution of project) addLayers(tables, "project", contribution);
    for (const contribution of amended) addLayers(tables, "amended", contribution);
    const value = Object.fromEntries(
      [...tables].map(([type, table]) => [type, Object.fromEntries(table)]),
    );
    if (commit) this._held = { builtin, project, amended, value };
    return value;
  }
}

export const projectLayersOf = (layers: DefinitionLayersByName | undefined): DefinitionLayerByName =>
  Object.fromEntries(
    Object.entries(layers ?? {}).map(([type, table]) => [
      type,
      Object.fromEntries(
        Object.entries(table).flatMap(([name, { project }]) => (project ? [[name, project]] : [])),
      ),
    ]),
  );
