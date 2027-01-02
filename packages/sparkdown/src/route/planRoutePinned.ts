import { PinRanking } from "./pinRanking";
import {
  newLevel,
  nextLevelQueue,
  searchBudgetExhausted,
  spentNodes,
  type FaithfulBudget,
  type QueueEntry,
  type RouteCandidate,
  type SearchLevel,
} from "./routeCandidates";
import type { SearchNode } from "./routeTypes";
import { faithfulBudget } from "./searchRunner";
import type { SearchStates } from "./searchStates";

export interface PinnedRouteSearch {
  readonly budget: FaithfulBudget;
  readonly states: SearchStates;
  readonly usual: RouteCandidate;
  readonly usualBudget: FaithfulBudget;
  readonly isBfs: boolean;
  readonly start: SearchNode;
  readonly ranking: PinRanking;
  readonly expand: (
    node: SearchNode,
    level: SearchLevel,
    queue: QueueEntry[],
  ) => RouteCandidate | null;
}

type WaitingLevels = Map<number, QueueEntry[]>;

interface PinnedSearchLoop extends PinnedRouteSearch {
  readonly waiting: Map<number, WaitingLevels>;
  readonly mostNodes: number;
  lost: number;
  settled: RouteCandidate | null;
}

const wait = ({ waiting }: PinnedSearchLoop, node: SearchNode): void => {
  const lost = node.pins.lost.length;
  const levels: WaitingLevels = waiting.get(lost) ?? new Map();
  const queue = levels.get(node.forced) ?? [];
  queue.push(node);
  levels.set(node.forced, queue);
  waiting.set(lost, levels);
};

const isSettled = (loop: PinnedSearchLoop): boolean =>
  spentNodes(loop.budget) >= loop.mostNodes &&
  loop.ranking.settled(loop.lost) !== null;

const drainLevel = (
  loop: PinnedSearchLoop,
  level: SearchLevel,
  queue: QueueEntry[],
): void => {
  const { budget, states, ranking, isBfs } = loop;
  let head = 0;
  while (
    head < queue.length &&
    !searchBudgetExhausted(budget) &&
    !isSettled(loop)
  ) {
    const entry = isBfs ? queue[head]! : queue.pop()!;
    head += isBfs ? 1 : 0;
    const node = typeof entry === "function" ? entry() : entry;
    if (!node) {
      continue;
    }
    const { settled } = loop;
    if (
      ranking.prunes(node) ||
      (settled && !ranking.mayFollowMore(settled, node))
    ) {
      states.drop(node.state);
    } else if (node.pins.lost.length > loop.lost) {
      wait(loop, node);
    } else {
      const candidate = loop.expand(node, level, queue);
      if (candidate) {
        ranking.add(candidate);
      }
    }
  }
};

const searchLevels = (
  loop: PinnedSearchLoop,
  levels: WaitingLevels,
): RouteCandidate | null => {
  let next: QueueEntry[] = [];
  let index = Math.min(...levels.keys());
  while (next.length > 0 || levels.size > 0) {
    const level = newLevel(index);
    const waiting = levels.get(index) ?? [];
    levels.delete(index);
    drainLevel(loop, level, [...next, ...waiting]);
    loop.settled = loop.ranking.settled(loop.lost);
    if (loop.budget.cut) {
      return loop.settled;
    }
    next = nextLevelQueue(level);
    index = next.length > 0 ? index + 1 : Math.min(...levels.keys());
  }
  return loop.settled;
};

export const searchPinnedRoute = (search: PinnedRouteSearch): RouteCandidate => {
  const { budget, ranking, usual, usualBudget } = search;
  const { pinShare, pinNodes } = faithfulBudget;
  const loop: PinnedSearchLoop = {
    ...search,
    waiting: new Map(),
    mostNodes: Math.max(pinNodes, pinShare * spentNodes(usualBudget)),
    lost: 0,
    settled: null,
  };
  wait(loop, search.start);
  while (loop.waiting.size > 0 && !budget.cut) {
    loop.lost = Math.min(...loop.waiting.keys());
    const levels = loop.waiting.get(loop.lost)!;
    loop.waiting.delete(loop.lost);
    const route = searchLevels(loop, levels);
    if (route && !ranking.mayFindMore(route)) {
      return route;
    }
  }
  if (budget.cut) {
    ranking.add(usual);
  }
  return ranking.pick() ?? usual;
};
