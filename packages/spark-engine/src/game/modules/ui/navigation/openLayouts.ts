import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { RecursiveReadonly } from "../../../core/types/RecursiveReadonly";
import type { OpenLayout } from "../state/UIStateStore";
import { openedName, opensInside } from "../utils/openPath";
import { isInside, leafOf, topOf } from "./layoutPaths";
import type { LayoutTree } from "./layoutTree";

type OpenEntry = RecursiveReadonly<OpenLayout>;

export const openName = ({ path }: OpenEntry): string => leafOf(path);

export const openScreen = ({ path }: OpenEntry): string | undefined => (path.length > 1 ? topOf(path) : undefined);

export const openNames = (open: readonly OpenEntry[] | undefined): string[] => (open ?? []).map(openName);

export const autoNames = (open: readonly OpenEntry[] | undefined): string[] =>
  (open ?? []).filter(({ auto }) => auto).map(openName);

const withOpened = (
  open: OpenLayout[] | undefined,
  name: string,
  auto: true | undefined,
  tree: LayoutTree,
): OpenLayout[] | undefined => {
  const path = tree.pathTo(name);
  if (!path) {
    return open;
  }
  const already = open?.find((entry) => openName(entry) === name);
  if (already) {
    return already.auto && !auto ? open!.map((entry) => (entry === already ? { path: entry.path } : entry)) : open;
  }
  return [...(open ?? []), { path, ...(auto ? { auto } : {}) }];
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
        : open?.filter((entry) => openName(entry) !== e.name);
    case LayoutVerb.open: {
      const name = openedName(e);
      const kept = opensInside(e)
        ? open?.filter((entry) => !isInside(entry.path, [e.name]) || openName(entry) === name)
        : open;
      return withOpened(kept, name, e.auto, tree);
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
