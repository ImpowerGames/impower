export interface DefinitionShape {
  declares?: "own" | "within";
  open?: true;
  keys?: { [key: string]: DefinitionShape };
  items?: DefinitionShape;
}

export interface DefinitionLayer {
  parents?: readonly string[];
  shape?: DefinitionShape;
}

export interface DefinitionLayers {
  builtin?: DefinitionLayer;
  project?: DefinitionLayer;
}

export type DefinitionLayersByName = { [type: string]: { [name: string]: DefinitionLayers } };

export type DefinitionLayerByName = { [type: string]: { [name: string]: DefinitionLayer } };
