import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import { pathStartsWith, samePath, sameTop, type LayoutPath } from "../navigation/layoutPaths";
import type { LayoutTree } from "../navigation/layoutTree";
import { askedPath, nextOpenLayouts } from "../navigation/openLayouts";
import type { OpenLayout } from "../state/UIStateStore";
import { openedTo } from "./openPath";

const shows = (open: readonly OpenLayout[] | undefined, place: LayoutPath): boolean =>
  open?.some(({ path }) => pathStartsWith(path, place)) ?? false;

const openingAt = ([name, ...to]: LayoutPath): LayoutInstruction => ({
  control: LayoutVerb.open,
  name: name!,
  ...(to.length > 0 ? { to } : {}),
  auto: true,
});

const turned = (
  tree: LayoutTree,
  open: OpenLayout[] | undefined,
  e: LayoutInstruction,
  ends: readonly LayoutPath[],
): LayoutInstruction => {
  const asked = e.control === LayoutVerb.open && !e.auto ? askedPath(e, tree) : undefined;
  const end = asked && ends.find((place) => sameTop(place, asked));
  if (!asked || !end || shows(open, asked) || shows(nextOpenLayouts(open, e, tree), end)) {
    return e;
  }
  const to = end.slice(asked.length - openedTo(e).length);
  const straight = { ...e, to, written: e.written ?? e };
  return samePath(askedPath(straight, tree) ?? [], end) ? straight : e;
};

export const turnedOnTheWay = (
  tree: LayoutTree,
  written: LayoutInstruction[] | undefined,
  places: readonly LayoutPath[],
  before: readonly OpenLayout[],
): { layout: LayoutInstruction[] | undefined; turning: LayoutInstruction[] } => {
  const ends = places.filter((place, at) => !places.slice(at + 1).some((later) => sameTop(later, place)));
  const own = written ?? [];
  const asked = own.reduce<OpenLayout[] | undefined>((open, e) => nextOpenLayouts(open, e, tree), [...before]);
  const reached = ends.filter((place) => !(shows(before, place) && shows(asked, place)));
  let open: OpenLayout[] | undefined = [...before];
  const straight = own.map((e) => {
    const next = turned(tree, open, e, reached);
    open = nextOpenLayouts(open, next, tree);
    return next;
  });
  return {
    layout: straight.some((e, at) => e !== own[at]) ? straight : written,
    turning: ends.filter((place) => !shows(open, place)).map(openingAt),
  };
};
