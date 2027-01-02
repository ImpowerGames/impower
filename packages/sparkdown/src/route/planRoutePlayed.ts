import { runFaithfulNode, type FaithfulSearch } from "./faithfulStep";
import {
  beatenBy,
  keepNotTaken,
  fewestCandidate,
  newLevel,
  nextLevelQueue,
  searchBudgetExhausted,
  spentNodes,
  spentSteps,
  type FaithfulBudget,
  type NotTaken,
  type RouteCandidate,
} from "./routeCandidates";
import { isWithin } from "./pinProgress";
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
    arrivals: new Map(),
  };
};

interface PlayedSearch {
  readonly search: FaithfulSearch;
  readonly usual: RouteCandidate;
  readonly usualPlayedLeft: number;
  readonly from: string;
  readonly start: SearchNode;
}

const searchFewestLeft = ({
  search,
  usual,
  usualPlayedLeft,
  from,
  start,
}: PlayedSearch): RoutePlan | null => {
  const { budget, states, target } = search;
  const { lost, followed } = usual.pins;
  const queue: SearchNode[] = [];
  const enqueue = (node: SearchNode) => {
    if (node.playedLeft < usualPlayedLeft && isWithin(node.pins.lost, lost)) {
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
      );
      const { steps, decisions, conditions, choices, pins } = result;
      if (result.hitTarget) {
        const candidate: RouteCandidate = {
          plan: { from, to: target!, steps, decisions, conditions, choices },
          forced: node.forced,
          pins,
        };
        if (isWithin(pins.lost, lost) && isWithin(followed, pins.followed)) {
          found.push(candidate);
        }
        continue;
      }
      result.branches.forEach(enqueue);
    } catch {
      continue;
    }
  }
  return fewestCandidate(found)?.plan ?? null;
};

export const followPlayed = (
  usual: RouteCandidate,
  played: PinnedOptions,
  setup: {
    readonly search: FaithfulSearch;
    readonly from: string;
    readonly charge: RouteCharge | undefined;
    readonly start: () => SearchNode;
  },
): RoutePlan => {
  const { plan, forced, pins } = usual;
  const usualPlayedLeft = playedLeftOn(plan.choices, played);
  if (usualPlayedLeft === 0) {
    return plan;
  }
  const { search, from } = setup;
  const budget = budgetLeftBy(search.budget, setup.charge);
  const { stepsRemaining, nodesRemaining } = budget;
  search.states.releaseAll();
  const start = setup.start();
  const route = searchFewestLeft({
    search: {
      ...search,
      budget,
      arrive: undefined,
      heeds: (pin) => !pins.lost.includes(pin),
      played: { options: played, maxForced: forced },
    },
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
