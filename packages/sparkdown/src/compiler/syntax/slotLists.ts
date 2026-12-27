import { ownEntry } from "../../program/startingValueLiterals";
import type { SparkProgram } from "../types/programTypes";
import type { BodyNode } from "../types/sparkleTypes";
import { controlFlowBodies } from "./outerElements";

export const MANAGED_LAYOUTS: ReadonlySet<string> = new Set(["main", "loading", "ending"]);

const NONE: readonly string[] = [];

export type LayoutNamesOf = (layout: string) => readonly string[];

export type LayoutPathsOf = (layout: string) => readonly (readonly string[])[];

export interface LayoutLists {
  order: readonly string[];
  listOf: LayoutNamesOf;
  listing: LayoutNamesOf;
  reachedFrom: LayoutNamesOf;
  pathsBelow: LayoutPathsOf;
  screenOf: (layout: string) => string | undefined;
}

const childBodies = (node: BodyNode): readonly (readonly BodyNode[] | undefined)[] => {
  switch (node.kind) {
    case "element":
    case "fill":
      return [node.children];
    case "slot":
      return [];
    default:
      return controlFlowBodies(node);
  }
};

export const slotEntries = (nodes: readonly BodyNode[] | undefined): readonly string[] => {
  for (const node of nodes ?? []) {
    const listed =
      node.kind === "slot"
        ? (node.entries ?? NONE)
        : (childBodies(node).map(slotEntries).find(({ length }) => length > 0) ?? NONE);
    if (listed.length > 0) return listed;
  }
  return NONE;
};

export const listedLayouts = (
  layout: string,
  children: readonly BodyNode[] | undefined,
  declared: (name: string) => boolean,
): string[] =>
  MANAGED_LAYOUTS.has(layout)
    ? []
    : [...new Set(slotEntries(children))].filter((entry) => !MANAGED_LAYOUTS.has(entry) && declared(entry));

export const layoutListings = (order: readonly string[], listOf: LayoutNamesOf): ReadonlyMap<string, readonly string[]> => {
  const listings = new Map<string, string[]>();
  for (const layout of order) {
    for (const entry of listOf(layout)) {
      const outer = listings.get(entry);
      if (outer) outer.push(layout);
      else listings.set(entry, [layout]);
    }
  }
  return listings;
};

export const layoutsReached = (listOf: LayoutNamesOf, layout: string): string[] => {
  const reached = new Set(listOf(layout));
  for (const at of reached) listOf(at).forEach((entry) => reached.add(entry));
  return [...reached];
};

export const listCycle = (listOf: LayoutNamesOf, layout: string, entry: string): string[] | undefined => {
  const from = new Map([[entry, layout]]);
  for (const at of from.keys()) {
    if (at === layout) break;
    for (const next of listOf(at)) {
      if (!from.has(next)) from.set(next, at);
    }
  }
  if (!from.has(layout)) return undefined;
  const chain = [layout];
  for (let at = from.get(layout)!; at !== layout; at = from.get(at)!) chain.unshift(at);
  return [layout, ...chain];
};

const soundEntries = (layout: string, { listOf, reachedFrom }: Pick<LayoutLists, "listOf" | "reachedFrom">): string[] =>
  listOf(layout).filter((entry) => entry !== layout && !reachedFrom(entry).includes(layout));

export const layoutPathsBelow = (
  layout: string,
  lists: Pick<LayoutLists, "listOf" | "reachedFrom" | "pathsBelow">,
): string[][] =>
  soundEntries(layout, lists).flatMap((entry) => [
    [layout, entry],
    ...lists.pathsBelow(entry).map((path) => [layout, ...path]),
  ]);

type PathLists = Pick<LayoutLists, "listing" | "reachedFrom" | "pathsBelow" | "screenOf">;

const pathStarts = (name: string, { listing, reachedFrom, screenOf }: PathLists): string[][] => {
  const above = new Set([name]);
  for (const at of above) listing(at).forEach((outer) => above.add(outer));
  return [...above]
    .filter((layout) => !MANAGED_LAYOUTS.has(layout))
    .flatMap((layout) => {
      const screen = screenOf(layout);
      const inner = listing(layout).some((outer) => outer !== layout && !reachedFrom(layout).includes(outer));
      return screen ? [[screen, layout]] : inner ? [] : [[layout]];
    });
};

export const layoutPathsTo = (name: string, lists: PathLists): string[][] => {
  const placeAt = (path: readonly string[], back: number) =>
    lists.listing(path[path.length - back]!).indexOf(path[path.length - 1 - back] ?? "");
  const inOrder = (a: readonly string[], b: readonly string[]): number => {
    let back = 1;
    while (back < a.length && back < b.length && placeAt(a, back) === placeAt(b, back)) back += 1;
    return placeAt(a, back) - placeAt(b, back);
  };
  const paths = pathStarts(name, lists)
    .flatMap((start) => [start, ...lists.pathsBelow(start.at(-1)!).map((path) => [...start.slice(0, -1), ...path])])
    .filter((path) => path.length > 1 && path.at(-1) === name);
  return [...new Map(paths.map((path) => [openDirective(path), path])).values()].sort(inOrder);
};

const memoized = <T>(compute: (layout: string) => T): ((layout: string) => T) => {
  const known = new Map<string, T>();
  return (layout) => {
    if (!known.has(layout)) known.set(layout, compute(layout));
    return known.get(layout)!;
  };
};

const programLists = new WeakMap<object, LayoutLists>();

export const layoutListsOf = (program: SparkProgram | undefined): LayoutLists => {
  const layouts = program?.sparkle?.layouts ?? {};
  const known = programLists.get(layouts);
  if (known) return known;
  const order = Object.keys(layouts).filter((name) => !name.startsWith("$"));
  const listOf = memoized((layout) =>
    listedLayouts(layout, ownEntry(layouts, layout)?.children, (name) => ownEntry(layouts, name) !== undefined),
  );
  const listings = layoutListings(order, listOf);
  const reachedFrom = memoized((layout) => layoutsReached(listOf, layout));
  const pathsBelow: LayoutPathsOf = memoized((layout) => layoutPathsBelow(layout, { listOf, reachedFrom, pathsBelow }));
  const lists: LayoutLists = {
    order,
    listOf,
    listing: (layout) => listings.get(layout) ?? NONE,
    reachedFrom,
    pathsBelow,
    screenOf: (layout) => ownEntry(layouts, layout)?.screen,
  };
  programLists.set(layouts, lists);
  return lists;
};

export const openDirective = (path: readonly string[]): string => `[[open ${path.join(" to ")}]]`;
