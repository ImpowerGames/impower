import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import { pathStartsWith, samePath, type LayoutPath } from "../navigation/layoutPaths";
import type { LayoutTree } from "../navigation/layoutTree";
import { askedPath, nextOpenLayouts } from "../navigation/openLayouts";
import type { OpenLayout } from "../state/UIStateStore";
import { openedTo } from "./openPath";

type LayoutLists = Readonly<Record<string, LayoutInstruction[]>>;

const shows = (open: readonly OpenLayout[] | undefined, place: LayoutPath): boolean =>
  open?.some(({ path }) => pathStartsWith(path, place)) ?? false;

const openingAt = (tree: LayoutTree, place: LayoutPath): LayoutInstruction => {
  const to = place.slice(tree.unitOf(place).length);
  return { control: LayoutVerb.open, name: tree.unitName(place), ...(to.length > 0 ? { to } : {}), auto: true };
};

const turned = (
  tree: LayoutTree,
  open: OpenLayout[] | undefined,
  e: LayoutInstruction,
  ends: readonly LayoutPath[],
): LayoutInstruction => {
  const asked = e.control === LayoutVerb.open && !e.auto ? askedPath(e, tree) : undefined;
  const end = asked && ends.find((place) => tree.sameUnit(place, asked));
  if (!asked || !end || shows(nextOpenLayouts(open, e, tree), end)) {
    return e;
  }
  const stands = open?.some(({ path }) => tree.sameUnit(path, asked));
  if (stands && samePath(asked, tree.unitOf(asked))) {
    return e;
  }
  const to = end.slice(asked.length - openedTo(e).length);
  const straight = { ...e, to, written: e.written ?? e };
  return samePath(askedPath(straight, tree) ?? [], end) ? straight : e;
};

export const turnedOnTheWay = (
  tree: LayoutTree,
  written: LayoutLists | undefined,
  places: readonly LayoutPath[],
  before: readonly OpenLayout[],
): { layout: LayoutLists | undefined; turning: LayoutInstruction[] } => {
  const ends = places.filter((place, at) => !places.slice(at + 1).some((later) => tree.sameUnit(later, place)));
  const own = Object.values(written ?? {}).flat();
  const asked = own.reduce<OpenLayout[] | undefined>((open, e) => nextOpenLayouts(open, e, tree), [...before]);
  const reached = ends.filter((place) => !(shows(before, place) && shows(asked, place)));
  let open: OpenLayout[] | undefined = [...before];
  let changed = false;
  const layout: Record<string, LayoutInstruction[]> = {};
  for (const [key, events] of Object.entries(written ?? {})) {
    const straight = events.map((e) => {
      const next = turned(tree, open, e, reached);
      open = nextOpenLayouts(open, next, tree);
      changed ||= next !== e;
      return next;
    });
    setOwnEntry(layout, key, straight);
  }
  return {
    layout: changed ? layout : written,
    turning: ends.filter((place) => !shows(open, place)).map((place) => openingAt(tree, place)),
  };
};

const unitMoved = (tree: LayoutTree, e: LayoutInstruction): string => {
  const asked = e.control === LayoutVerb.open ? askedPath(e, tree) : undefined;
  return asked ? tree.unitName(asked) : e.name;
};

export const stepsInOrder = (
  tree: LayoutTree,
  own: LayoutLists | undefined,
  steps: readonly LayoutInstruction[],
): Record<string, LayoutInstruction[]> => {
  const lists = Object.entries(own ?? {});
  const layout = { ...own };
  for (const step of steps) {
    const moved = lists.findLast(([, events]) => events.some((e) => unitMoved(tree, e) === step.name));
    const key = moved?.[0] ?? steps.at(-1)!.name;
    setOwnEntry(layout, key, [...(ownEntry(layout, key) ?? []), step]);
  }
  return layout;
};
