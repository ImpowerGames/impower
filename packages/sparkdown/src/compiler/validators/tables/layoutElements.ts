import { closeMatch } from "../../diagnostics/messageFormatting";
import { matchesSelector } from "../../syntax/styleSyntax";
import {
  sparkleElementNames,
  structElementNames,
  type SparkleElementNames,
  type StructElementNames,
} from "../../syntax/layoutElementNames";
import { layoutKinds, type Sparkle } from "../../syntax/variantLayouts";
import type { ComponentNode } from "../../types/sparkleTypes";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { sameJson, sameStrings, SPARKLE_AUTHORED, SPARKLE_DECLARED, SPARKLE_KINDS, SPARKLE_NAMES, SPARKLE_ORDER, SPARKLE_TREE, type SparkleKind } from "../inputTables";

type Trees = NonNullable<Sparkle>;

export const SPARKLE_ELEMENTS: DerivedTable<readonly [SparkleKind, string], SparkleElementNames> = {
  name: "sparkleElements",
  compute: (key, read) => sparkleElementNames(read.get(SPARKLE_TREE, key)),
  equal: sameJson,
};

export const REACHED_COMPONENTS: DerivedTable<readonly [SparkleKind, string], readonly string[]> = {
  name: "reachedComponents",
  compute: ([kind, name], read) => {
    const declared = read.get(SPARKLE_NAMES, "components");
    const reached = new Set<string>();
    const visit = (tags: readonly string[]) => {
      for (const tag of tags) {
        if (reached.has(tag) || !declared.includes(tag)) continue;
        reached.add(tag);
        visit(read.get(SPARKLE_ELEMENTS, ["components", tag]).tags);
      }
    };
    visit(read.get(SPARKLE_ELEMENTS, [kind, name]).tags);
    return [...reached].sort();
  },
  equal: sameStrings,
};

const isBuiltin = (tree: unknown): boolean => (tree as ComponentNode | undefined)?.builtin === true;

export const UNUSED_BUILTIN_COMPONENTS: DerivedTable<string, readonly string[]> = {
  name: "unusedBuiltinComponents",
  compute: (_key, read) => {
    const components = read.get(SPARKLE_NAMES, "components");
    const builtin = components.filter((name) => isBuiltin(read.get(SPARKLE_TREE, ["components", name])));
    const reached = new Set([
      ...read.get(SPARKLE_NAMES, "layouts").flatMap((name) => read.get(REACHED_COMPONENTS, ["layouts", name])),
      ...components.filter((name) => !builtin.includes(name)).flatMap((name) => read.get(REACHED_COMPONENTS, ["components", name])),
    ]);
    return builtin.filter((name) => !reached.has(name));
  },
  equal: sameStrings,
};

export const inUse = (read: ProjectReadView, kind: SparkleKind | "layout" | "component", names: readonly string[]): readonly string[] => {
  if (kind === "layouts" || kind === "layout") return names;
  const unused = read.get(UNUSED_BUILTIN_COMPONENTS, "");
  return names.filter((name) => !unused.includes(name));
};

export const componentsOf = (
  kind: SparkleKind,
  names: readonly string[],
  read: ProjectReadView,
): NonNullable<Trees["components"]> =>
  Object.fromEntries(
    names
      .flatMap((name) => read.get(REACHED_COMPONENTS, [kind, name]))
      .map((tag) => [tag, read.get(SPARKLE_TREE, ["components", tag])]),
  ) as NonNullable<Trees["components"]>;

export const layoutAlone = (name: string, read: ProjectReadView): Trees =>
  ({
    layouts: { [name]: read.get(SPARKLE_TREE, ["layouts", name]) },
    components: componentsOf("layouts", [name], read),
  }) as Trees;

export const LAYOUT_KINDS: DerivedTable<string, readonly string[]> = {
  name: "layoutKinds",
  compute: (layout, read) => [...layoutKinds(layoutAlone(layout, read), layout)],
  equal: sameStrings,
};

export const STRUCT_ELEMENTS: DerivedTable<string, StructElementNames> = {
  name: "structElements",
  compute: (layout, read) => structElementNames(read.entry("layout", layout)),
  equal: sameJson,
};

const findInTrees = <T>(
  read: ProjectReadView,
  authored: boolean,
  find: (elements: SparkleElementNames) => T | undefined,
): T | undefined => {
  for (const kind of SPARKLE_KINDS) {
    for (const name of inUse(read, kind, read.get(SPARKLE_ORDER, kind))) {
      if (read.get(SPARKLE_AUTHORED, [kind, name]) !== authored) continue;
      const found = find(read.get(SPARKLE_ELEMENTS, [kind, name]));
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

const inLayouts = (read: ProjectReadView, name: string, part: "named" | "content"): boolean =>
  SPARKLE_KINDS.some((kind) =>
    inUse(read, kind, read.get(SPARKLE_NAMES, kind)).some((tree) => read.get(SPARKLE_ELEMENTS, [kind, tree])[part].includes(name)),
  ) ||
  read.names("layout").some((layout) => read.get(STRUCT_ELEMENTS, layout)[part].includes(name));

export const ELEMENT_NAMED: DerivedTable<string, boolean> = {
  name: "elementNamed",
  compute: (name, read) =>
    inLayouts(read, name, "named") ||
    read.get(SPARKLE_NAMES, "layouts").some((layout) => read.get(LAYOUT_KINDS, layout).includes(name)),
};

export const LINE_NAMES: DerivedTable<readonly [SparkleKind, string], readonly string[]> = {
  name: "lineNames",
  compute: (key, read) => read.get(SPARKLE_ELEMENTS, key)[read.get(SPARKLE_AUTHORED, key) ? "named" : "filled"],
  equal: sameStrings,
};

const structLineNames = (read: ProjectReadView): string[] =>
  read
    .names("layout")
    .filter((layout) => !read.get(SPARKLE_DECLARED, ["layouts", layout]) || read.get(SPARKLE_AUTHORED, ["layouts", layout]))
    .flatMap((layout) => read.get(STRUCT_ELEMENTS, layout).named);

export const LINE_ELEMENT_NAMED: DerivedTable<string, boolean> = {
  name: "lineElementNamed",
  compute: (name, read) =>
    SPARKLE_KINDS.some((kind) => read.get(SPARKLE_NAMES, kind).some((tree) => read.get(LINE_NAMES, [kind, tree]).includes(name))) ||
    structLineNames(read).includes(name) ||
    read.get(SPARKLE_NAMES, "layouts").some((layout) => read.get(LAYOUT_KINDS, layout).includes(name)),
};

export const CONTENT_NAMED: DerivedTable<string, boolean> = {
  name: "contentNamed",
  compute: (name, read) => inLayouts(read, name, "content"),
};

export const ELEMENT_OF_CLASS: DerivedTable<string, string | undefined> = {
  name: "elementOfClass",
  compute: (name, read) => findInTrees(read, true, ({ classed }) => classed.find(([word]) => word === name)?.[1]),
};

export const ELEMENT_CLOSE_MATCH: DerivedTable<string, string | undefined> = {
  name: "elementCloseMatch",
  compute: (name, read) => {
    const candidates = new Set<string>();
    for (const kind of SPARKLE_KINDS) {
      for (const tree of read.get(SPARKLE_ORDER, kind)) {
        for (const candidate of read.get(LINE_NAMES, [kind, tree])) candidates.add(candidate);
      }
    }
    for (const layout of read.get(SPARKLE_NAMES, "layouts")) {
      for (const candidate of read.get(LAYOUT_KINDS, layout)) candidates.add(candidate);
    }
    for (const candidate of structLineNames(read)) candidates.add(candidate);
    return closeMatch(name, candidates);
  },
};

export const ELEMENT_LABEL: DerivedTable<string, string | undefined> = {
  name: "elementLabel",
  compute: (target, read) => {
    const labelled = ({ labels }: SparkleElementNames) => labels.find((label) => matchesSelector(label, target));
    return findInTrees(read, true, labelled) ?? findInTrees(read, false, labelled);
  },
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
