import { imageHoldersIn, subjectHolds, type ImageHolderEntry } from "../../syntax/layoutElementNames";
import { layoutStreams } from "../../syntax/layoutStreams";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { sameStrings, SPARKLE_KINDS, SPARKLE_NAMES, SPARKLE_TREE, type SparkleKind } from "../inputTables";
import { SPARKLE_ELEMENTS, STRUCT_ELEMENTS } from "./layoutElements";
import { LAYOUT_LIST, LAYOUT_SCREEN, LAYOUTS_LISTING, LAYOUTS_REACHED, LAYOUTS_SHOWN_WITH } from "./slotLists";

type Sparkle = NonNullable<Parameters<typeof layoutStreams>[0]>;
type Components = NonNullable<Sparkle["components"]>;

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

const componentsOf = (kind: SparkleKind, names: readonly string[], read: ProjectReadView): Components =>
  Object.fromEntries(
    names
      .flatMap((name) => read.get(REACHED_COMPONENTS, [kind, name]))
      .map((tag) => [tag, read.get(SPARKLE_TREE, ["components", tag])]),
  ) as Components;

const holderKey = (
  { words, parent, index, holds, inline, branch }: ImageHolderEntry,
  at: ReadonlyMap<ImageHolderEntry, number>,
): string =>
  JSON.stringify([words, parent ? (at.get(parent) ?? holderKey(parent, at)) : null, index, holds, inline ?? null, branch]);

const sameHolders = (a: readonly ImageHolderEntry[], b: readonly ImageHolderEntry[]): boolean => {
  if (a.length !== b.length) return false;
  const inA = new Map(a.map((entry, i) => [entry, i]));
  const inB = new Map(b.map((entry, i) => [entry, i]));
  return a.every((entry, i) => holderKey(entry, inA) === holderKey(b[i]!, inB));
};

export const IMAGE_HOLDERS: DerivedTable<readonly [SparkleKind, string], readonly ImageHolderEntry[]> = {
  name: "imageHolders",
  compute: ([kind, name], read) =>
    imageHoldersIn(
      kind,
      name,
      read.get(SPARKLE_TREE, [kind, name]),
      componentsOf(kind, kind === "layouts" ? [name, ...read.get(LAYOUTS_REACHED, name)] : [name], read),
      (layout) => read.get(SPARKLE_TREE, ["layouts", layout]),
    ),
  equal: sameHolders,
};

export const SUBJECT_HOLDS_IMAGE: DerivedTable<string, boolean | undefined> = {
  name: "subjectHoldsImage",
  compute: (subject, read) =>
    subjectHolds(
      SPARKLE_KINDS.flatMap((kind) => read.get(SPARKLE_NAMES, kind).flatMap((name) => read.get(IMAGE_HOLDERS, [kind, name]))),
      subject,
    ),
};

export const LAYOUTS_SHOWN_IN: DerivedTable<string, readonly string[]> = {
  name: "layoutsShownIn",
  compute: (name, read) => [
    ...read.get(LAYOUT_LIST, name),
    ...read.get(SPARKLE_NAMES, "layouts").filter((layout) => read.get(LAYOUT_SCREEN, layout) === name),
  ],
  equal: sameStrings,
};

export const CLEARS_NO_STREAM: DerivedTable<string, boolean> = {
  name: "clearsNoStream",
  compute: (name, read) => {
    if (name.startsWith("$")) return false;
    if (!read.get(SPARKLE_NAMES, "layouts").includes(name)) return read.get(SPARKLE_NAMES, "screens").includes(name);
    const layouts = { [name]: read.get(SPARKLE_TREE, ["layouts", name]) } as Sparkle["layouts"];
    return layoutStreams({ layouts, components: componentsOf("layouts", [name], read) } as Sparkle, name).length === 0;
  },
};

export const TEXT_FALLBACK: DerivedTable<string, string> = {
  name: "textFallback",
  compute: (_key, read) => {
    const interpreter = read.entry("config", "interpreter");
    const text = interpreter?.fallbacks?.text;
    return typeof text === "string" ? text : "";
  },
};

const treeHoldsElement = (
  kind: SparkleKind,
  name: string,
  element: string,
  read: ProjectReadView,
): boolean =>
  read.get(SPARKLE_ELEMENTS, [kind, name]).named.includes(element) ||
  read
    .get(REACHED_COMPONENTS, [kind, name])
    .some((component) => read.get(SPARKLE_ELEMENTS, ["components", component]).named.includes(element));

const layoutTreeHoldsElement = (
  layoutName: string,
  element: string,
  read: ProjectReadView,
  includeScreen: boolean,
): boolean => {
  if (read.get(SPARKLE_NAMES, "layouts").includes(layoutName)) {
    if (treeHoldsElement("layouts", layoutName, element, read)) return true;
    if (includeScreen) {
      const tree = read.get(SPARKLE_TREE, ["layouts", layoutName]) as { screen?: string } | undefined;
      if (
        tree?.screen &&
        read.get(SPARKLE_NAMES, "screens").includes(tree.screen) &&
        treeHoldsElement("screens", tree.screen, element, read)
      ) {
        return true;
      }
    }
  }
  return (
    read.has("layout", layoutName) &&
    read.get(STRUCT_ELEMENTS, layoutName).named.includes(element)
  );
};

const shownLayoutsHold = (layoutName: string, element: string, read: ProjectReadView): boolean =>
  read.get(LAYOUTS_SHOWN_WITH, layoutName).some((name) => layoutTreeHoldsElement(name, element, read, true));

export const LINE_LAYOUT_HOLDS_ELEMENT: DerivedTable<readonly [lineTarget: string, element: string], boolean> = {
  name: "lineLayoutHoldsElement",
  compute: ([lineTarget, element], read) => {
    if (layoutTreeHoldsElement("main", element, read, true)) return true;
    const configuredInitial = read.entry("config", "ui")?.layouts_initial;
    const initialList: unknown[] = Array.isArray(configuredInitial)
      ? configuredInitial
      : configuredInitial && typeof configuredInitial === "object"
        ? Object.values(configuredInitial)
        : [];
    const screens = read.get(SPARKLE_NAMES, "screens");
    for (const initial of initialList) {
      if (
        typeof initial === "string" &&
        initial &&
        !screens.includes(initial) &&
        (read.get(LAYOUTS_LISTING, initial).length === 0 || read.get(LAYOUT_SCREEN, initial)) &&
        !read.get(LAYOUTS_REACHED, initial).includes(lineTarget) &&
        shownLayoutsHold(initial, element, read)
      ) {
        return true;
      }
    }
    if (shownLayoutsHold(lineTarget, element, read)) return true;
    for (const layoutName of read.get(SPARKLE_NAMES, "layouts")) {
      if (
        layoutTreeHoldsElement(layoutName, lineTarget, read, false) &&
        shownLayoutsHold(layoutName, element, read)
      ) {
        return true;
      }
    }
    for (const layoutName of read.names("layout")) {
      if (
        read.get(STRUCT_ELEMENTS, layoutName).named.includes(lineTarget) &&
        read.get(STRUCT_ELEMENTS, layoutName).named.includes(element)
      ) {
        return true;
      }
    }
    return false;
  },
};
