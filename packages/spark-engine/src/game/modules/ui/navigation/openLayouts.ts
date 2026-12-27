import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { RecursiveReadonly } from "../../../core/types/RecursiveReadonly";
import type { OpenLayout } from "../state/UIStateStore";
import { opensInside } from "../utils/openPath";
import { isInside, pathStartsWith, samePath, type LayoutPath } from "./layoutPaths";
import type { LayoutTree } from "./layoutTree";

type OpenEntry = RecursiveReadonly<OpenLayout>;

export const TEXTBOX_LAYOUT = "textbox";

export const TEXTSTREAM_LAYOUT = "textstream";

const inScreen = (path: LayoutPath, screen: string, tree: LayoutTree): boolean =>
  tree.inFrame(path) && isInside(path, [screen]);

export const openKeys = (open: readonly OpenEntry[] | undefined, tree: LayoutTree): string[] => [
  ...new Set((open ?? []).flatMap(({ path }) => tree.keysOf(path))),
];

export const openNames = (open: readonly OpenEntry[] | undefined, tree: LayoutTree): string[] => [
  ...new Set(
    (open ?? []).flatMap(({ path }) => tree.showings(path).flatMap(({ name, frame }) => (frame ? [] : [name]))),
  ),
];

export const pageOpen = (open: readonly OpenEntry[] | undefined): boolean =>
  open?.some(({ path }) => path.includes(TEXTSTREAM_LAYOUT)) ?? false;

export const besidePage = <T extends OpenEntry>(open: readonly T[] | undefined): readonly T[] | undefined =>
  pageOpen(open) ? open?.filter(({ path }) => !path.includes(TEXTBOX_LAYOUT)) : open;

export const askedPath = (e: LayoutInstruction, tree: LayoutTree): string[] | undefined =>
  tree.opened(e.name, opensInside(e) ? e.to : undefined);

export const tradesScreen = (e: LayoutInstruction, tree: LayoutTree): boolean =>
  e.control === LayoutVerb.close ? tree.isScreen(e.name) : opensInside(e) && tree.tradesScreen(e.name, askedPath(e, tree));

const withOpened = (
  open: OpenLayout[] | undefined,
  asked: LayoutPath | undefined,
  auto: true | undefined,
  tree: LayoutTree,
): OpenLayout[] | undefined => {
  if (!asked) {
    return open;
  }
  const already = open?.find(({ path }) => tree.sameUnit(path, asked));
  const shows = already !== undefined && pathStartsWith(already.path, asked);
  if (already && shows && (auto || !already.auto)) {
    return open;
  }
  const path = already && shows ? already.path : tree.withDefaults(asked);
  const entry: OpenLayout = { path, ...(auto && (!already || already.auto) ? { auto } : {}) };
  return already ? open!.map((other) => (other === already ? entry : other)) : [...(open ?? []), entry];
};

export const nextOpenLayouts = (
  open: OpenLayout[] | undefined,
  e: LayoutInstruction,
  tree: LayoutTree,
): OpenLayout[] | undefined => {
  switch (e.control) {
    case LayoutVerb.close:
      return tree.isScreen(e.name)
        ? open?.filter(({ path }) => !inScreen(path, e.name, tree))
        : open?.filter(({ path }) => tree.unitName(path) !== e.name);
    case LayoutVerb.open: {
      const asked = askedPath(e, tree);
      const kept = tradesScreen(e, tree)
        ? open?.filter(({ path }) => !inScreen(path, e.name, tree) || (asked && tree.sameUnit(path, asked)))
        : open;
      return withOpened(kept, asked, e.auto, tree);
    }
    case LayoutVerb.clear:
      return open;
    default:
      e.control satisfies never;
      return open;
  }
};

export const nextScreensClosed = (
  closed: string[] | undefined,
  { control, name }: LayoutInstruction,
  tree: LayoutTree,
): string[] | undefined => {
  if (!tree.isScreen(name)) {
    return closed;
  }
  switch (control) {
    case LayoutVerb.close:
      return closed?.includes(name) ? closed : [...(closed ?? []), name];
    case LayoutVerb.open:
      return closed?.filter((screen) => screen !== name);
    case LayoutVerb.clear:
      return closed;
    default:
      control satisfies never;
      return closed;
  }
};

export const openLayoutsAfter = (
  open: OpenLayout[] | undefined,
  instructions: readonly LayoutInstruction[],
  tree: LayoutTree,
): OpenLayout[] | undefined => {
  let next = open;
  for (const e of instructions) {
    next = nextOpenLayouts(next, e, tree);
  }
  return next;
};

export const screensClosedAfter = (
  closed: string[] | undefined,
  instructions: readonly LayoutInstruction[],
  tree: LayoutTree,
): string[] | undefined => {
  let next = closed;
  for (const e of instructions) {
    next = nextScreensClosed(next, e, tree);
  }
  return next;
};

export const keysClosedBy = (
  open: OpenLayout[] | undefined,
  instructions: readonly LayoutInstruction[],
  tree: LayoutTree,
): ReadonlySet<string> => {
  const closed = new Set<string>();
  let next = open;
  for (const e of instructions) {
    const before = next;
    next = nextOpenLayouts(before, e, tree);
    if (next !== before) {
      const stays = new Set(openKeys(next, tree));
      if (tradesScreen(e, tree)) {
        before?.forEach(({ path }) => stays.add(tree.keyOf(tree.unitOf(path))));
      }
      openKeys(before, tree)
        .filter((key) => !stays.has(key))
        .forEach((key) => closed.add(key));
    }
  }
  return closed;
};

export const standingLayouts = (open: OpenLayout[] | undefined, tree: LayoutTree): OpenLayout[] | undefined => {
  if (!open?.some(({ path }) => !samePath(tree.standing(path) ?? path, path))) {
    return open;
  }
  const standing: OpenLayout[] = [];
  for (const entry of open) {
    const path = tree.standing(entry.path) ?? entry.path;
    if (!standing.some((other) => tree.sameUnit(other.path, path))) {
      standing.push({ ...entry, path });
    }
  }
  return standing;
};
