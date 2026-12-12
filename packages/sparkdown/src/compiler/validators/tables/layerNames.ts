import {
  configuredLayerNames,
  IMPLICIT_ELEMENT_NAMES,
  LAYER_SPARKLE_KINDS,
  LAYER_STRUCT_TYPES,
  sparkleLayerNames,
  structLayerNames,
} from "../../utils/collectLayerNames";
import type { DerivedTable } from "../contracts";
import { sameStrings, SPARKLE_NAMES, SPARKLE_TREE, type SparkleKind } from "../inputTables";

export const STRUCT_LAYER_NAMES: DerivedTable<readonly [string, string], readonly string[]> = {
  name: "structLayerNames",
  compute: ([type, name], read) => structLayerNames(type, name, read.entry(type, name)),
  equal: sameStrings,
};

export const SPARKLE_LAYER_NAMES: DerivedTable<readonly [SparkleKind, string], readonly string[]> = {
  name: "sparkleLayerNames",
  compute: ([kind, name], read) =>
    sparkleLayerNames(read.get(SPARKLE_TREE, [kind, name]), read.get(SPARKLE_NAMES, "components")),
  equal: sameStrings,
};

export const LAYER_NAME: DerivedTable<string, boolean> = {
  name: "layerName",
  compute: (name, read) => {
    if (IMPLICIT_ELEMENT_NAMES.includes(name)) {
      return true;
    }
    for (const type of LAYER_STRUCT_TYPES) {
      for (const struct of read.names(type)) {
        if (read.get(STRUCT_LAYER_NAMES, [type, struct]).includes(name)) {
          return true;
        }
      }
    }
    for (const kind of LAYER_SPARKLE_KINDS) {
      for (const tree of read.get(SPARKLE_NAMES, kind)) {
        if (read.get(SPARKLE_LAYER_NAMES, [kind, tree]).includes(name)) {
          return true;
        }
      }
    }
    return configuredLayerNames(read.entry("config", "ui")).includes(name);
  },
};
