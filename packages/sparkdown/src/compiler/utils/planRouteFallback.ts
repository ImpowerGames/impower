import { plainText } from "../../display/displayRuns";
import type { ProgramRoot } from "../../program/ProgramRoot";
import type { DecisionCursors, Vm } from "../../vm";
import type { ProgramAddress } from "../types/ProgramAddress";
import {
  CALL_DEPTH_LIMIT,
  DEFAULT_MAX_NODES,
  DEFAULT_MAX_STEPS,
  DEFAULT_SEARCH_TIMEOUT,
  enterStart,
  extendSeq,
  followsNaturally,
  lastSearchStats,
  noteSearchError,
  overranBy,
  resetSearchStats,
  runSearch,
  searchedAddresses,
  searchedSteps,
  SearchStates,
  searchErrorsOf,
  searchWithin,
  verdictOf,
  type ChoiceOverride,
  type ConditionOverride,
  type RouteChoice,
  type RouteOverride,
  type RoutePlan,
  type RouteResumePoint,
  type RouteStart,
  type RouteStep,
  type SearchCutReason,
  type SearchOptions,
  type SearchState,
} from "./planRoute";
import {
  gateWinsMenu,
  NO_PINS,
  pinnedAtMenu,
  pinnedOfferCounts,
  pinsNextOffer,
  type PinnedOptions,
} from "./routePins";

interface FallbackNode {
  state: SearchState;
  seq: string;
  steps: RouteStep[];
  decisions: RouteOverride[];
  conditions: { selected: boolean }[];
  choices: RouteChoice[];
  overrides: RouteOverride[];
}

interface FallbackRunResult {
  hitTarget: boolean;
  steps: RouteStep[];
  branches: FallbackNode[];
  decisions: RouteOverride[];
  conditions: { selected: boolean }[];
  choices: RouteChoice[];
  terminal: boolean;
}

interface SearchBudget {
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
  readonly budget: SearchBudget;
  readonly target: ProgramAddress | null;
  readonly within: string | undefined;
  readonly tunnelAtBase: "error" | "end";
  readonly callDepthLimit: number;
  readonly pinned: PinnedOptions;
  readonly raisedErrors: Set<string>;
}

const stepBudgetExhausted = (budget: SearchBudget): boolean => {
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

const searchBudgetExhausted = (budget: SearchBudget): boolean => {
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

export const planRouteFallback = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  resetSearchStats();

  const isBfs = (options?.searchStrategy ?? "bfs") === "bfs";
  const startTime = now();
  const searchTimeout = options?.searchTimeout ?? DEFAULT_SEARCH_TIMEOUT;
  const budget: SearchBudget = {
    stepsRemaining: options?.maxSteps ?? DEFAULT_MAX_STEPS,
    nodesRemaining: options?.maxNodes ?? DEFAULT_MAX_NODES,
    deadlineTime: startTime + searchTimeout,
    cut: null,
    visited: new Set(),
  };

  let routePlan: RoutePlan | null = null;
  let nodeErrored = false;
  const startingSteps = budget.stepsRemaining;
  const queue: FallbackNode[] = [];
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
    raisedErrors: new Set<string>(),
  };

  try {
    queue.push(
      options?.resumeFrom
        ? makeResumeNode(options.resumeFrom)
        : makeStartNode(vm, states, from, options?.start),
    );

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
          routePlan = {
            from,
            to,
            steps: result.steps,
            decisions: result.decisions,
            conditions: result.conditions,
            choices: result.choices,
          };
          break;
        }

        for (const b of result.branches) {
          queue.push(b);
        }
      } catch {
        nodeErrored = true;
      }
    }

    lastSearchStats.stepsUsed = startingSteps - budget.stepsRemaining;
    lastSearchStats.exhaustedBudget = budget.cut !== null;
    lastSearchStats.endReason = routePlan
      ? "found"
      : (budget.cut ?? (nodeErrored ? "errored" : "exhausted"));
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

const runUntilDecisionOrBranch = (
  search: FallbackSearch,
  node: FallbackNode,
): FallbackRunResult => {
  const { vm, states, budget, target, pinned } = search;
  states.restore(node.state);
  states.drop(node.state);
  vm.setDecisions(node.overrides.map(verdictOf));
  let awaitingChoice = node.overrides.some((o) => o.kind === "choice");

  const branches: FallbackNode[] = [];
  let hitTarget = false;
  let terminal = false;

  let seq = node.seq;
  const stepsEncountered: RouteStep[] = [];
  const followed: FallbackNode = {
    ...node,
    decisions: [...node.decisions],
    conditions: [...node.conditions],
  };

  const passed = (previous: ProgramAddress | undefined): boolean => {
    budget.stepsRemaining -= 1;
    if (
      previous !== undefined &&
      (stepsEncountered.length === 0 ||
        previous !== stepsEncountered.at(-1)?.address)
    ) {
      seq = extendSeq(seq, previous);
      stepsEncountered.push({
        checkpoint: undefined,
        decision: followed.decisions.length - 1,
        address: previous,
        seq,
      });
    }
    return previous !== undefined && previous === target;
  };

  let standingPassed = true;
  while (true) {
    if (stepBudgetExhausted(budget)) {
      terminal = true;
      break;
    }
    if (standingPassed) {
      standingPassed = false;
      if (passed(vm.standing().previous ?? undefined)) {
        hitTarget = true;
        terminal = true;
        break;
      }
    }

    const limit = Math.max(0, budget.stepsRemaining);
    const run = runSearch(vm, {
      steps: limit + 1,
      limit,
      target,
      within: search.within,
      tunnelAtBase: search.tunnelAtBase,
      callDepthLimit: search.callDepthLimit,
    });
    const overran = overranBy(run, limit);
    for (const error of searchErrorsOf(run, overranBy(run, limit + 1))) {
      noteSearchError(search.raisedErrors, error);
    }
    const addresses = searchedAddresses(run, limit, overran);
    for (const address of addresses) {
      if (passed(address)) {
        hitTarget = true;
        break;
      }
    }
    if (hitTarget) {
      terminal = true;
      break;
    }
    budget.stepsRemaining -= Math.max(
      0,
      searchedSteps(run, limit, overran) - addresses.length,
    );
    if (overran) {
      budget.cut ??= "max-steps";
      terminal = true;
      break;
    }
    const stop = run.stop;

    if (stop.kind === "chose") {
      awaitingChoice = false;
      continue;
    }

    if (stop.kind === "choices") {
      if (awaitingChoice) {
        terminal = true;
        break;
      }
      const site = stop.site;
      stepsEncountered.pop();
      const fork = states.fork();
      const forkState = fork.state;
      if (!claimForkSite(search, site, fork.key, node.overrides)) {
        states.settle(forkState);
        terminal = true;
        break;
      }
      const options = stop.choices.map((c) => plainText(c.runs));
      const sources = stop.choices.map((c) => String(c.address));
      const pinnedHere =
        pinned.offers.size > 0
          ? pinnedAtMenu(pinned, sources, pinnedOfferCounts(node.choices, pinned))
          : [];
      const first = pinnedHere[0] ?? 0;
      const order = [first, ...sources.map((_, i) => i).filter((i) => i !== first)];
      for (const i of order) {
        branches.push(
          forkChoice(
            states,
            forkState,
            followed,
            stepsEncountered,
            { kind: "choice", site, value: sources[i]! },
            { options, selected: i, sources },
          ),
        );
      }
      states.settle(forkState);
      break;
    }

    if (stop.kind === "ended" || stop.kind === "left" || stop.kind === "depthLimit") {
      terminal = true;
      break;
    }

    if (stop.kind === "decision") {
      stepsEncountered.pop();
      seq = stepsEncountered.at(-1)?.seq ?? node.seq;
      const site = stop.site;
      const programVerdict = stop.value;
      if (programVerdict !== null && followsNaturally(search.root, pinned, site)) {
        followed.decisions.push({ kind: "condition", site, value: programVerdict });
        followed.conditions.push({ selected: programVerdict });
        vm.extendDecisions([{ kind: "condition", site, value: programVerdict }]);
        standingPassed = true;
        continue;
      }
      const fork = states.fork();
      const forkState = fork.state;
      if (!claimForkSite(search, site, fork.key, node.overrides)) {
        states.settle(forkState);
        terminal = true;
        break;
      }

      const forkVerdict = (value: boolean) =>
        forkCondition(
          states,
          forkState,
          followed,
          stepsEncountered,
          { kind: "condition", site, value },
          programVerdict,
        );
      const counts = pinned.sites.has(site)
        ? pinnedOfferCounts(node.choices, pinned)
        : null;
      const gate =
        counts !== null &&
        pinsNextOffer(pinned, String(site), counts.get(String(site)) ?? 0) &&
        gateWinsMenu(pinned, stop.raised.map(String), counts);
      if (gate) {
        branches.push(forkVerdict(true));
        branches.push(forkVerdict(false));
      } else {
        const natural = stop.on === "jump" ? stop.value : null;
        for (const value of natural === false ? [false, true] : [true, false]) {
          branches.push(forkVerdict(value));
        }
      }
      states.settle(forkState);
      break;
    }
  }

  return {
    hitTarget,
    branches,
    steps: [...node.steps, ...stepsEncountered],
    decisions: followed.decisions,
    conditions: followed.conditions,
    choices: node.choices,
    terminal,
  };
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
  overrides: [],
});

const forkCondition = (
  states: SearchStates,
  state: SearchState,
  parent: FallbackNode,
  stepsEncountered: RouteStep[],
  ov: ConditionOverride,
  programVerdict: boolean | null,
): FallbackNode => {
  if (programVerdict === null) {
    ov = { ...ov, open: true };
  } else if (ov.value !== programVerdict) {
    ov = { ...ov, departs: true };
  }
  states.hold(state);
  return {
    state,
    seq: stepsEncountered.at(-1)?.seq ?? parent.seq,
    steps: [...parent.steps, ...stepsEncountered],
    decisions: [...parent.decisions, ov],
    conditions: [...parent.conditions, { selected: ov.value }],
    choices: [...parent.choices],
    overrides: [ov],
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
    overrides: [ov],
  };
};

const now = () =>
  typeof performance !== "undefined" && performance.now
    ? performance.now()
    : Date.now();
