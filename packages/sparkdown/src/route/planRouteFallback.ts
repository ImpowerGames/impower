import { plainText } from "../display/storyParts";
import type { ProgramRoot } from "../program/ProgramRoot";
import type { DecisionCursors, Stop, Vm } from "../vm";
import type { ProgramAddress } from "../compiler/types/programAddress";
import {
  dueGateAt,
  NO_PINS,
  offersOf,
  pinnedAtMenu,
  pinnedOfferCounts,
  pinnedOfferKey,
  pinsTakenOn,
  type PinnedOptions,
} from "./routePins";
import { extendSeq } from "./routeTrail";
import type {
  ChoiceOverride,
  ConditionOverride,
  RouteChoice,
  RouteOverride,
  RoutePlan,
  RouteResumePoint,
  RouteStart,
  RouteStep,
  SearchCutReason,
  SearchOptions,
  SearchState,
} from "./routeTypes";
import {
  CALL_DEPTH_LIMIT,
  DEFAULT_MAX_NODES,
  DEFAULT_MAX_STEPS,
  DEFAULT_SEARCH_TIMEOUT,
  followsNaturally,
  lastSearchStats,
  noteSearchError,
  now,
  overranBy,
  resetSearchStats,
  runSearch,
  searchedAddresses,
  searchedSteps,
  searchErrorsOf,
  searchWithin,
  verdictOf,
} from "./searchRunner";
import { enterStart, SearchStates } from "./searchStates";

interface FallbackNode {
  state: SearchState;
  seq: string;
  steps: RouteStep[];
  decisions: RouteOverride[];
  conditions: { selected: boolean }[];
  choices: RouteChoice[];
  gates: readonly string[];
  overrides: RouteOverride[];
}

interface FallbackRunResult {
  hitTarget: boolean;
  steps: RouteStep[];
  branches: FallbackNode[];
  decisions: RouteOverride[];
  conditions: { selected: boolean }[];
  choices: RouteChoice[];
  gates: readonly string[];
  terminal: boolean;
}

interface FallbackPlan {
  readonly plan: RoutePlan;
  readonly gates: readonly string[];
}

interface PinnedAttempt extends FallbackPlan {
  readonly forces: readonly string[];
  readonly taken: number;
  readonly forced: number;
}

interface FallbackBudget {
  stepsRemaining: number;
  nodesRemaining: number;
  deadlineTime: number;
  cut: SearchCutReason | null;
  visited: Set<string>;
}

interface FallbackSearch {
  readonly vm: Vm;
  readonly root: ProgramRoot;
  readonly states: SearchStates;
  readonly budget: FallbackBudget;
  readonly target: ProgramAddress | null;
  readonly within: string | undefined;
  readonly tunnelAtBase: "error" | "end";
  readonly callDepthLimit: number;
  readonly pinned: PinnedOptions;
  readonly forces: readonly string[];
  readonly raisedErrors: Set<string>;
}

interface FallbackStepContext {
  readonly search: FallbackSearch;
  readonly node: FallbackNode;
  readonly followed: FallbackNode;
  readonly stepsEncountered: RouteStep[];
  readonly branches: FallbackNode[];
  awaitingChoice: boolean;
  seq: string;
  standingPassed: boolean;
}

const stepBudgetExhausted = (budget: FallbackBudget): boolean => {
  if (budget.stepsRemaining <= 0) {
    budget.cut ??= "max-steps";
    return true;
  }
  if (now() >= budget.deadlineTime) {
    budget.cut ??= "timeout";
    return true;
  }
  return false;
};

const searchBudgetExhausted = (budget: FallbackBudget): boolean => {
  if (budget.nodesRemaining <= 0) {
    budget.cut ??= "max-nodes";
    return true;
  }
  return stepBudgetExhausted(budget);
};

const pendingOverrideSignature = (
  overrides: readonly RouteOverride[],
  cursors: DecisionCursors,
): string => {
  const taken = new Map<string, number>();
  for (const { site, taken: count } of cursors.conditions) {
    taken.set(`condition:${site}`, count);
  }
  for (const { site, taken: count } of cursors.choices) {
    taken.set(`choice:${site}`, count);
  }
  const skippedPerSite = new Map<string, number>();
  let signature = "";
  for (const override of overrides) {
    const site = `${override.kind}:${override.site}`;
    const skipped = skippedPerSite.get(site) ?? 0;
    if (skipped < (taken.get(site) ?? 0)) {
      skippedPerSite.set(site, skipped + 1);
      continue;
    }
    signature = extendSeq(signature, `${site}=${override.value}`);
  }
  return signature;
};

const claimForkSite = (
  search: FallbackSearch,
  site: ProgramAddress,
  stateKey: string,
  overrides: readonly RouteOverride[],
): boolean => {
  const key = `${site}|${stateKey}|${pendingOverrideSignature(
    overrides,
    search.vm.decisionCursors(),
  )}`;
  if (search.budget.visited.has(key)) {
    lastSearchStats.forkSitesSkipped += 1;
    return false;
  }
  search.budget.visited.add(key);
  return true;
};

const makeStartNode = (
  vm: Vm,
  states: SearchStates,
  from: string,
  start?: RouteStart,
): FallbackNode => {
  enterStart(vm, from, start);
  const { state } = states.fork();
  states.hold(state);
  return {
    state,
    seq: "",
    steps: [],
    decisions: [],
    conditions: [],
    choices: [],
    gates: [],
    overrides: [],
  };
};

const makeResumeNode = (resumeFrom: RouteResumePoint): FallbackNode => ({
  state: resumeFrom.state,
  seq: resumeFrom.steps.at(-1)?.seq ?? "",
  steps: [...resumeFrom.steps],
  decisions: [...resumeFrom.decisions],
  conditions: [...resumeFrom.conditions],
  choices: [...resumeFrom.choices],
  gates: [],
  overrides: [],
});

const forkCondition = (
  states: SearchStates,
  state: SearchState,
  parent: FallbackNode,
  stepsEncountered: RouteStep[],
  ov: ConditionOverride,
  programVerdict: boolean | null,
  gateKey: string | null,
): FallbackNode => {
  const recorded: ConditionOverride =
    programVerdict === null
      ? { ...ov, open: true }
      : ov.value !== programVerdict
        ? { ...ov, departs: true }
        : ov;
  states.hold(state);
  return {
    state,
    seq: stepsEncountered.at(-1)?.seq ?? parent.seq,
    steps: [...parent.steps, ...stepsEncountered],
    decisions: [...parent.decisions, recorded],
    conditions: [...parent.conditions, { selected: recorded.value }],
    choices: [...parent.choices],
    gates:
      gateKey === null || parent.gates.includes(gateKey)
        ? parent.gates
        : [...parent.gates, gateKey],
    overrides: [recorded],
  };
};

const forkChoice = (
  states: SearchStates,
  state: SearchState,
  parent: FallbackNode,
  stepsEncountered: RouteStep[],
  ov: ChoiceOverride,
  choice: RouteChoice,
): FallbackNode => {
  states.hold(state);
  return {
    state,
    seq: stepsEncountered.at(-1)?.seq ?? parent.seq,
    steps: [...parent.steps, ...stepsEncountered],
    decisions: [...parent.decisions, ov],
    conditions: [...parent.conditions],
    choices: [...parent.choices, choice],
    gates: parent.gates,
    overrides: [ov],
  };
};

const recordFallbackAddress = (
  ctx: FallbackStepContext,
  previous: ProgramAddress | undefined,
): boolean => {
  ctx.search.budget.stepsRemaining -= 1;
  if (
    previous !== undefined &&
    (ctx.stepsEncountered.length === 0 ||
      previous !== ctx.stepsEncountered.at(-1)?.address)
  ) {
    ctx.seq = extendSeq(ctx.seq, previous);
    ctx.stepsEncountered.push({
      checkpoint: undefined,
      decision: ctx.followed.decisions.length - 1,
      address: previous,
      seq: ctx.seq,
    });
  }
  return previous !== undefined && previous === ctx.search.target;
};

const handleFallbackChoices = (
  ctx: FallbackStepContext,
  stop: Extract<Stop, { kind: "choices" }>,
): boolean => {
  if (ctx.awaitingChoice) {
    return true;
  }
  const { states, pinned } = ctx.search;
  const site = stop.site;
  ctx.stepsEncountered.pop();
  const fork = states.fork();
  const forkState = fork.state;
  if (!claimForkSite(ctx.search, site, fork.key, ctx.node.overrides)) {
    states.settle(forkState);
    return true;
  }
  const options = stop.choices.map((c) => plainText(c.parts));
  const sources = stop.choices.map((c) => String(c.address));
  const pinnedHere =
    pinned.offers.size > 0
      ? pinnedAtMenu(pinned, sources, pinnedOfferCounts(ctx.node.choices, pinned))
      : [];
  const first = pinnedHere[0] ?? 0;
  const order = [first, ...sources.map((_, i) => i).filter((i) => i !== first)];
  for (const i of order) {
    ctx.branches.push(
      forkChoice(
        states,
        forkState,
        ctx.followed,
        ctx.stepsEncountered,
        { kind: "choice", site, value: sources[i]! },
        { options, selected: i, sources },
      ),
    );
  }
  states.settle(forkState);
  return false;
};

const handleFallbackDecision = (
  ctx: FallbackStepContext,
  stop: Extract<Stop, { kind: "decision" }>,
): "continue" | "break" | "terminal" => {
  const { vm, root, states, pinned } = ctx.search;
  ctx.stepsEncountered.pop();
  ctx.seq = ctx.stepsEncountered.at(-1)?.seq ?? ctx.node.seq;
  const site = stop.site;
  const programVerdict = stop.value;
  if (programVerdict !== null && followsNaturally(root, pinned, site)) {
    ctx.followed.decisions.push({ kind: "condition", site, value: programVerdict });
    ctx.followed.conditions.push({ selected: programVerdict });
    vm.extendDecisions([{ kind: "condition", site, value: programVerdict }]);
    ctx.standingPassed = true;
    return "continue";
  }
  const fork = states.fork();
  const forkState = fork.state;
  if (!claimForkSite(ctx.search, site, fork.key, ctx.node.overrides)) {
    states.settle(forkState);
    return "terminal";
  }
  const gate = dueGateAt(pinned, site, stop.raised, () => ctx.node.choices);
  const gateKey = gate && pinnedOfferKey(gate.source, gate.offer);
  const forkVerdict = (value: boolean) =>
    forkCondition(
      states,
      forkState,
      ctx.followed,
      ctx.stepsEncountered,
      { kind: "condition", site, value },
      programVerdict,
      gateKey,
    );
  const verdicts = gate && gateKey && ctx.search.forces.includes(gateKey)
    ? [gate.verdict, !gate.verdict]
    : (stop.on === "jump" ? stop.value : null) === false
      ? [false, true]
      : [true, false];
  for (const value of verdicts) {
    ctx.branches.push(forkVerdict(value));
  }
  states.settle(forkState);
  return "break";
};

const runFallbackSlice = (
  ctx: FallbackStepContext,
): Stop | "hitTarget" | "terminal" => {
  const { vm, budget, target } = ctx.search;
  const limit = Math.max(0, budget.stepsRemaining);
  const run = runSearch(vm, {
    steps: limit + 1,
    limit,
    target,
    within: ctx.search.within,
    tunnelAtBase: ctx.search.tunnelAtBase,
    callDepthLimit: ctx.search.callDepthLimit,
  });
  const overran = overranBy(run, limit);
  for (const error of searchErrorsOf(run, overranBy(run, limit + 1))) {
    noteSearchError(ctx.search.raisedErrors, error);
  }
  const addresses = searchedAddresses(run, limit, overran);
  for (const address of addresses) {
    if (recordFallbackAddress(ctx, address)) {
      return "hitTarget";
    }
  }
  budget.stepsRemaining -= Math.max(
    0,
    searchedSteps(run, limit, overran) - addresses.length,
  );
  if (overran) {
    budget.cut ??= "max-steps";
    return "terminal";
  }
  return run.stop;
};

const runUntilDecisionOrBranch = (
  search: FallbackSearch,
  node: FallbackNode,
): FallbackRunResult => {
  const { vm, states, budget } = search;
  states.restore(node.state);
  states.drop(node.state);
  vm.setDecisions(node.overrides.map(verdictOf));

  const ctx: FallbackStepContext = {
    search,
    node,
    followed: {
      ...node,
      decisions: [...node.decisions],
      conditions: [...node.conditions],
    },
    stepsEncountered: [],
    branches: [],
    awaitingChoice: node.overrides.some((o) => o.kind === "choice"),
    seq: node.seq,
    standingPassed: true,
  };

  let hitTarget = false;
  let terminal = false;

  while (true) {
    if (stepBudgetExhausted(budget)) {
      terminal = true;
      break;
    }
    if (ctx.standingPassed) {
      ctx.standingPassed = false;
      if (recordFallbackAddress(ctx, vm.standing().previous ?? undefined)) {
        hitTarget = true;
        terminal = true;
        break;
      }
    }
    const slice = runFallbackSlice(ctx);
    if (slice === "hitTarget") {
      hitTarget = true;
      terminal = true;
      break;
    }
    if (slice === "terminal") {
      terminal = true;
      break;
    }
    if (slice.kind === "chose") {
      ctx.awaitingChoice = false;
      continue;
    }
    if (slice.kind === "choices") {
      terminal = handleFallbackChoices(ctx, slice);
      break;
    }
    if (
      slice.kind === "ended" ||
      slice.kind === "left" ||
      slice.kind === "depthLimit"
    ) {
      terminal = true;
      break;
    }
    if (slice.kind === "decision") {
      const outcome = handleFallbackDecision(ctx, slice);
      if (outcome === "continue") {
        continue;
      }
      terminal = outcome === "terminal";
      break;
    }
  }

  return {
    hitTarget,
    branches: ctx.branches,
    steps: [...node.steps, ...ctx.stepsEncountered],
    decisions: ctx.followed.decisions,
    conditions: ctx.followed.conditions,
    choices: node.choices,
    gates: node.gates,
    terminal,
  };
};

const runFallbackQueue = (
  search: FallbackSearch,
  from: string,
  to: ProgramAddress,
  isBfs: boolean,
  startNode: FallbackNode,
): { found: FallbackPlan | null; nodeErrored: boolean } => {
  const { budget } = search;
  const queue: FallbackNode[] = [startNode];
  let nodeErrored = false;

  while (queue.length) {
    if (searchBudgetExhausted(budget)) {
      break;
    }
    budget.nodesRemaining -= 1;
    lastSearchStats.nodesExpanded += 1;

    const node = isBfs ? queue.shift()! : queue.pop()!;
    try {
      const result = runUntilDecisionOrBranch(search, node);
      if (result.hitTarget) {
        return {
          found: {
            plan: {
              from,
              to,
              steps: result.steps,
              decisions: result.decisions,
              conditions: result.conditions,
              choices: result.choices,
            },
            gates: result.gates,
          },
          nodeErrored,
        };
      }
      for (const branch of result.branches) {
        queue.push(branch);
      }
    } catch {
      nodeErrored = true;
    }
  }

  return { found: null, nodeErrored };
};

const followPassedGates = (
  natural: FallbackPlan,
  pinned: PinnedOptions,
  planForcing: (forces: readonly string[]) => FallbackPlan | null,
): RoutePlan => {
  const attemptOf = (found: FallbackPlan, forces: readonly string[]): PinnedAttempt => ({
    ...found,
    forces,
    taken: pinsTakenOn(found.plan.choices, pinned).size,
    forced: found.plan.decisions.filter((d) => d.kind === "condition" && d.departs).length,
  });
  let best = attemptOf(natural, []);
  const attempt = (forces: readonly string[]): boolean => {
    const found = planForcing(forces);
    if (!found) {
      return false;
    }
    const next = attemptOf(found, forces);
    if (
      next.taken > best.taken ||
      (next.taken === best.taken && next.forced < best.forced)
    ) {
      best = next;
    }
    return true;
  };
  const tried = new Set<string>();
  const nextMissed = () => {
    const offered = offersOf(best.plan.choices);
    return best.gates.find((key) => !tried.has(key) && !offered.has(key));
  };
  for (let key = nextMissed(); key !== undefined; key = nextMissed()) {
    tried.add(key);
    if (!attempt([...best.forces, key])) {
      return best.plan;
    }
  }
  for (const key of best.forces.slice(0, -1)) {
    if (!attempt(best.forces.filter((forced) => forced !== key))) {
      break;
    }
  }
  return best.plan;
};

export const planRouteFallback = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  resetSearchStats();

  const isBfs = (options?.searchStrategy ?? "bfs") === "bfs";
  const searchTimeout = options?.searchTimeout ?? DEFAULT_SEARCH_TIMEOUT;
  const budget: FallbackBudget = {
    stepsRemaining: options?.maxSteps ?? DEFAULT_MAX_STEPS,
    nodesRemaining: options?.maxNodes ?? DEFAULT_MAX_NODES,
    deadlineTime: now() + searchTimeout,
    cut: null,
    visited: new Set(),
  };

  let routePlan: RoutePlan | null = null;
  const startingSteps = budget.stepsRemaining;
  const states = new SearchStates(vm);
  const search: FallbackSearch = {
    vm,
    root,
    states,
    budget,
    target: to,
    within: searchWithin(from, options),
    tunnelAtBase: root.startsAwayFromStart(from) ? "end" : "error",
    callDepthLimit: options?.callDepthLimit ?? CALL_DEPTH_LIMIT,
    pinned: options?.pins ?? NO_PINS,
    forces: [],
    raisedErrors: new Set<string>(),
  };
  const startNode = () =>
    options?.resumeFrom
      ? makeResumeNode(options.resumeFrom)
      : makeStartNode(vm, states, from, options?.start);

  try {
    const outcome = runFallbackQueue(search, from, to, isBfs, startNode());
    if (outcome.found) {
      routePlan = followPassedGates(outcome.found, search.pinned, (forces) => {
        budget.visited = new Set();
        return runFallbackQueue({ ...search, forces }, from, to, isBfs, startNode()).found;
      });
    }
    lastSearchStats.stepsUsed = startingSteps - budget.stepsRemaining;
    lastSearchStats.exhaustedBudget = budget.cut !== null;
    lastSearchStats.endReason = routePlan
      ? "found"
      : (budget.cut ?? (outcome.nodeErrored ? "errored" : "exhausted"));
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
