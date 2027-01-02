import type { FaithfulSearch } from "./faithfulStep";
import {
  compareAhead,
  everyEdge,
  followablePins,
  pinnedEdgeOnly,
  PinnedRoutes,
  type RouteAhead,
} from "./pinnedRoutes";
import { onlyPins, pinsOnTheWay } from "./pinsOnTheWay";
import type { FaithfulBudget } from "./routeCandidates";
import {
  NO_PINS,
  pinsTakenOn,
  playedLeftOn,
  takesEveryPin,
  type PinnedOptions,
} from "./routePins";
import { extendSeq, firstPinMet, flattenTrail, forcedOn } from "./routeTrail";
import type {
  RouteChoice,
  RouteOverride,
  RoutePlan,
  RouteStep,
  SearchNode,
  SearchOptions,
} from "./routeTypes";
import { faithfulBudget } from "./searchRunner";
import {
  StoryGraph,
  type RouteTrails,
  type StoryEdge,
  type StoryNode,
} from "./storyGraph";
import type { EdgesOf } from "./strayCosts";

class RouteWriter {
  readonly steps: RouteStep[] = [];

  readonly decisions: RouteOverride[] = [];

  readonly conditions: { selected: boolean }[] = [];

  readonly choices: RouteChoice[];

  protected _forced = false;

  constructor(choices: readonly RouteChoice[]) {
    this.choices = [...choices];
  }

  add(entry: RouteTrails, exit: RouteTrails): void {
    const skipped = entry.decisions?.length ?? 0;
    const before = this.decisions.length - skipped;
    for (const step of flattenTrail(exit.steps).slice(entry.steps?.length ?? 0)) {
      const last = this.steps.at(-1);
      const { address } = step;
      if (address !== last?.address) {
        const decision = before + step.decision;
        const seq = extendSeq(last?.seq ?? "", address);
        this.steps.push(
          this._forced ? { address, decision, seq } : { ...step, decision, seq },
        );
      }
    }
    this.decisions.push(...flattenTrail(exit.decisions).slice(skipped));
    this.conditions.push(
      ...flattenTrail(exit.conditions).slice(entry.conditions?.length ?? 0),
    );
  }

  get route(): Pick<
    RoutePlan,
    "steps" | "decisions" | "conditions" | "choices"
  > {
    const { steps, decisions, conditions, choices } = this;
    return { steps, decisions, conditions, choices };
  }

  take({ departs, choice }: StoryEdge): void {
    this._forced ||= departs;
    if (choice) {
      this.choices.push(choice);
    }
  }
}

const writeRoute = (
  writer: RouteWriter,
  entry: RouteTrails,
  route: RouteAhead,
): void => {
  let from = entry;
  let at = route;
  for (; at.edge; at = at.next!) {
    if (at.edge.exit) {
      writer.add(from, at.edge.exit);
      from = at.entry!;
    }
    writer.take(at.edge);
  }
  writer.add(from, at.node.arrival!);
};

export interface PinnedRouteSearch {
  readonly search: Omit<FaithfulSearch, "budget" | "pinned">;
  readonly options: SearchOptions | undefined;
  readonly budget: FaithfulBudget;
  readonly fewestForced?: number;
  readonly start: () => SearchNode;
}

export const pinnedNodes = (usualNodes: number): number =>
  Math.max(faithfulBudget.pinNodes, faithfulBudget.pinShare * usualNodes);

const bestRoute = (
  graph: StoryGraph,
  start: StoryNode,
  edgesOf: EdgesOf,
): RouteAhead | undefined => {
  const route = new PinnedRoutes(edgesOf).from(start);
  if (!graph.isCut || graph.isFrozen) {
    return route;
  }
  graph.freeze();
  return new PinnedRoutes(edgesOf).from(start);
};

const betterOf = (
  a: RouteAhead | undefined,
  b: RouteAhead | undefined,
): RouteAhead | undefined =>
  a && b ? (compareAhead(a, b) <= 0 ? a : b) : (a ?? b);

const goesRoundPin = (
  usual: RoutePlan,
  pinned: PinnedOptions,
  graph: StoryGraph,
  start: StoryNode,
  route: RouteAhead,
): boolean => {
  if (graph.isCut || forcedOn(usual.decisions) <= route.forced) {
    return false;
  }
  const followable = onlyPins(pinned, followablePins(start));
  return !graph.isCut && firstPinMet(usual, followable) >= 0;
};

export const followPins = (
  usual: RoutePlan,
  { search, options, budget, fewestForced = 0, start }: PinnedRouteSearch,
): RoutePlan | null => {
  const { from, to, choices } = usual;
  const { root, states, within } = search;
  const pins = pinsOnTheWay(root, from, to, within, options?.pins);
  if (
    pins.keys.length === 0 ||
    (takesEveryPin(choices, pins.pinned) &&
      playedLeftOn(choices, options?.played ?? NO_PINS) === 0)
  ) {
    return null;
  }
  const played = pinsOnTheWay(root, from, to, within, options?.played);
  states.releaseAll();
  const first = start();
  const menus = flattenTrail(first.choices);
  const graph = new StoryGraph(
    { ...search, pinned: pins.pinned, budget },
    pins,
    played,
  );
  const landing = graph.enter(first);
  if (!landing) {
    return null;
  }
  const writePlan = (route: RouteAhead): RoutePlan => {
    const writer = new RouteWriter(menus);
    writeRoute(writer, landing.entry, route);
    const plan = { from, to, ...writer.route };
    return graph.isCut && playedLeftOn(plan.choices, played.pinned) > 0
      ? { ...plan, playedCut: true }
      : plan;
  };
  const direct = bestRoute(graph, landing.node, pinnedEdgeOnly);
  const fewestStrays = pins.pinned.gates.size === 0 ? fewestForced : 0;
  if (
    direct &&
    direct.strays <= fewestStrays &&
    direct.followed + pinsTakenOn(menus, pins.pinned).size === pins.keys.length
  ) {
    return writePlan(direct);
  }
  const full = bestRoute(graph, landing.node, everyEdge);
  const route = graph.isCut ? betterOf(full, direct) : full;
  return route &&
    (route.followed > 0 ||
      goesRoundPin(usual, pins.pinned, graph, landing.node, route))
    ? writePlan(route)
    : null;
};
