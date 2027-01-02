import type {
  BodyNode,
  ComponentNode,
  ElementNode,
  ForNode,
  IfNode,
  MatchNode,
  SlotNode,
  StreamNode,
} from "@impower/sparkdown/src/compiler/types";
import type { Element } from "../classes/helpers/Element";
import { isWithin } from "../tree/ElementTree";
import type { CastEntry } from "../types/CastState";
import type { StreamEntry } from "../types/StreamState";
import type { PlaceLink } from "../utils/liveClears";
import type { StreamAt } from "../utils/streamTemplate";
import type { LivedRegion } from "./RegionLifetimes";
import type { ElementScope, EntryLabels } from "./SparkleDomRenderer";
import type { ReactiveDeps, ReactiveEnv } from "./storyValues";

export type ReactiveItem = { el: Element } | { region: ReactiveRegion };
export type ReactiveGroup = ReactiveItem[];

export interface CondRegion extends LivedRegion<Element> {
  kind: "cond";
  node: IfNode | MatchNode;
  active: number;
  scope: ReactiveScope;
  deps: ReactiveDeps;
  siblings: ReactiveGroup;
  content: ReactiveGroup;
  owner?: ReactiveRegion;
}

export interface ForIteration {
  key: unknown;
  scope: ReactiveScope;
  content: ReactiveGroup;
}

export interface ForRegion extends LivedRegion<Element> {
  kind: "for";
  node: ForNode;
  iterations: ForIteration[];
  siblings: ReactiveGroup;
  elseScope?: ReactiveScope;
  elseContent?: ReactiveGroup;
  slots?: SlotMap;
  base?: string;
  place?: PlaceLink;
  labels?: EntryLabels;
  owner?: ReactiveRegion;
}

export interface ComponentRegion extends LivedRegion<Element> {
  kind: "component";
  node: ElementNode;
  comp: ComponentNode;
  scope: ReactiveScope;
  content: ReactiveGroup;
  siblings: ReactiveGroup;
  owner?: ReactiveRegion;
}

export interface SlotRegion extends LivedRegion<Element> {
  kind: "slot";
  content: ReactiveGroup;
  siblings: ReactiveGroup;
  owner?: ReactiveRegion;
}

export type ReactiveRegion = CondRegion | ForRegion | ComponentRegion | SlotRegion;

export type SlotMap = Map<
  string,
  {
    children: BodyNode[];
    scope: ReactiveScope;
    host?: (region: SlotRegion, node: SlotNode) => void;
  }
>;

export interface ReactiveScope extends ElementScope {
  regions: ReactiveRegion[];
  streams: MountedStream[];
  casts: MountedCast[];
  swept?: number;
  slots?: SlotMap;
  base?: string;
  place?: PlaceLink;
}

export const isLive = (region: ReactiveRegion): boolean => !region.ended;

type ScopeContext = Pick<ReactiveScope, "slots" | "base" | "place" | "labels">;

export interface StreamEntryView {
  group: ReactiveGroup;
  scope: ReactiveScope;
  reserved?: boolean;
  carried?: boolean;
  repeated?: boolean;
  avatar?: string;
}

export interface CastEntryView {
  group: ReactiveGroup;
  scope: ReactiveScope;
  written: Map<string, string>;
  marks: string;
  entry?: CastEntry;
  readonly timed: Set<string>;
  leaving?: CastEntry;
}

export interface MountedCast {
  key: string;
  element: Element;
  node: StreamNode;
  scope: ReactiveScope;
  views: Map<number, CastEntryView>;
}

export interface MountedStream {
  at: StreamAt;
  key: string;
  element: Element;
  node: StreamNode;
  scope: ReactiveScope;
  entries: StreamEntryView[];
  rendered: string[];
  latest?: StreamEntryView;
  bottom: boolean;
  awaitingLeave?: boolean;
  growing?: { index: number; shown: StreamEntry; reused: boolean };
}

export function makeScope(env: ReactiveEnv, from: ScopeContext = {}): ReactiveScope {
  return {
    env,
    texts: [],
    regions: [],
    attrs: [],
    styles: [],
    sliderFills: [],
    images: [],
    streams: [],
    casts: [],
    ...(from.slots ? { slots: from.slots } : {}),
    ...(from.base !== undefined ? { base: from.base } : {}),
    ...(from.place ? { place: from.place } : {}),
    ...(from.labels ? { labels: from.labels } : {}),
  };
}

export function buildSlotMap(node: ElementNode, callerScope: ReactiveScope): SlotMap {
  const map: SlotMap = new Map();
  const defaultChildren: BodyNode[] = [];
  for (const child of node.children) {
    if (child.kind === "fill") {
      map.set(child.name ?? "", {
        children: child.children,
        scope: callerScope,
      });
    } else {
      defaultChildren.push(child);
    }
  }
  if (defaultChildren.length > 0) {
    map.set("", { children: defaultChildren, scope: callerScope });
  }
  return map;
}

export function anchorFor(region: ReactiveRegion): Element | null {
  const group = region.siblings;
  const idx = group.findIndex(
    (it) => "region" in it && it.region === region,
  );
  for (let i = idx + 1; i < group.length; i += 1) {
    const live = firstLiveElement(group[i]!);
    if (live) {
      return live;
    }
  }
  const owner = region.owner;
  if (!owner) {
    return null;
  }
  if (owner.kind === "for") {
    const idx = owner.iterations.findIndex(
      (it) => it.content === region.siblings,
    );
    if (idx >= 0) {
      for (let i = idx + 1; i < owner.iterations.length; i += 1) {
        const live = firstLiveOfGroup(owner.iterations[i]!.content);
        if (live) {
          return live;
        }
      }
      if (owner.elseContent) {
        const live = firstLiveOfGroup(owner.elseContent);
        if (live) {
          return live;
        }
      }
    }
  }
  return anchorFor(owner);
}

function firstLiveElement(item: ReactiveItem): Element | null {
  if ("el" in item) {
    return item.el;
  }
  const region = item.region;
  if (region.kind !== "for") {
    return firstLiveOfGroup(region.content);
  }
  for (const it of region.iterations) {
    const live = firstLiveOfGroup(it.content);
    if (live) {
      return live;
    }
  }
  return region.elseContent
    ? firstLiveOfGroup(region.elseContent)
    : null;
}

export function firstLiveOfGroup(group: ReactiveGroup): Element | null {
  for (const it of group) {
    const live = firstLiveElement(it);
    if (live) {
      return live;
    }
  }
  return null;
}

export function collectNodes(group: ReactiveGroup): Element[] {
  const out: Element[] = [];
  for (const it of group) {
    if ("el" in it) {
      out.push(it.el);
      continue;
    }
    const region = it.region;
    if (region.kind === "for") {
      for (const iter of region.iterations) {
        out.push(...collectNodes(iter.content));
      }
      if (region.elseContent) {
        out.push(...collectNodes(region.elseContent));
      }
    } else {
      out.push(...collectNodes(region.content));
    }
  }
  return out;
}

export function regionsIn(group: ReactiveGroup): ReactiveRegion[] {
  return group.flatMap((it) => {
    if ("el" in it) {
      return [];
    }
    const { region } = it;
    const groups =
      region.kind === "for"
        ? [...region.iterations.map(({ content }) => content), region.elseContent ?? []]
        : [region.content];
    return [region, ...groups.flatMap((content) => regionsIn(content))];
  });
}

export function liveSlotOf(frame: {
  element: Element;
  scope: ReactiveScope;
  hosts: { has(region: SlotRegion): boolean };
}): SlotRegion | undefined {
  const find = (scope: ReactiveScope): SlotRegion | undefined => {
    for (const region of scope.regions.filter(isLive)) {
      let found: SlotRegion | undefined;
      if (region.kind === "slot") {
        found =
          frame.hosts.has(region) && regionLive(region, frame.element)
            ? region
            : undefined;
      } else if (region.kind === "for") {
        for (const iteration of region.iterations) {
          found ??= find(iteration.scope);
        }
        if (region.elseScope) {
          found ??= find(region.elseScope);
        }
      } else {
        found = find(region.scope);
      }
      if (found) {
        return found;
      }
    }
    return undefined;
  };
  return find(frame.scope);
}

function regionLive(region: ReactiveRegion, root: Element): boolean {
  for (
    let current: ReactiveRegion | undefined = region;
    current;
    current = current.owner
  ) {
    if (!isWithin(current.parent, root)) {
      return false;
    }
    const owner = current.owner;
    if (owner) {
      const groups =
        owner.kind === "for"
          ? [
              ...owner.iterations.map((it) => it.content),
              owner.elseContent ?? [],
            ]
          : [owner.content];
      const held = groups.some((group) =>
        group.some((it) => "region" in it && it.region === current),
      );
      if (!held) {
        return false;
      }
    }
  }
  return true;
}
