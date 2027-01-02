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
  searchBudgetExhausted,
  spentNodes,
  spentSteps,
  type FaithfulBudget,
  type QueueEntry,
  type RouteCandidate,
  type SearchLevel,
} from "./routeCandidates";
import { followPins, pinnedNodes } from "./planRoutePinned";
import { followPlayed } from "./planRoutePlayed";
import { NO_PINS } from "./routePins";
import { firstNode } from "./routeStart";
import type {
  LevelZeroStore,
  LevelZeroWork,
  RoutePlan,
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
import { SearchStates } from "./searchStates";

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

const expandNode = (
  loop: FaithfulLoopState,
  node: SearchNode,
): RouteCandidate | null => {
  const { search, level } = loop;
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
      const { steps, decisions, conditions, choices } = result;
      const { from, to } = loop;
      return {
        plan: { from, to, steps, decisions, conditions, choices },
        forced: node.forced,
      };
    }
    loop.queue.push(...result.branches);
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
    const candidate = expandNode(loop, node);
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
  mostNodes = Infinity,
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
    mostNodes,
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
  const store =
    options?.resumeFrom || !isBfs ? undefined : options?.levelZeroStore;
  const key = store ? levelZeroKey(from, options, maxSteps, maxNodes) : "";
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
    pinned: NO_PINS,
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
    : firstNode(search.vm, states, from, options);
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

const followOptions = (
  { search, from, options }: FaithfulLoopState,
  usual: RouteCandidate,
): RoutePlan => {
  const { vm, states, budget } = search;
  const start = () => firstNode(vm, states, from, options);
  const { budget: pinBudget } = createFaithfulBudget(
    options,
    pinnedNodes(spentNodes(budget)),
  );
  const { stepsRemaining } = pinBudget;
  const pinned = followPins(usual.plan, {
    search,
    options,
    budget: pinBudget,
    fewestForced: usual.forced,
    start,
  });
  lastSearchStats.stepsUsed += stepsRemaining - pinBudget.stepsRemaining;
  lastSearchStats.exhaustedBudget ||= pinBudget.cut !== null;
  return (
    pinned ??
    followPlayed(usual, options?.played ?? NO_PINS, {
      search,
      from,
      charge: options?.resumeFrom?.charge,
      start,
    })
  );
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
    routePlan = usual && followOptions(loop, usual);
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
