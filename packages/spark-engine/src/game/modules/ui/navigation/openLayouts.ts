import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { RecursiveReadonly } from "../../../core/types/RecursiveReadonly";
import type { OpenLayout } from "../state/UIStateStore";
import { opensInside } from "../utils/openPath";
import { isInside, leafOf, pathStartsWith, samePath, type LayoutPath } from "./layoutPaths";
import type { LayoutTree } from "./layoutTree";

type OpenEntry = RecursiveReadonly<OpenLayout>;

const closableName = ({ path }: OpenEntry, tree: LayoutTree): string => leafOf(tree.unitOf(path));

export const openKeys = (open: readonly OpenEntry[] | undefined, tree: LayoutTree): string[] => [
  ...new Set((open ?? []).flatMap(({ path }) => tree.keysOf(path))),
];

export const openNames = (open: readonly OpenEntry[] | undefined, tree: LayoutTree): string[] => [
  ...new Set(
    (open ?? []).flatMap(({ path }) => tree.showings(path).flatMap(({ name, frame }) => (frame ? [] : [name]))),
  ),
];

export const autoNames = (open: readonly OpenEntry[] | undefined, tree: LayoutTree): string[] =>
  (open ?? []).filter(({ auto }) => auto).map((entry) => closableName(entry, tree));

export const askedPath = (e: LayoutInstruction, tree: LayoutTree): string[] | undefined =>
  tree.opened(e.name, opensInside(e) ? e.to : undefined);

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
        ? open?.filter(({ path }) => !isInside(path, [e.name]))
        : open?.filter((entry) => closableName(entry, tree) !== e.name);
    case LayoutVerb.open: {
      const asked = askedPath(e, tree);
      const kept =
        opensInside(e) && tree.showsSeveral(e.name)
          ? open?.filter(({ path }) => !isInside(path, [e.name]) || (asked && tree.sameUnit(path, asked)))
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
      const after = next ?? [];
      const stays = new Set(openKeys(after, tree));
      const turned = tree.showsSeveral(e.name)
        ? before?.filter(({ path }) => after.some((other) => tree.sameUnit(other.path, path)))
        : before;
      openKeys(turned, tree)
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
