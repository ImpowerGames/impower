import {
  layoutPathsBelow,
  layoutPathsTo,
  layoutsReached,
  listCycle,
  listedLayouts,
  type LayoutLists,
} from "../../syntax/slotLists";
import type { BodyNode } from "../../types/sparkleTypes";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { sameJson, sameStrings, SPARKLE_NAMES, SPARKLE_ORDER, SPARKLE_TREE } from "../inputTables";

type LayoutPaths = readonly (readonly string[])[];

const treeOf = (layout: string, read: ProjectReadView) =>
  read.get(SPARKLE_TREE, ["layouts", layout]) as { screen?: string; children?: readonly BodyNode[] } | undefined;

export const LAYOUT_LIST: DerivedTable<string, readonly string[]> = {
  name: "layoutList",
  compute: (layout, read) =>
    listedLayouts(layout, treeOf(layout, read)?.children, (name) => read.get(SPARKLE_NAMES, "layouts").includes(name)),
  equal: sameStrings,
};

export const LAYOUT_SCREEN: DerivedTable<string, string | undefined> = {
  name: "layoutScreen",
  compute: (layout, read) => treeOf(layout, read)?.screen,
};

export const LAYOUTS_REACHED: DerivedTable<string, readonly string[]> = {
  name: "layoutsReached",
  compute: (layout, read) => layoutsReached((name) => read.get(LAYOUT_LIST, name), layout),
  equal: sameStrings,
};

export const LAYOUT_PATHS: DerivedTable<string, LayoutPaths> = {
  name: "layoutPaths",
  compute: (layout, read) =>
    layoutPathsBelow(layout, {
      listOf: (name) => read.get(LAYOUT_LIST, name),
      reachedFrom: (name) => read.get(LAYOUTS_REACHED, name),
      pathsBelow: (name) => read.get(LAYOUT_PATHS, name),
    }),
  equal: sameJson,
};

const tableLists = (read: ProjectReadView): LayoutLists => ({
  order: read.get(SPARKLE_ORDER, "layouts").filter((name) => !name.startsWith("$")),
  listOf: (layout) => read.get(LAYOUT_LIST, layout),
  reachedFrom: (layout) => read.get(LAYOUTS_REACHED, layout),
  pathsBelow: (layout) => read.get(LAYOUT_PATHS, layout),
  screenOf: (layout) => read.get(LAYOUT_SCREEN, layout),
});

export const LAYOUT_PATHS_TO: DerivedTable<string, LayoutPaths> = {
  name: "layoutPathsTo",
  compute: (name, read) => layoutPathsTo(name, tableLists(read)),
  equal: sameJson,
};

export const LAYOUTS_LISTING: DerivedTable<string, readonly string[]> = {
  name: "layoutsListing",
  compute: (name, read) => read.get(SPARKLE_ORDER, "layouts").filter((layout) => read.get(LAYOUT_LIST, layout).includes(name)),
  equal: sameStrings,
};

export const LAYOUTS_SHOWN_WITH: DerivedTable<string, readonly string[]> = {
  name: "layoutsShownWith",
  compute: (name, read) => {
    const shown = new Set([name, ...read.get(LAYOUTS_REACHED, name)]);
    const outer = new Set(read.get(LAYOUTS_LISTING, name));
    for (const layout of outer) read.get(LAYOUTS_LISTING, layout).forEach((above) => outer.add(above));
    return [...shown, ...[...outer].filter((layout) => !shown.has(layout))];
  },
  equal: sameStrings,
};

export const LAYOUT_LIST_CYCLE: DerivedTable<readonly [layout: string, entry: string], readonly string[] | undefined> = {
  name: "layoutListCycle",
  compute: ([layout, entry], read) =>
    read.get(LAYOUT_LIST, layout).includes(entry)
      ? listCycle((name) => read.get(LAYOUT_LIST, name), layout, entry)
      : undefined,
  equal: sameJson,
};
