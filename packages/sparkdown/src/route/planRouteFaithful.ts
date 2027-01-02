import type { ProgramRoot } from "../program/ProgramRoot";
import type { Vm } from "../vm";
import {
  chunkOfAddress,
  type ProgramAddress,
} from "../compiler/types/programAddress";
import { runFaithfulNode, type FaithfulSearch } from "./faithfulStep";
import {
  beatenBy,
  fewestCandidate,
  keepNotTaken,
  levelZeroKey,
  newLevel,
  nextLevelQueue,
  nextRouteId,
  searchBudgetExhausted,
  spentSteps,
  type FaithfulBudget,
  type QueueEntry,
  type RouteCandidate,
  type SearchLevel,
} from "./routeCandidates";
import { isWithin, startProgress } from "./pinProgress";
import { PinRanking } from "./pinRanking";
import { pinsOnTheWay, type PinsOnTheWay } from "./pinsOnTheWay";
import { searchPinnedRoute } from "./planRoutePinned";
import { followPlayed } from "./planRoutePlayed";
import { NO_PINS } from "./routePins";
import { extendTrail } from "./routeTrail";
import type {
  LevelZeroStore,
  LevelZeroWork,
  RoutePlan,
  RouteResumePoint,
  RouteStart,
  SearchNode,
  SearchOptions,
} from "./routeTypes";
import {
  CALL_DEPTH_LIMIT,
  DEFAULT_MAX_NODES,
  DEFAULT_MAX_STEPS,
  DEFAULT_SEARCH_TIMEOUT,
  faithfulBudget,
  lastSearchStats,
  now,
  resetSearchStats,
  searchWithin,
} from "./searchRunner";
import { enterStart, SearchStates } from "./searchStates";

interface FaithfulLoopState {
  readonly search: FaithfulSearch;
  readonly from: string;
  readonly to: ProgramAddress;
  readonly options: SearchOptions | undefined;
  readonly isBfs: boolean;
  readonly store: LevelZeroStore | undefined;
  readonly key: string;
  readonly levelZero: SearchLevel;
  level: SearchLevel;
  queue: (QueueEntry | undefined)[];
  head: number;
  nodeErrored: boolean;
}

const makeStartNode = (
  vm: Vm,
  states: SearchStates,
  from: string,
  pins: PinsOnTheWay,
  start?: RouteStart,
): SearchNode => {
  enterStart(vm, from, start);
  const { state } = states.fork();
  states.hold(state);
  return {
    state,
    seq: "",
    steps: null,
    decisions: null,
    conditions: null,
    choices: null,
    overrides: [],
    forced: 0,
    playedLeft: 0,
    pins: startProgress(pins.keys),
    route: nextRouteId(),
    work: -1,
  };
};

const makeResumeNode = (
  resumeFrom: RouteResumePoint,
  pins: PinsOnTheWay,
): SearchNode => ({
  state: resumeFrom.state,
  seq: resumeFrom.steps.at(-1)?.seq ?? "",
  steps: extendTrail(null, resumeFrom.steps),
  decisions: extendTrail(null, resumeFrom.decisions),
  conditions: extendTrail(null, resumeFrom.conditions),
  choices: extendTrail(null, resumeFrom.choices),
  overrides: [],
  forced: 0,
  playedLeft: 0,
  pins: startProgress(pins.keys),
  route: nextRouteId(),
  work:
    resumeFrom.charge === undefined || resumeFrom.charge.work < 0
      ? -1
      : Math.max(0, resumeFrom.charge.work - 1),
});

const applyLevelZeroReuse = (
  loop: FaithfulLoopState,
  reuse: LevelZeroWork,
): boolean => {
  const { budget } = loop.search;
  budget.stepsRemaining = reuse.stepsRemaining;
  budget.nodesRemaining = reuse.nodesRemaining;
  budget.decided = reuse.decided;
  budget.deadlineTime = now() + reuse.msRemaining;
  budget.arrivals = new Map(reuse.arrivals);
  budget.cut = reuse.cut;
  lastSearchStats.nodesExpanded = reuse.nodesExpanded;
  lastSearchStats.forkSitesSkipped = reuse.forkSitesSkipped;
  lastSearchStats.errors = [...reuse.errors];
  if (reuse.cut !== null) {
    return true;
  }
  loop.level = newLevel(1);
  loop.queue = [...reuse.queue];
  return false;
};

const saveLevelZeroWork = (
  loop: FaithfulLoopState,
  next: QueueEntry[],
): void => {
  const { budget, states } = loop.search;
  const trace = budget.trace;
  if (!loop.store || !trace || loop.level !== loop.levelZero) {
    return;
  }
  budget.trace = undefined;
  const snapshots = budget.cut
    ? []
    : [...loop.level.notTaken.values()].map((notTaken) => notTaken.state);
  states.hand(snapshots);
  loop.store.keep({
    key: loop.key,
    from: loop.from,
    chunks: trace.chunks,
    moves: trace.moves,
    first: trace.first,
    ends: trace.ends,
    pins: loop.options?.pins?.key ?? "",
    queue: [...next],
    snapshots,
    cut: budget.cut,
    stepsRemaining: budget.stepsRemaining,
    nodesRemaining: budget.nodesRemaining,
    decided: budget.decided,
    spentSteps: spentSteps(budget),
    msRemaining: budget.deadlineTime - now(),
    arrivals: new Map(budget.arrivals),
    nodesExpanded: lastSearchStats.nodesExpanded,
    forkSitesSkipped: lastSearchStats.forkSitesSkipped,
    errors: [...lastSearchStats.errors],
    nodeErrored: loop.nodeErrored,
  });
};

const firstNode = (
  vm: Vm,
  states: SearchStates,
  from: string,
  options: SearchOptions | undefined,
  pins: PinsOnTheWay,
): SearchNode =>
  options?.resumeFrom
    ? makeResumeNode(options.resumeFrom, pins)
    : makeStartNode(vm, states, from, pins, options?.start);

const expandNode = (
  loop: FaithfulLoopState,
  search: FaithfulSearch,
  node: SearchNode,
  level: SearchLevel,
  queue: (QueueEntry | undefined)[],
): RouteCandidate | null => {
  const { budget, states } = search;
  budget.nodesRemaining -= 1;
  lastSearchStats.nodesExpanded += 1;
  try {
    const result = runFaithfulNode(search, node, level, (_, notTaken) => {
      const replaced = keepNotTaken(level, notTaken);
      if (replaced) {
        states.drop(replaced.state);
      }
    });
    if (result.hitTarget) {
      const { steps, decisions, conditions, choices, pins } = result;
      const { from, to } = loop;
      return {
        plan: { from, to, steps, decisions, conditions, choices },
        forced: node.forced,
        pins,
      };
    }
    queue.push(...result.branches);
  } catch {
    loop.nodeErrored = true;
  }
  return null;
};

const dequeueNode = (loop: FaithfulLoopState): SearchNode | null => {
  let entry: QueueEntry | undefined;
  if (loop.isBfs) {
    entry = loop.queue[loop.head];
    loop.queue[loop.head] = undefined;
    loop.head += 1;
  } else {
    entry = loop.queue.pop();
  }
  return typeof entry === "function" ? entry() : (entry ?? null);
};

const drainLevelQueue = (loop: FaithfulLoopState): RouteCandidate | null => {
  const { budget, states } = loop.search;
  const found: RouteCandidate[] = [];
  while (loop.head < loop.queue.length && !searchBudgetExhausted(budget)) {
    const node = dequeueNode(loop);
    if (!node) {
      continue;
    }
    if (found.some(({ plan }) => beatenBy(node, plan))) {
      states.drop(node.state);
      continue;
    }
    const candidate = expandNode(loop, loop.search, node, loop.level, loop.queue);
    if (candidate) {
      found.push(candidate);
    }
  }
  return fewestCandidate(found);
};

const searchUsualRoute = (
  loop: FaithfulLoopState,
  stopped: boolean,
): RouteCandidate | null => {
  const { budget } = loop.search;
  while (!stopped) {
    const found = drainLevelQueue(loop);
    if (found) {
      return found;
    }
    const next = budget.cut ? [] : nextLevelQueue(loop.level);
    saveLevelZeroWork(loop, next);
    if (budget.cut || !next.length) {
      break;
    }
    loop.level = newLevel(loop.level.index + 1);
    loop.queue = next;
    loop.head = 0;
  }
  return null;
};

const followPins = (
  loop: FaithfulLoopState,
  usual: RouteCandidate,
): { search: FaithfulSearch; route: RouteCandidate } => {
  const { vm, states, pins, budget: usualBudget } = loop.search;
  const ranking = new PinRanking(usual.forced);
  const search: FaithfulSearch = {
    ...loop.search,
    budget: createFaithfulBudget(loop.options).budget,
    heeds: () => true,
    arrive: (arrival) => ranking.arrive(arrival),
  };
  const route = searchPinnedRoute({
    budget: search.budget,
    states,
    usual,
    usualBudget,
    isBfs: loop.isBfs,
    start: firstNode(vm, states, loop.from, loop.options, pins),
    ranking,
    expand: (node, level, queue) => expandNode(loop, search, node, level, queue),
  });
  return { search, route };
};

interface FaithfulSetup {
  readonly states: SearchStates;
  readonly budget: FaithfulBudget;
  readonly search: FaithfulSearch;
  readonly isBfs: boolean;
  readonly store: LevelZeroStore | undefined;
  readonly key: string;
  readonly reuse: LevelZeroWork | undefined;
}

const createFaithfulBudget = (
  options: SearchOptions | undefined,
): {
  budget: FaithfulBudget;
  maxSteps: number;
  maxNodes: number;
} => {
  const searchTimeout = options?.searchTimeout ?? DEFAULT_SEARCH_TIMEOUT;
  const maxSteps = options?.maxSteps ?? DEFAULT_MAX_STEPS;
  const maxNodes = Math.min(
    options?.maxNodes ?? DEFAULT_MAX_NODES,
    faithfulBudget.nodes,
  );
  const charge = options?.resumeFrom?.charge;
  const prefixSteps = charge ? Math.max(0, charge.steps - 1) : 0;
  const prefixNodes = charge ? Math.max(0, charge.nodes - 1) : 0;
  const budget: FaithfulBudget = {
    stepsRemaining: maxSteps - prefixSteps,
    nodesRemaining: maxNodes - prefixNodes,
    maxSteps,
    maxNodes,
    deadlineTime: now() + Math.min(searchTimeout, faithfulBudget.timeoutMs),
    cut: null,
    arrivals: new Map(),
    decided: charge?.decided ?? 0,
    maxDecided: faithfulBudget.total,
  };
  return { budget, maxSteps, maxNodes };
};

const createFaithfulSetup = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  options: SearchOptions | undefined,
): FaithfulSetup => {
  const isBfs = (options?.searchStrategy ?? "bfs") === "bfs";
  const { budget, maxSteps, maxNodes } = createFaithfulBudget(options);
  const within = searchWithin(from, options);
  const pins = pinsOnTheWay(root, from, to, within, options?.pins);
  const store =
    options?.resumeFrom || !isBfs ? undefined : options?.levelZeroStore;
  const key = store ? levelZeroKey(from, options, maxSteps, maxNodes, pins.pinned.key) : "";
  const kept = store?.find(key);
  const reuse =
    kept && !kept.chunks.has(chunkOfAddress(to)) ? kept : undefined;
  if (store && !reuse) {
    budget.trace = {
      chunks: new Set(),
      moves: new Map(),
      first: null,
      ends: new Set(),
      last: -1,
    };
  }
  const states = new SearchStates(vm, within);
  const search: FaithfulSearch = {
    vm,
    root,
    states,
    budget,
    target: to,
    within,
    pins,
    heeds: () => false,
    tunnelAtBase: root.startsAwayFromStart(from) ? "end" : "error",
    callDepthLimit: options?.callDepthLimit ?? CALL_DEPTH_LIMIT,
    raisedErrors: new Set<string>(
      reuse?.errors.map((e) => `${e.address} ${e.message}`),
    ),
  };
  return {
    states,
    budget,
    search,
    isBfs,
    store,
    key,
    reuse,
  };
};

const createLoopState = (
  setup: FaithfulSetup,
  from: string,
  to: ProgramAddress,
  options: SearchOptions | undefined,
): FaithfulLoopState => {
  const { search, states, reuse } = setup;
  const start = reuse
    ? null
    : firstNode(search.vm, states, from, options, search.pins);
  const levelZero = newLevel(0);
  return {
    search,
    from,
    to,
    options,
    isBfs: setup.isBfs,
    store: setup.store,
    key: setup.key,
    levelZero,
    level: levelZero,
    queue: start ? [start] : [],
    head: 0,
    nodeErrored: reuse?.nodeErrored ?? false,
  };
};

export const planRouteFaithful = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  resetSearchStats();

  const setup = createFaithfulSetup(vm, root, from, to, options);
  const { states, budget, reuse } = setup;
  const startingSteps = budget.stepsRemaining;
  let routePlan: RoutePlan | null = null;

  try {
    const loop = createLoopState(setup, from, to, options);
    const stopped = reuse ? applyLevelZeroReuse(loop, reuse) : false;
    const usual = searchUsualRoute(loop, stopped);
    lastSearchStats.stepsUsed = startingSteps - budget.stepsRemaining;
    lastSearchStats.exhaustedBudget = budget.cut !== null;
    lastSearchStats.endReason = usual
      ? "found"
      : (budget.cut ?? (loop.nodeErrored ? "errored" : "exhausted"));
    const { keys } = setup.search.pins;
    const followed =
      usual &&
      (isWithin(keys, usual.pins.followed)
        ? { search: setup.search, route: usual }
        : followPins(loop, usual));
    if (followed && followed.search !== setup.search) {
      lastSearchStats.stepsUsed +=
        startingSteps - followed.search.budget.stepsRemaining;
      lastSearchStats.exhaustedBudget = followed.search.budget.cut !== null;
    }
    routePlan =
      followed &&
      followPlayed(followed.route, options?.played ?? NO_PINS, {
        search: followed.search,
        from,
        charge: options?.resumeFrom?.charge,
        start: () => firstNode(vm, states, from, options, setup.search.pins),
      });
    lastSearchStats.stepsUsed += lastSearchStats.playedSearch?.stepsUsed ?? 0;
  } finally {
    try {
      states.releaseAll();
    } finally {
      vm.setDecisions([]);
      if (!routePlan || !options?.callerResetsStory) {
        vm.reset();
      }
    }
  }

  return routePlan;
};
