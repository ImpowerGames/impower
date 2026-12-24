import { isLayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { LayoutInstruction } from "../../../core/types/Instruction";
import type { LayoutTree } from "../navigation/layoutTree";
import { nextOpenLayouts, openName, openScreen } from "../navigation/openLayouts";
import type { OpenLayout } from "../state/UIStateStore";
import { opensInside } from "./openPath";

export interface LayoutTurn {
  before: OpenLayout[];
  after: OpenLayout[];
  reached: OpenLayout[];
  standing: ReadonlySet<string>;
  fresh: ReadonlySet<string>;
  closed: ReadonlySet<string>;
  changed: ReadonlySet<string>;
}

const screensOf = (layouts: readonly OpenLayout[]) => new Set(layouts.flatMap((entry) => openScreen(entry) ?? []));

export function layoutTurn(
  before: OpenLayout[],
  runs: readonly (readonly LayoutInstruction[])[],
  restored: boolean,
  tree: LayoutTree,
): LayoutTurn {
  const screensBefore = screensOf(before);
  const screensKept = new Set(screensBefore);
  const opened = new Set<string>();
  let after = before;
  let reached = before;
  const keepScreens = () => {
    const held = screensOf(after);
    for (const screen of screensKept) {
      if (!held.has(screen)) {
        screensKept.delete(screen);
      }
    }
  };
  for (const run of runs) {
    for (const event of run) {
      if (!isLayoutVerb(event.control)) {
        continue;
      }
      reached = nextOpenLayouts(reached, event, tree) ?? [];
      if (restored && event.auto) {
        continue;
      }
      const inside = opensInside(event);
      if (inside) {
        keepScreens();
      }
      const next = nextOpenLayouts(after, event, tree) ?? [];
      for (const name of next.map(openName)) {
        if (!after.some((open) => openName(open) === name)) {
          opened.add(name);
        }
      }
      after = next;
      if (inside) {
        keepScreens();
      }
    }
    keepScreens();
  }
  const standing = new Set(["layout:main"]);
  const fresh = new Set<string>();
  for (const entry of after) {
    const name = openName(entry);
    const screen = openScreen(entry);
    (opened.has(name) ? fresh : standing).add(`layout:${name}`);
    if (screen) {
      (screensKept.has(screen) ? standing : fresh).add(`screen:${screen}`);
    }
  }
  const closed = new Set(
    [...before.map((entry) => `layout:${openName(entry)}`), ...[...screensBefore].map((screen) => `screen:${screen}`)].filter(
      (root) => !standing.has(root),
    ),
  );
  const changed = new Set(
    [...closed, ...[...opened].map((name) => `layout:${name}`), ...fresh].filter((root) => !standing.has(root)),
  );
  return { before, after, reached, standing, fresh, closed, changed };
}

export function leavingContent(
  targets: readonly string[],
  { before, after, standing, fresh }: LayoutTurn,
  forgotten: ReadonlySet<string>,
  places: {
    contentPlaces(target: string): ReadonlyMap<string, readonly string[]>;
    indexedPlace(target: string, layouts: readonly OpenLayout[]): string | null | undefined;
  },
): { gone: string[]; emptied: string[] } {
  const gone: string[] = [];
  const emptied: string[] = [];
  for (const target of targets) {
    const found = [...places.contentPlaces(target)];
    const covers = (roots: ReadonlySet<string>) => found.some(([root]) => roots.has(root));
    const held = target.includes("#") ? places.indexedPlace(target, before) : undefined;
    if (held !== undefined) {
      const stays =
        held !== null &&
        found.some(([root, paths]) => standing.has(root) && paths.includes(held)) &&
        places.indexedPlace(target, after) === held;
      if (!stays && covers(forgotten)) {
        gone.push(target);
      }
    } else if (covers(standing)) {
      emptied.push(...found.flatMap(([root, paths]) => (fresh.has(root) ? paths : [])));
    } else if (covers(forgotten)) {
      gone.push(target);
    }
  }
  return { gone, emptied };
}
