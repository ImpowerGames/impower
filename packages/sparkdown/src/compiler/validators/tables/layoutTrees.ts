import { cutsceneHoldsImage } from "../../syntax/cutscenePlace";
import { imageHoldersIn, subjectHolds, type ImageHolderEntry } from "../../syntax/layoutElementNames";
import { layoutStreams } from "../../syntax/layoutStreams";
import { ALWAYS_OPEN_LAYOUTS } from "../../syntax/slotLists";
import type { DerivedTable, ProjectReadView } from "../contracts";
import { SPARKLE_KINDS, SPARKLE_NAMES, SPARKLE_TREE, type SparkleKind } from "../inputTables";
import { componentsOf, inUse, LAYOUT_KINDS, layoutAlone, REACHED_COMPONENTS, SPARKLE_ELEMENTS, STRUCT_ELEMENTS } from "./layoutElements";
import { LAYOUTS_LISTING, LAYOUTS_REACHED, LAYOUTS_SHOWN_WITH } from "./slotLists";



const holderKey = (
  { words, parent, index, holds, inline, branch, kind, written, waits }: ImageHolderEntry,
  at: ReadonlyMap<ImageHolderEntry, number>,
): string =>
  JSON.stringify([words, parent ? (at.get(parent) ?? holderKey(parent, at)) : null, index, holds, inline ?? null, branch, kind ?? null, written, waits]);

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
      SPARKLE_KINDS.flatMap((kind) => inUse(read, kind, read.get(SPARKLE_NAMES, kind)).flatMap((name) => read.get(IMAGE_HOLDERS, [kind, name]))),
      subject,
    ),
};

export const CLEARS_NO_STREAM: DerivedTable<string, boolean> = {
  name: "clearsNoStream",
  compute: (name, read) => {
    if (name.startsWith("$") || !read.get(SPARKLE_NAMES, "layouts").includes(name)) return false;
    return layoutStreams(layoutAlone(name, read), name).length === 0;
  },
};

export const CUTSCENE_HOLDS_IMAGE: DerivedTable<string, boolean> = {
  name: "cutsceneHoldsImage",
  compute: (layout, read) => read.get(SPARKLE_NAMES, "layouts").includes(layout) && cutsceneHoldsImage(layoutAlone(layout, read)),
};

export const TEXT_FALLBACK: DerivedTable<string, string> = {
  name: "textFallback",
  compute: (_key, read) => {
    const interpreter = read.entry("config", "interpreter");
    const text = interpreter?.fallbacks?.text;
    return typeof text === "string" ? text : "";
  },
};

const treeHoldsElement = (layoutName: string, element: string, read: ProjectReadView): boolean =>
  read.get(LAYOUT_KINDS, layoutName).includes(element) ||
  read.get(SPARKLE_ELEMENTS, ["layouts", layoutName]).named.includes(element) ||
  read
    .get(REACHED_COMPONENTS, ["layouts", layoutName])
    .some((component) => read.get(SPARKLE_ELEMENTS, ["components", component]).named.includes(element));

const layoutTreeHoldsElement = (layoutName: string, element: string, read: ProjectReadView): boolean =>
  (read.get(SPARKLE_NAMES, "layouts").includes(layoutName) && treeHoldsElement(layoutName, element, read)) ||
  (read.has("layout", layoutName) && read.get(STRUCT_ELEMENTS, layoutName).named.includes(element));

const shownLayoutsHold = (layoutName: string, element: string, read: ProjectReadView): boolean =>
  read.get(LAYOUTS_SHOWN_WITH, layoutName).some((name) => layoutTreeHoldsElement(name, element, read));

export const LINE_LAYOUT_HOLDS_ELEMENT: DerivedTable<readonly [lineTarget: string, element: string], boolean> = {
  name: "lineLayoutHoldsElement",
  compute: ([lineTarget, element], read) => {
    if (ALWAYS_OPEN_LAYOUTS.some((layout) => layoutTreeHoldsElement(layout, element, read))) return true;
    const configuredInitial = read.entry("config", "ui")?.layouts_initial;
    const initialList: unknown[] = Array.isArray(configuredInitial)
      ? configuredInitial
      : configuredInitial && typeof configuredInitial === "object"
        ? Object.values(configuredInitial)
        : [];
    for (const initial of initialList) {
      if (
        typeof initial === "string" &&
        initial &&
        read.get(LAYOUTS_LISTING, initial).length === 0 &&
        !read.get(LAYOUTS_REACHED, initial).includes(lineTarget) &&
        shownLayoutsHold(initial, element, read)
      ) {
        return true;
      }
    }
    if (shownLayoutsHold(lineTarget, element, read)) return true;
    for (const layoutName of read.get(SPARKLE_NAMES, "layouts")) {
      if (
        layoutTreeHoldsElement(layoutName, lineTarget, read) &&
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
