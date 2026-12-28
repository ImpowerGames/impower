import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { RecursiveReadonly } from "../../../core/types/RecursiveReadonly";
import type { OpenLayout } from "../state/UIStateStore";
import { openedTo } from "../utils/openPath";
import { pathStartsWith, samePath, sameTop, topOf, type LayoutPath } from "./layoutPaths";
import type { LayoutTree } from "./layoutTree";

type OpenEntry = RecursiveReadonly<OpenLayout>;

export const TEXTBOX_LAYOUT = "textbox";

export const TEXTSTREAM_LAYOUT = "textstream";

export const openKeys = (open: readonly OpenEntry[] | undefined, tree: LayoutTree): string[] => [
  ...new Set((open ?? []).flatMap(({ path }) => tree.keysOf(path))),
];

export const openNames = (open: readonly OpenEntry[] | undefined): string[] => [
  ...new Set((open ?? []).flatMap(({ path }) => path)),
];

export const pageOpen = (open: readonly OpenEntry[] | undefined): boolean =>
  open?.some(({ path }) => path.includes(TEXTSTREAM_LAYOUT)) ?? false;

export const besidePage = <T extends OpenEntry>(open: readonly T[] | undefined): readonly T[] | undefined =>
  pageOpen(open) ? open?.filter(({ path }) => !path.includes(TEXTBOX_LAYOUT)) : open;

export const askedPath = (e: LayoutInstruction, tree: LayoutTree): string[] | undefined =>
  tree.opened(e.name, openedTo(e));

const withOpened = (
  open: OpenLayout[] | undefined,
  asked: LayoutPath | undefined,
  auto: true | undefined,
  tree: LayoutTree,
): OpenLayout[] | undefined => {
  if (!asked) {
    return open;
  }
  const already = open?.find(({ path }) => sameTop(path, asked));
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
      return open?.filter(({ path }) => topOf(path) !== e.name);
    case LayoutVerb.open:
      return withOpened(open, askedPath(e, tree), e.auto, tree);
    case LayoutVerb.clear:
      return open;
    default:
      e.control satisfies never;
      return open;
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
    if (!standing.some((other) => sameTop(other.path, path))) {
      standing.push({ ...entry, path });
    }
  }
  return standing;
};
