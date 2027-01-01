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
  isFullCandidate,
  keepNotTaken,
  levelZeroKey,
  newLevel,
  nextLevelQueue,
  nextRouteId,
  notTakenKey,
  pickCandidate,
  pinKeysOf,
  prunesNode,
  searchBudgetExhausted,
  spentSteps,
  type FaithfulBudget,
  type NotTaken,
  type QueueEntry,
  type RouteCandidate,
  type SearchLevel,
} from "./routeCandidates";
import { followPlayed } from "./planRoutePlayed";
import { NO_PINS, type PinnedOptions } from "./routePins";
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
  readonly maxSteps: number;
  readonly maxNodes: number;
  readonly prefixSteps: number;
  readonly prefixNodes: number;
  readonly searchTimeout: number;
  readonly pinned: PinnedOptions;
  readonly pinKeys: readonly string[];
  readonly store: LevelZeroStore | undefined;
  readonly key: string;
  readonly levelZero: SearchLevel;
  readonly pinsMet: Set<string>;
  readonly joining: Map<string, { visit: number; notTaken: NotTaken }>;
  readonly candidates: RouteCandidate[];
  readonly waiting: Map<number, SearchNode[]>;
  level: SearchLevel;
  queue: (QueueEntry | undefined)[];
  head: number;
  visits: number;
  found: RouteCandidate[];
  unaware: RouteCandidate[];
  pinAware: boolean;
  tier: number;
  nodeErrored: boolean;
}

const makeStartNode = (
  vm: Vm,
  states: SearchStates,
  from: string,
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
    left: 0,
    playedLeft: 0,
    metPins: [],
    gatedPins: [],
    passedPins: [],
    route: nextRouteId(),
    work: -1,
  };
};

const makeResumeNode = (resumeFrom: RouteResumePoint): SearchNode => ({
  state: resumeFrom.state,
  seq: resumeFrom.steps.at(-1)?.seq ?? "",
  steps: extendTrail(null, resumeFrom.steps),
  decisions: extendTrail(null, resumeFrom.decisions),
  conditions: extendTrail(null, resumeFrom.conditions),
  choices: extendTrail(null, resumeFrom.choices),
  overrides: [],
  forced: 0,
  left: 0,
  playedLeft: 0,
  metPins: [],
  gatedPins: [],
  passedPins: [],
  route: nextRouteId(),
  work:
    resumeFrom.charge === undefined || resumeFrom.charge.work < 0
      ? -1
      : Math.max(0, resumeFrom.charge.work - 1),
});

const deferNotTaken = (
  loop: FaithfulLoopState,
  forced: number,
  notTaken: NotTaken,
): void => {
  const { states } = loop.search;
  if (forced > loop.level.index) {
    const replaced = keepNotTaken(loop.level, notTaken);
    if (replaced) {
      states.drop(replaced.state);
    }
    return;
  }
  const key = notTakenKey(notTaken);
  const visit = ++loop.visits;
  const superseded = loop.joining.get(key);
  if (superseded) {
    states.drop(superseded.notTaken.state);
  }
  loop.joining.set(key, { visit, notTaken });
  loop.queue.push(() => {
    const latest = loop.joining.get(key);
    return latest?.visit === visit ? latest.notTaken.node() : null;
  });
};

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
  if (!loop.store || !trace || loop.level !== loop.levelZero || loop.found.length) {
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
    pins: loop.pinned.key,
    queue: [...next],
    snapshots,
    pinsMet: [...loop.pinsMet],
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
): SearchNode =>
  options?.resumeFrom
    ? makeResumeNode(options.resumeFrom)
    : makeStartNode(vm, states, from, options?.start);

const restartPinAware = (loop: FaithfulLoopState): void => {
  const { budget, vm, states } = loop.search;
  const charge = loop.options?.resumeFrom?.charge;
  loop.pinAware = true;
  budget.cut = null;
  budget.stepsRemaining = loop.maxSteps - loop.prefixSteps;
  budget.nodesRemaining = loop.maxNodes - loop.prefixNodes;
  budget.decided = charge?.decided ?? 0;
  budget.deadlineTime =
    now() + Math.min(loop.searchTimeout, faithfulBudget.timeoutMs);
  budget.arrivals = new Map();
  budget.trace = undefined;
  loop.pinsMet.clear();
  loop.joining.clear();
  loop.unaware = loop.candidates.splice(0);
  loop.found = [];
  loop.level = newLevel(0);
  loop.queue = [firstNode(vm, states, loop.from, loop.options)];
  loop.head = 0;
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

const drainLevelQueue = (loop: FaithfulLoopState): void => {
  const { budget, states } = loop.search;
  const defer = (forced: number, notTaken: NotTaken) =>
    deferNotTaken(loop, forced, notTaken);
  const meetPin = (pinKey: string, left: number) => {
    if (left === 0) {
      loop.pinsMet.add(pinKey);
    }
  };
  while (loop.head < loop.queue.length) {
    if (searchBudgetExhausted(budget)) {
      break;
    }
    const node = dequeueNode(loop);
    if (!node) {
      continue;
    }
    if (
      loop.candidates.some((c) =>
        loop.pinAware ? prunesNode(c, node, loop.pinKeys) : beatenBy(node, c.plan),
      )
    ) {
      states.drop(node.state);
      continue;
    }
    const tier = node.left + node.passedPins.length;
    if (loop.pinAware && tier > loop.tier) {
      const bucket = loop.waiting.get(tier);
      if (bucket) {
        bucket.push(node);
      } else {
        loop.waiting.set(tier, [node]);
      }
      continue;
    }
    budget.nodesRemaining -= 1;
    lastSearchStats.nodesExpanded += 1;
    try {
      const result = runFaithfulNode(
        loop.search,
        node,
        loop.level,
        defer,
        loop.pinned,
        meetPin,
      );
      if (result.hitTarget) {
        const candidate: RouteCandidate = {
          plan: {
            from: loop.from,
            to: loop.to,
            steps: result.steps,
            decisions: result.decisions,
            conditions: result.conditions,
            choices: result.choices,
          },
          left: result.left,
          forced: node.forced,
          met: result.metPins ?? [],
        };
        loop.found.push(candidate);
        loop.candidates.push(candidate);
        continue;
      }
      for (const branch of result.branches) {
        loop.queue.push(branch);
      }
    } catch {
      loop.nodeErrored = true;
    }
  }
};

const runSearchLoop = (
  loop: FaithfulLoopState,
  stopped: boolean,
): RouteCandidate | null => {
  const { budget } = loop.search;
  while (!stopped) {
    drainLevelQueue(loop);
    if (!budget.cut && loop.waiting.size > 0) {
      loop.tier = Math.min(...loop.waiting.keys());
      loop.queue = loop.waiting.get(loop.tier)!;
      loop.waiting.delete(loop.tier);
      loop.head = 0;
      continue;
    }
    loop.tier = 0;
    loop.waiting.clear();
    if (!loop.pinAware && loop.candidates.length > 0) {
      const followed = fewestCandidate(
        loop.candidates.filter((c) => isFullCandidate(c, loop.pinsMet)),
      );
      if (followed) {
        return followed;
      }
      restartPinAware(loop);
      continue;
    }
    if (
      loop.found.some((c) => isFullCandidate(c, loop.pinsMet)) ||
      (budget.cut && loop.candidates.length > 0)
    ) {
      return pickCandidate(loop.candidates, loop.pinsMet);
    }
    const next = budget.cut ? [] : nextLevelQueue(loop.level);
    saveLevelZeroWork(loop, next);
    if (budget.cut || !next.length) {
      break;
    }
    loop.level = newLevel(loop.level.index + 1);
    loop.queue = next;
    loop.head = 0;
    loop.found = [];
  }
  return (
    pickCandidate(loop.candidates, loop.pinsMet) ??
    pickCandidate(loop.unaware, loop.pinsMet)
  );
};

interface FaithfulSetup {
  readonly states: SearchStates;
  readonly budget: FaithfulBudget;
  readonly search: FaithfulSearch;
  readonly isBfs: boolean;
  readonly searchTimeout: number;
  readonly maxSteps: number;
  readonly maxNodes: number;
  readonly prefixSteps: number;
  readonly prefixNodes: number;
  readonly pinned: PinnedOptions;
  readonly store: LevelZeroStore | undefined;
  readonly key: string;
  readonly reuse: LevelZeroWork | undefined;
}

const createFaithfulBudget = (
  options: SearchOptions | undefined,
): {
  budget: FaithfulBudget;
  searchTimeout: number;
  maxSteps: number;
  maxNodes: number;
  prefixSteps: number;
  prefixNodes: number;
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
  return { budget, searchTimeout, maxSteps, maxNodes, prefixSteps, prefixNodes };
};

const createFaithfulSetup = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  options: SearchOptions | undefined,
): FaithfulSetup => {
  const isBfs = (options?.searchStrategy ?? "bfs") === "bfs";
  const { budget, searchTimeout, maxSteps, maxNodes, prefixSteps, prefixNodes } =
    createFaithfulBudget(options);
  const pinned = options?.pins ?? NO_PINS;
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
  const states = new SearchStates(vm, searchWithin(from, options));
  const search: FaithfulSearch = {
    vm,
    root,
    states,
    budget,
    target: to,
    within: searchWithin(from, options),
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
    searchTimeout,
    maxSteps,
    maxNodes,
    prefixSteps,
    prefixNodes,
    pinned,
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
  const { search, states, reuse, pinned } = setup;
  const start = reuse ? null : firstNode(search.vm, states, from, options);
  const levelZero = newLevel(0);
  return {
    search,
    from,
    to,
    options,
    isBfs: setup.isBfs,
    maxSteps: setup.maxSteps,
    maxNodes: setup.maxNodes,
    prefixSteps: setup.prefixSteps,
    prefixNodes: setup.prefixNodes,
    searchTimeout: setup.searchTimeout,
    pinned,
    pinKeys: pinKeysOf(pinned),
    store: setup.store,
    key: setup.key,
    levelZero,
    pinsMet: new Set<string>(reuse?.pinsMet),
    joining: new Map(),
    candidates: [],
    waiting: new Map(),
    level: levelZero,
    queue: start ? [start] : [],
    head: 0,
    visits: 0,
    found: [],
    unaware: [],
    pinAware: false,
    tier: 0,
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
    const usual = runSearchLoop(loop, stopped);
    lastSearchStats.stepsUsed = startingSteps - budget.stepsRemaining;
    lastSearchStats.exhaustedBudget = budget.cut !== null;
    lastSearchStats.endReason = usual
      ? "found"
      : (budget.cut ?? (loop.nodeErrored ? "errored" : "exhausted"));
    routePlan =
      usual &&
      followPlayed(
        { candidate: usual, pinsMet: loop.pinsMet },
        options?.played ?? NO_PINS,
        {
          search: setup.search,
          pinned: loop.pinned,
          from,
          charge: options?.resumeFrom?.charge,
          start: () => firstNode(vm, states, from, options),
        },
      );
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
