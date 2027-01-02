import {
  chunkOfAddress,
  type ProgramAddress,
} from "../compiler/types/programAddress";
import { isWithin, type PinProgress } from "./pinProgress";
import { flattenTrail, trailLength } from "./routeTrail";
import type {
  ForkArrival,
  ForkArrivals,
  LevelZeroTrace,
  RouteChoice,
  RouteOverride,
  RoutePlan,
  SearchCutReason,
  SearchNode,
  SearchOptions,
  SearchState,
  Trail,
} from "./routeTypes";
import {
  CALL_DEPTH_LIMIT,
  faithfulBudget,
  lastSearchStats,
  now,
} from "./searchRunner";

export interface FaithfulBudget {
  stepsRemaining: number;
  nodesRemaining: number;
  maxSteps: number;
  maxNodes: number;
  deadlineTime: number;
  cut: SearchCutReason | null;
  arrivals: ForkArrivals;
  decided: number;
  maxDecided: number;
  trace?: LevelZeroTrace;
}

export type QueueEntry = SearchNode | (() => SearchNode | null);

export interface NotTaken {
  site: ProgramAddress;
  route: number;
  state: SearchState;
  node: () => SearchNode;
}

export interface SearchLevel {
  index: number;
  notTaken: Map<string, NotTaken>;
}

export interface RouteCandidate {
  plan: RoutePlan;
  forced: number;
  pins: PinProgress;
}

let lastRoute = 0;

export const nextRouteId = (): number => (lastRoute += 1);

export const newLevel = (index: number): SearchLevel => ({
  index,
  notTaken: new Map(),
});

const notTakenKey = (notTaken: NotTaken): string =>
  `${notTaken.route}|${notTaken.site}`;

export const nextLevelQueue = (level: SearchLevel): QueueEntry[] =>
  [...level.notTaken.values()].reverse().map((notTaken) => notTaken.node);

export const keepNotTaken = (
  level: SearchLevel,
  notTaken: NotTaken,
): NotTaken | undefined => {
  const key = notTakenKey(notTaken);
  const replaced = level.notTaken.get(key);
  level.notTaken.delete(key);
  level.notTaken.set(key, notTaken);
  return replaced;
};

export const stepBudgetExhausted = (budget: FaithfulBudget): boolean => {
  if (budget.stepsRemaining <= 0 || budget.decided >= budget.maxDecided) {
    budget.cut ??= "max-steps";
    return true;
  }
  if (now() >= budget.deadlineTime) {
    budget.cut ??= "timeout";
    return true;
  }
  return false;
};

export const searchBudgetExhausted = (budget: FaithfulBudget): boolean => {
  if (budget.nodesRemaining <= 0) {
    budget.cut ??= "max-nodes";
    return true;
  }
  return stepBudgetExhausted(budget);
};

export const spentSteps = (budget: FaithfulBudget): number =>
  budget.maxSteps - budget.stepsRemaining;

export const spentNodes = (budget: FaithfulBudget): number =>
  budget.maxNodes - budget.nodesRemaining;

export const levelZeroKey = (
  from: string,
  options: SearchOptions | undefined,
  maxSteps: number,
  maxNodes: number,
  pins: string,
): string =>
  JSON.stringify([
    from,
    options?.stayWithinKnot !== false,
    maxSteps,
    maxNodes,
    faithfulBudget.steps,
    faithfulBudget.total,
    options?.start?.key ?? null,
    options?.pins?.key ?? "",
    pins,
    options?.callDepthLimit ?? CALL_DEPTH_LIMIT,
  ]);

export const traceStep = (
  trace: LevelZeroTrace,
  address: ProgramAddress,
): void => {
  const chunk = chunkOfAddress(address);
  if (chunk === trace.last) {
    return;
  }
  if (trace.last >= 0) {
    let to = trace.moves.get(trace.last);
    if (!to) {
      to = new Set();
      trace.moves.set(trace.last, to);
    }
    to.add(chunk);
  } else {
    trace.first ??= chunk;
  }
  trace.chunks.add(chunk);
  trace.last = chunk;
};

const decisionRank = (
  decision: RouteOverride,
  menu: RouteChoice | undefined,
): number => {
  if (decision.kind === "condition") {
    return (decision.departs ? 2 : 0) + (decision.value ? 0 : 1);
  }
  const index = menu?.sources?.indexOf(decision.value) ?? -1;
  return index >= 0 ? index : (menu?.selected ?? 0);
};

const firstDifference = (
  a: readonly RouteOverride[],
  aMenus: readonly RouteChoice[],
  b: readonly RouteOverride[],
  bMenus: readonly RouteChoice[],
): number => {
  let menus = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.site !== y.site) {
      return x.site - y.site;
    }
    if (x.kind !== y.kind) {
      return x.kind === "choice" ? -1 : 1;
    }
    const rank =
      decisionRank(x, x.kind === "choice" ? aMenus[menus] : undefined) -
      decisionRank(y, y.kind === "choice" ? bMenus[menus] : undefined);
    if (rank !== 0) {
      return rank;
    }
    if (x.value !== y.value) {
      return String(x.value) < String(y.value) ? -1 : 1;
    }
    if (x.kind === "choice") {
      menus += 1;
    }
  }
  return 0;
};

export const compareRoutes = (a: RoutePlan, b: RoutePlan): number =>
  a.choices.length - b.choices.length ||
  firstDifference(a.decisions, a.choices, b.decisions, b.choices) ||
  a.decisions.length - b.decisions.length;

const comparePaths = (
  a: { choices: Trail<RouteChoice> | null; decisions: Trail<RouteOverride> | null },
  b: { choices: Trail<RouteChoice> | null; decisions: Trail<RouteOverride> | null },
): number =>
  trailLength(a.choices) - trailLength(b.choices) ||
  firstDifference(
    flattenTrail(a.decisions),
    flattenTrail(a.choices),
    flattenTrail(b.decisions),
    flattenTrail(b.choices),
  );

const keepsAsMany = (
  a: PinProgress,
  b: PinProgress,
  heeds: (pin: string) => boolean,
): boolean =>
  isWithin(b.followed.filter(heeds), a.followed) &&
  isWithin(a.lost.filter(heeds), b.lost) &&
  isWithin(a.passed.filter(heeds), b.passed);

const servesAsWellAs = (
  earlier: ForkArrival,
  later: ForkArrival,
  heeds: (pin: string) => boolean,
): boolean =>
  earlier.forced <= later.forced &&
  earlier.playedLeft <= later.playedLeft &&
  keepsAsMany(earlier.pins, later.pins, heeds) &&
  (earlier.forced < later.forced ||
    earlier.playedLeft < later.playedLeft ||
    !keepsAsMany(later.pins, earlier.pins, heeds) ||
    comparePaths(earlier, later) <= 0);

export const claimFork = (
  arrivals: ForkArrivals,
  key: string,
  arrival: ForkArrival,
  heeds: (pin: string) => boolean,
): boolean => {
  const earlier = arrivals.get(key);
  if (!earlier) {
    arrivals.set(key, [arrival]);
    return true;
  }
  if (earlier.some((other) => servesAsWellAs(other, arrival, heeds))) {
    lastSearchStats.forkSitesSkipped += 1;
    return false;
  }
  arrivals.set(key, [...earlier, arrival]);
  return true;
};

export const beatenBy = (node: SearchNode, best: RoutePlan): boolean => {
  const menus = trailLength(node.choices);
  return (
    menus > best.choices.length ||
    (menus === best.choices.length &&
      firstDifference(
        flattenTrail(node.decisions),
        flattenTrail(node.choices),
        best.decisions,
        best.choices,
      ) > 0)
  );
};

export const fewestCandidate = (
  list: readonly RouteCandidate[],
): RouteCandidate | null =>
  list.reduce<RouteCandidate | null>(
    (min, candidate) =>
      !min ||
      (candidate.forced - min.forced || compareRoutes(candidate.plan, min.plan)) < 0
        ? candidate
        : min,
    null,
  );
