import { closeMatch } from "../../utils/closeMatch";
import { matchesSelector } from "../../utils/elementMatch";
import {
  sparkleElementNames,
  structElementNames,
  type SparkleElementNames,
  type StructElementNames,
} from "../../utils/layoutElementNames";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { sameJson, SPARKLE_NAMES, SPARKLE_ORDER, SPARKLE_TREE, type SparkleKind } from "../inputTables";

export const SPARKLE_KINDS: readonly SparkleKind[] = ["layouts", "screens", "components"];

export const SPARKLE_ELEMENTS: DerivedTable<readonly [SparkleKind, string], SparkleElementNames> = {
  name: "sparkleElements",
  compute: (key, read) => sparkleElementNames(read.get(SPARKLE_TREE, key)),
  equal: sameJson,
};

export const STRUCT_ELEMENTS: DerivedTable<string, StructElementNames> = {
  name: "structElements",
  compute: (layout, read) => structElementNames(read.entry("layout", layout)),
  equal: sameJson,
};

const findInTrees = <T>(read: ProjectReadView, find: (elements: SparkleElementNames) => T | undefined): T | undefined => {
  for (const kind of SPARKLE_KINDS) {
    for (const name of read.get(SPARKLE_ORDER, kind)) {
      const found = find(read.get(SPARKLE_ELEMENTS, [kind, name]));
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

const inLayouts = (read: ProjectReadView, name: string, part: "named" | "content"): boolean =>
  SPARKLE_KINDS.some((kind) =>
    read.get(SPARKLE_NAMES, kind).some((tree) => read.get(SPARKLE_ELEMENTS, [kind, tree])[part].includes(name)),
  ) ||
  read.names("layout").some((layout) => read.get(STRUCT_ELEMENTS, layout)[part].includes(name));

export const ELEMENT_NAMED: DerivedTable<string, boolean> = {
  name: "elementNamed",
  compute: (name, read) => inLayouts(read, name, "named"),
};

export const CONTENT_NAMED: DerivedTable<string, boolean> = {
  name: "contentNamed",
  compute: (name, read) => inLayouts(read, name, "content"),
};

export const ELEMENT_OF_CLASS: DerivedTable<string, string | undefined> = {
  name: "elementOfClass",
  compute: (name, read) => findInTrees(read, ({ classed }) => classed.find(([word]) => word === name)?.[1]),
};

export const ELEMENT_CLOSE_MATCH: DerivedTable<string, string | undefined> = {
  name: "elementCloseMatch",
  compute: (name, read) => {
    const candidates = new Set<string>();
    findInTrees(read, ({ named }) => {
      for (const candidate of named) candidates.add(candidate);
      return undefined;
    });
    for (const layout of read.names("layout")) {
      for (const candidate of read.get(STRUCT_ELEMENTS, layout).named) candidates.add(candidate);
    }
    return closeMatch(name, candidates);
  },
};

export const ELEMENT_LABEL: DerivedTable<string, string | undefined> = {
  name: "elementLabel",
  compute: (target, read) => findInTrees(read, ({ labels }) => labels.find((label) => matchesSelector(label, target))),
};

export const LAYOUT_NAMED: DerivedTable<string, boolean> = {
  name: "layoutNamed",
  compute: (name, read) =>
    !name.startsWith("$") && (read.get(SPARKLE_NAMES, "layouts").includes(name) || read.has("layout", name)),
};

export const SHOWING_NAMED: DerivedTable<string, boolean> = {
  name: "showingNamed",
  compute: (name, read) =>
    !name.startsWith("$") &&
    (read.get(LAYOUT_NAMED, name) || read.get(ELEMENT_NAMED, name) || read.get(CONTENT_NAMED, name)),
};
