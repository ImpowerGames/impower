import type {
  RouteTrails,
  StoryEdge,
  StoryLanding,
  StoryNode,
} from "./storyGraph";
import { StrayCosts, type EdgesOf } from "./strayCosts";

export interface RouteAhead {
  readonly node: StoryNode;
  readonly followed: number;
  readonly forced: number;
  readonly strays: number;
  readonly playedLeft: number;
  readonly menus: number;
  readonly edge: StoryEdge | null;
  readonly entry: RouteTrails | null;
  readonly next: RouteAhead | null;
}

const arrivedAt = (node: StoryNode): RouteAhead => ({
  node,
  followed: 0,
  forced: 0,
  strays: node.owed,
  playedLeft: 0,
  menus: 0,
  edge: null,
  entry: null,
  next: null,
});

const extend = (
  node: StoryNode,
  edge: StoryEdge,
  { entry }: StoryLanding,
  next: RouteAhead,
): RouteAhead => ({
  node,
  followed: next.followed + (edge.pin === undefined ? 0 : 1),
  forced: next.forced + (edge.departs ? 1 : 0),
  strays: next.strays + edge.strays,
  playedLeft: next.playedLeft + edge.playedLeft,
  menus: next.menus + (edge.choice ? 1 : 0),
  edge,
  entry,
  next,
});

export const compareAhead = (a: RouteAhead, b: RouteAhead): number =>
  b.followed - a.followed ||
  a.forced - b.forced ||
  a.playedLeft - b.playedLeft ||
  a.menus - b.menus ||
  (a.edge?.rank ?? 0) - (b.edge?.rank ?? 0);

const passes = (
  route: RouteAhead,
  isSought: (at: RouteAhead) => boolean,
): boolean => {
  for (let at: RouteAhead | null = route; at; at = at.next) {
    if (isSought(at)) {
      return true;
    }
  }
  return false;
};

const takesOpened = ({ edge, next }: RouteAhead): boolean => {
  let at = next;
  while (at?.edge && !at.edge.choice) {
    at = at.next;
  }
  const pin = at?.edge?.pin;
  return pin !== undefined && (edge?.opens.includes(pin) ?? false);
};

const bestAhead = (
  { gates }: StoryNode,
  routes: readonly RouteAhead[],
): RouteAhead | undefined => {
  let left = routes;
  for (const { key } of gates) {
    const following = left.filter((route) =>
      passes(route, ({ edge }) => edge?.pin === key),
    );
    left = following.length > 0 ? following : left;
  }
  return [...left].sort(compareAhead)[0];
};

export const everyEdge: EdgesOf = ({ edges }) => edges;

export const pinnedEdgeOnly: EdgesOf = ({ edges }) => {
  const pinned = edges.find(({ pin }) => pin !== undefined);
  return pinned ? [pinned] : edges;
};

const reachesAfter = (edge: StoryEdge, costs: StrayCosts): boolean => {
  const landing = edge.land();
  return landing !== null && costs.reaches(landing.node);
};

const firstReachedPin = (
  edges: readonly StoryEdge[],
  costs: StrayCosts,
): StoryEdge | undefined =>
  edges.find((edge) => edge.pin !== undefined && reachesAfter(edge, costs));

export const followablePins = (start: StoryNode): ReadonlySet<string> => {
  const costs = new StrayCosts(everyEdge);
  const followable = new Set<string>();
  const met = new Set([start]);
  for (const { edges } of met) {
    for (const edge of edges) {
      const end = edge.land()?.node;
      if (end) {
        met.add(end);
        if (edge.pin !== undefined && costs.reaches(end)) {
          followable.add(edge.pin);
        }
      }
    }
  }
  return followable;
};

export class PinnedRoutes {
  protected readonly _costs: StrayCosts;

  protected readonly _open = new Map<StoryNode, readonly StoryEdge[]>();

  protected readonly _best = new Map<StoryNode, RouteAhead>();

  constructor(protected readonly _edgesOf: EdgesOf) {
    const anyWay = new StrayCosts(_edgesOf);
    this._costs = new StrayCosts(_edgesOf, (node, edge) =>
      edge.pin !== undefined &&
      edge.strays < node.owed &&
      firstReachedPin(_edgesOf(node), anyWay) !== edge
        ? node.owed
        : edge.strays,
    );
  }

  from(start: StoryNode): RouteAhead | undefined {
    if (!this._costs.reaches(start)) {
      return undefined;
    }
    const nodes = this.nodesFrom(start);
    for (let changed = true; changed; ) {
      changed = false;
      for (const node of nodes) {
        changed = this.improve(node) || changed;
      }
    }
    return this._best.get(start);
  }

  protected nodesFrom(start: StoryNode): StoryNode[] {
    const ordered: StoryNode[] = [];
    const seen = new Set([start]);
    const path = [{ node: start, at: 0 }];
    while (path.length > 0) {
      const top = path.at(-1)!;
      const edge = this.openEdges(top.node)[top.at];
      top.at += 1;
      if (!edge) {
        ordered.push(top.node);
        path.pop();
        continue;
      }
      const { node } = edge.land()!;
      if (!seen.has(node)) {
        seen.add(node);
        path.push({ node, at: 0 });
      }
    }
    return ordered;
  }

  protected openEdges(node: StoryNode): readonly StoryEdge[] {
    let edges = this._open.get(node);
    if (!edges) {
      const all = this._edgesOf(node);
      const pinned = firstReachedPin(all, this._costs);
      edges = pinned
        ? [pinned]
        : all.filter((edge) =>
            edge.opens.length === 0
              ? this._costs.isCheapest(node, edge)
              : reachesAfter(edge, this._costs),
          );
      this._open.set(node, edges);
    }
    return edges;
  }

  protected improve(node: StoryNode): boolean {
    const known = this._best.get(node);
    if (node.arrival) {
      this._best.set(node, known ?? arrivedAt(node));
      return !known;
    }
    const routes = this.openEdges(node).flatMap((edge) => {
      const landing = edge.land()!;
      const next = this._best.get(landing.node);
      if (!next || passes(next, (at) => at.node === node)) {
        return [];
      }
      const route = extend(node, edge, landing, next);
      return edge.opens.length === 0 ||
        takesOpened(route) ||
        this._costs.isCheapest(node, edge)
        ? [route]
        : [];
    });
    const best = bestAhead(node, known ? [...routes, known] : routes);
    if (
      !best ||
      (best.edge === known?.edge && best.next === known?.next)
    ) {
      return false;
    }
    this._best.set(node, best);
    return true;
  }
}
