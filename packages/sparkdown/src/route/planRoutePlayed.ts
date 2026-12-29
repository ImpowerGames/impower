import { runFaithfulNode, type FaithfulSearch } from "./faithfulStep";
import {
  beatenBy,
  isFullCandidate,
  keepNotTaken,
  newLevel,
  nextLevelQueue,
  pickCandidate,
  searchBudgetExhausted,
  servesAsWellAs,
  spentNodes,
  spentSteps,
  type FaithfulBudget,
  type ForkArrival,
  type NotTaken,
  type RouteCandidate,
} from "./routeCandidates";
import { playedLeftOn, type PinnedOptions } from "./routePins";
import { flattenTrail, trailLength } from "./routeTrail";
import type { RouteCharge, RoutePlan, SearchNode } from "./routeTypes";
import { enqueueInOrder } from "./searchQueue";
import { lastSearchStats } from "./searchRunner";

const compareNodes = (a: SearchNode, b: SearchNode): number =>
  a.playedLeft - b.playedLeft ||
  a.forced - b.forced ||
  trailLength(a.choices) - trailLength(b.choices);

const budgetLeftBy = (
  first: FaithfulBudget,
  charge: RouteCharge | undefined,
): FaithfulBudget => {
  const maxSteps = first.maxSteps - spentSteps(first);
  const maxNodes = first.maxNodes - spentNodes(first);
  return {
    maxSteps,
    maxNodes,
    maxDecided: first.maxDecided - first.decided,
    stepsRemaining: maxSteps - Math.max(0, (charge?.steps ?? 0) - 1),
    nodesRemaining: maxNodes - Math.max(0, (charge?.nodes ?? 0) - 1),
    decided: charge?.decided ?? 0,
    deadlineTime: first.deadlineTime,
    cut: null,
    visited: new Set(),
  };
};

const forkClaims = (requiredPins: ReadonlySet<string>) => {
  const arrivals = new Map<string, ForkArrival[]>();
  return (key: string, arrival: ForkArrival): boolean => {
    const earlier = arrivals.get(key);
    if (!earlier) {
      arrivals.set(key, [arrival]);
      return true;
    }
    if (earlier.some((e) => servesAsWellAs(e, arrival, requiredPins))) {
      lastSearchStats.forkSitesSkipped += 1;
      return false;
    }
    earlier.push(arrival);
    return true;
  };
};

export interface UsualRoute {
  readonly candidate: RouteCandidate;
  readonly pinsMet: ReadonlySet<string>;
}

interface PlayedSearch {
  readonly search: FaithfulSearch;
  readonly pinned: PinnedOptions;
  readonly usual: UsualRoute;
  readonly usualPlayedLeft: number;
  readonly from: string;
  readonly start: SearchNode;
}

const searchFewestLeft = ({
  search,
  pinned,
  usual,
  usualPlayedLeft,
  from,
  start,
}: PlayedSearch): RoutePlan | null => {
  const { budget, states, target } = search;
  const { candidate: floor, pinsMet } = usual;
  const keepsPins = (candidate: RouteCandidate) =>
    candidate.left <= floor.left &&
    (!isFullCandidate(floor, pinsMet) || isFullCandidate(candidate, pinsMet));
  const queue: SearchNode[] = [];
  const enqueue = (node: SearchNode) => {
    if (node.playedLeft < usualPlayedLeft && node.left <= floor.left) {
      enqueueInOrder(queue, node, compareNodes);
    } else {
      states.drop(node.state);
    }
  };
  enqueue(start);
  let playedLeft = 0;
  let level = newLevel(0);
  const found: RouteCandidate[] = [];
  const defer = (_forced: number, notTaken: NotTaken) => {
    const replaced = keepNotTaken(level, notTaken);
    if (replaced) {
      states.drop(replaced.state);
    }
  };
  while (true) {
    const node = queue[0];
    if (node?.playedLeft !== playedLeft || node.forced !== level.index) {
      if (found.length > 0) {
        break;
      }
      const deferred = nextLevelQueue(level);
      level.notTaken.clear();
      for (const entry of deferred) {
        const next = typeof entry === "function" ? entry() : entry;
        if (next) {
          enqueue(next);
        }
      }
      const next = queue[0];
      if (!next) {
        break;
      }
      playedLeft = next.playedLeft;
      level = newLevel(next.forced);
      continue;
    }
    if (searchBudgetExhausted(budget)) {
      break;
    }
    queue.shift();
    if (found.some((candidate) => beatenBy(node, candidate.plan))) {
      states.drop(node.state);
      continue;
    }
    budget.nodesRemaining -= 1;
    lastSearchStats.nodesExpanded += 1;
    try {
      const result = runFaithfulNode(
        search,
        node,
        level,
        defer,
        pinned,
        () => {},
      );
      const { steps, decisions, conditions, choices, metPins, left } = result;
      if (result.hitTarget) {
        const candidate: RouteCandidate = {
          plan: { from, to: target!, steps, decisions, conditions, choices },
          left,
          forced: node.forced,
          met: metPins ?? [],
        };
        if (keepsPins(candidate)) {
          found.push(candidate);
        }
        continue;
      }
      result.branches.forEach(enqueue);
    } catch {
      continue;
    }
  }
  return pickCandidate(found, pinsMet)?.plan ?? null;
};

export const followPlayed = (
  usual: UsualRoute,
  played: PinnedOptions,
  setup: {
    readonly search: FaithfulSearch;
    readonly pinned: PinnedOptions;
    readonly from: string;
    readonly charge: RouteCharge | undefined;
    readonly start: () => SearchNode;
  },
): RoutePlan => {
  const { candidate, pinsMet } = usual;
  const { plan, forced } = candidate;
  const usualPlayedLeft = playedLeftOn(plan.choices, played);
  if (usualPlayedLeft === 0) {
    return plan;
  }
  const { search, pinned, from } = setup;
  const budget = budgetLeftBy(search.budget, setup.charge);
  const { stepsRemaining, nodesRemaining } = budget;
  search.states.releaseAll();
  const start = setup.start();
  const route = searchFewestLeft({
    search: {
      ...search,
      budget,
      played: {
        options: played,
        maxForced: forced,
        claim: forkClaims(
          isFullCandidate(candidate, pinsMet) ? pinsMet : new Set(),
        ),
      },
    },
    pinned,
    usual,
    usualPlayedLeft,
    from,
    start: {
      ...start,
      playedLeft: playedLeftOn(flattenTrail(start.choices), played),
    },
  });
  const cut = route === null && budget.cut !== null;
  lastSearchStats.playedSearch = {
    nodesExpanded: nodesRemaining - budget.nodesRemaining,
    stepsUsed: stepsRemaining - budget.stepsRemaining,
    cut,
  };
  return route ?? (cut ? { ...plan, playedCut: true } : plan);
};
