import { closeMatch } from "../../diagnostics/messageFormatting";
import { matchesSelector } from "../../syntax/styleSyntax";
import {
  sparkleElementNames,
  structElementNames,
  type SparkleElementNames,
  type StructElementNames,
} from "../../syntax/viewElementNames";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { sameJson, SPARKLE_KINDS, SPARKLE_NAMES, SPARKLE_ORDER, SPARKLE_TREE, type SparkleKind } from "../inputTables";


export const SPARKLE_ELEMENTS: DerivedTable<readonly [SparkleKind, string], SparkleElementNames> = {
  name: "sparkleElements",
  compute: (key, read) => sparkleElementNames(read.get(SPARKLE_TREE, key)),
  equal: sameJson,
};

export const STRUCT_ELEMENTS: DerivedTable<string, StructElementNames> = {
  name: "structElements",
  compute: (view, read) => structElementNames(read.entry("view", view)),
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

const inViews = (read: ProjectReadView, name: string, part: "named" | "content"): boolean =>
  SPARKLE_KINDS.some((kind) =>
    read.get(SPARKLE_NAMES, kind).some((tree) => read.get(SPARKLE_ELEMENTS, [kind, tree])[part].includes(name)),
  ) ||
  read.names("view").some((view) => read.get(STRUCT_ELEMENTS, view)[part].includes(name));

export const ELEMENT_NAMED: DerivedTable<string, boolean> = {
  name: "elementNamed",
  compute: (name, read) => inViews(read, name, "named"),
};

export const CONTENT_NAMED: DerivedTable<string, boolean> = {
  name: "contentNamed",
  compute: (name, read) => inViews(read, name, "content"),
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
    for (const view of read.names("view")) {
      for (const candidate of read.get(STRUCT_ELEMENTS, view).named) candidates.add(candidate);
    }
    return closeMatch(name, candidates);
  },
};

export const ELEMENT_LABEL: DerivedTable<string, string | undefined> = {
  name: "elementLabel",
  compute: (target, read) => findInTrees(read, ({ labels }) => labels.find((label) => matchesSelector(label, target))),
};

export const VIEW_NAMED: DerivedTable<string, boolean> = {
  name: "viewNamed",
  compute: (name, read) =>
    !name.startsWith("$") && (read.get(SPARKLE_NAMES, "views").includes(name) || read.has("view", name)),
};

export const SHOWING_NAMED: DerivedTable<string, boolean> = {
  name: "showingNamed",
  compute: (name, read) =>
    !name.startsWith("$") &&
    (read.get(VIEW_NAMED, name) || read.get(ELEMENT_NAMED, name) || read.get(CONTENT_NAMED, name)),
};
