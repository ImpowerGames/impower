import { plainText } from "../display/storyParts";
import type { ProgramRoot } from "../program/ProgramRoot";
import type { DecisionCursors, Stop, Vm } from "../vm";
import type { ProgramAddress } from "../compiler/types/programAddress";
import {
  dueGatesAt,
  heldOffersKey,
  isListedAfter,
  NO_PINS,
  pinnedAtMenu,
  pinnedOfferCounts,
  pinnedOfferKey,
  pinsTakenOn,
  playedLeftAt,
  playedLeftOn,
  type DueGate,
  type PinnedOptions,
} from "./routePins";
import { extendSeq, forcedOn } from "./routeTrail";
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
import { enqueueInOrder } from "./searchQueue";
import { enterStart, SearchStates } from "./searchStates";

interface PassedPin {
  readonly key: string;
  readonly source: string;
  readonly at: number;
}

interface MissedPin extends PassedPin {
  readonly menu: number;
  readonly gated: boolean;
  readonly instead: boolean;
}

interface FollowedPin extends MissedPin {
  readonly before: readonly RouteOverride[];
}

interface FallbackNode {
  state: SearchState;
  seq: string;
  steps: RouteStep[];
  decisions: RouteOverride[];
  conditions: { selected: boolean }[];
  choices: RouteChoice[];
  menuGates: readonly (readonly PassedPin[])[];
  gates: readonly PassedPin[];
  overrides: RouteOverride[];
  playedLeft: number;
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

interface FallbackPlan {
  readonly plan: RoutePlan;
  readonly menuGates: readonly (readonly PassedPin[])[];
}

interface FallbackBudget {
  stepsRemaining: number;
  nodesRemaining: number;
  deadlineTime: number;
  cut: SearchCutReason | null;
  visited: Set<string>;
}

interface UsualPlan {
  readonly played: PinnedOptions;
  readonly playedLeft: number;
  readonly forced: number;
  readonly pinsTaken: ReadonlySet<string>;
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
  readonly following: FollowedPin | null;
  readonly usual: UsualPlan | null;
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

const costKey = (
  { pinned, usual }: FallbackSearch,
  node: FallbackNode,
): string =>
  usual
    ? [
        forcedOn(node.decisions),
        heldOffersKey(usual.played, node.choices),
        heldOffersKey(pinned, node.choices),
        ...pinsTakenOn(node.choices, pinned),
      ].join("|")
    : "";

const claimForkSite = (
  search: FallbackSearch,
  site: ProgramAddress,
  stateKey: string,
  node: FallbackNode,
): boolean => {
  const key = `${site}|${stateKey}|${pendingOverrideSignature(
    node.overrides,
    search.vm.decisionCursors(),
  )}${costKey(search, node)}`;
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
    menuGates: [],
    gates: [],
    overrides: [],
    playedLeft: 0,
  };
};

const makeResumeNode = (
  resumeFrom: RouteResumePoint,
  played: PinnedOptions = NO_PINS,
): FallbackNode => ({
  state: resumeFrom.state,
  seq: resumeFrom.steps.at(-1)?.seq ?? "",
  steps: [...resumeFrom.steps],
  decisions: [...resumeFrom.decisions],
  conditions: [...resumeFrom.conditions],
  choices: [...resumeFrom.choices],
  menuGates: resumeFrom.choices.map(() => []),
  gates: [],
  overrides: [],
  playedLeft: playedLeftOn(resumeFrom.choices, played),
});

const forkCondition = (
  states: SearchStates,
  state: SearchState,
  parent: FallbackNode,
  stepsEncountered: RouteStep[],
  ov: ConditionOverride,
  programVerdict: boolean | null,
  gates: readonly PassedPin[],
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
    menuGates: parent.menuGates,
    gates,
    overrides: [recorded],
    playedLeft: parent.playedLeft,
  };
};

const forkChoice = (
  states: SearchStates,
  state: SearchState,
  parent: FallbackNode,
  stepsEncountered: RouteStep[],
  ov: ChoiceOverride,
  choice: RouteChoice,
  playedLeft: number,
): FallbackNode => {
  states.hold(state);
  return {
    state,
    seq: stepsEncountered.at(-1)?.seq ?? parent.seq,
    steps: [...parent.steps, ...stepsEncountered],
    decisions: [...parent.decisions, ov],
    conditions: [...parent.conditions],
    choices: [...parent.choices, choice],
    menuGates: [...parent.menuGates, parent.gates],
    gates: [],
    overrides: [ov],
    playedLeft: parent.playedLeft + playedLeft,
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

const pendingPin = (
  ctx: FallbackStepContext,
  counts: ReadonlyMap<string, number>,
): FollowedPin | null => {
  const { following } = ctx.search;
  return following &&
    ctx.followed.decisions.length >= following.before.length &&
    pinnedOfferKey(following.source, (counts.get(following.source) ?? 0) + 1) ===
      following.key
    ? following
    : null;
};

const keptDecision = (ctx: FallbackStepContext): RouteOverride | undefined =>
  ctx.search.following?.before[ctx.followed.decisions.length];

const choiceOrder = (
  ctx: FallbackStepContext,
  sources: readonly string[],
): readonly number[] => {
  const { pinned } = ctx.search;
  const all = sources.map((_, i) => i);
  const kept = keptDecision(ctx);
  if (kept) {
    return all.filter((i) => sources[i] === kept.value).slice(0, 1);
  }
  const counts = pinnedOfferCounts(ctx.node.choices, pinned);
  const pending = pendingPin(ctx, counts);
  const followed = pending ? sources.indexOf(pending.source) : -1;
  if (followed >= 0) {
    return [followed];
  }
  const first = pinnedAtMenu(pinned, sources, counts)[0] ?? 0;
  return [first, ...all.filter((i) => i !== first)];
};

const handleFallbackChoices = (
  ctx: FallbackStepContext,
  stop: Extract<Stop, { kind: "choices" }>,
): boolean => {
  if (ctx.awaitingChoice) {
    return true;
  }
  const { states } = ctx.search;
  const site = stop.site;
  ctx.stepsEncountered.pop();
  const fork = states.fork();
  const forkState = fork.state;
  if (!claimForkSite(ctx.search, site, fork.key, ctx.node)) {
    states.settle(forkState);
    return true;
  }
  const options = stop.choices.map((c) => plainText(c.parts));
  const sources = stop.choices.map((c) => String(c.address));
  const played = ctx.search.usual?.played ?? NO_PINS;
  const playedHere = pinnedAtMenu(
    played,
    sources,
    pinnedOfferCounts(ctx.node.choices, played),
  );
  for (const i of choiceOrder(ctx, sources)) {
    ctx.branches.push(
      forkChoice(
        states,
        forkState,
        ctx.followed,
        ctx.stepsEncountered,
        { kind: "choice", site, value: sources[i]! },
        { options, selected: i, sources },
        playedLeftAt(playedHere, i),
      ),
    );
  }
  states.settle(forkState);
  return false;
};

const verdictOrder = (
  ctx: FallbackStepContext,
  stop: Extract<Stop, { kind: "decision" }>,
  gates: readonly DueGate[],
): readonly boolean[] => {
  const kept = keptDecision(ctx);
  if (kept) {
    return [Boolean(kept.value)];
  }
  const pending = pendingPin(
    ctx,
    pinnedOfferCounts(ctx.node.choices, ctx.search.pinned),
  );
  const gate = pending?.gated
    ? gates.find(({ key }) => key === pending.key)
    : undefined;
  if (gate) {
    return [gate.verdict];
  }
  return stop.value === false
    ? [false, true]
    : [true, false];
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
  if (!claimForkSite(ctx.search, site, fork.key, ctx.node)) {
    states.settle(forkState);
    return "terminal";
  }
  const due = dueGatesAt(pinned, site, [], () => ctx.node.choices).filter(
    ({ source }) => !stop.raised.some((option) => String(option) === source),
  );
  const at = ctx.followed.decisions.length;
  const gates = [
    ...ctx.node.gates,
    ...due
      .filter(({ key }) => !ctx.node.gates.some((passed) => passed.key === key))
      .map(({ key, source }) => ({ key, source, at })),
  ];
  const forkVerdict = (value: boolean) =>
    forkCondition(
      states,
      forkState,
      ctx.followed,
      ctx.stepsEncountered,
      { kind: "condition", site, value },
      programVerdict,
      gates,
    );
  for (const value of verdictOrder(ctx, stop, due)) {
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
    terminal,
  };
};

type FallbackCost = Pick<UsualPlan, "forced" | "playedLeft">;

const compareCosts = (a: FallbackCost, b: FallbackCost): number =>
  a.forced - b.forced || a.playedLeft - b.playedLeft;

const costOf = ({ decisions, playedLeft }: FallbackNode): FallbackCost => ({
  forced: forcedOn(decisions),
  playedLeft,
});

const enqueueBranch = (
  { usual, states }: FallbackSearch,
  queue: FallbackNode[],
  branch: FallbackNode,
): void => {
  if (!usual) {
    queue.push(branch);
  } else if (compareCosts(costOf(branch), usual) < 0) {
    enqueueInOrder(queue, branch, (a, b) =>
      compareCosts(costOf(a), costOf(b)),
    );
  } else {
    states.drop(branch.state);
  }
};

const keepsUsualPins = (
  { usual, pinned }: FallbackSearch,
  choices: readonly RouteChoice[],
): boolean => {
  const taken = usual?.pinsTaken.size ? pinsTakenOn(choices, pinned) : null;
  return !taken || [...usual!.pinsTaken].every((key) => taken.has(key));
};

const runFallbackQueue = (
  search: FallbackSearch,
  from: string,
  to: ProgramAddress,
  isBfs: boolean,
  startNode: FallbackNode,
): { found: FallbackPlan | null; nodeErrored: boolean } => {
  const { budget } = search;
  const queue: FallbackNode[] = [];
  let nodeErrored = false;
  enqueueBranch(search, queue, startNode);

  while (queue.length) {
    if (searchBudgetExhausted(budget)) {
      break;
    }
    budget.nodesRemaining -= 1;
    lastSearchStats.nodesExpanded += 1;

    const node = isBfs || search.usual ? queue.shift()! : queue.pop()!;
    try {
      const result = runUntilDecisionOrBranch(search, node);
      if (result.hitTarget) {
        if (!keepsUsualPins(search, result.choices)) {
          continue;
        }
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
            menuGates: node.menuGates,
          },
          nodeErrored,
        };
      }
      for (const branch of result.branches) {
        enqueueBranch(search, queue, branch);
      }
    } catch {
      nodeErrored = true;
    }
  }

  return { found: null, nodeErrored };
};

const missedPins = (
  { plan, menuGates }: FallbackPlan,
  pinned: PinnedOptions,
): MissedPin[] => {
  const taken = pinsTakenOn(plan.choices, pinned);
  const menuSites = plan.decisions.flatMap(({ kind }, at) => (kind === "choice" ? [at] : []));
  const offeredAt = new Map<string, number>();
  const missed = plan.choices.flatMap(({ sources = [], selected }, menu): MissedPin[] => {
    const at = menuSites[menu]!;
    const counts = pinnedOfferCounts(plan.choices.slice(0, menu), pinned);
    const pins = pinnedAtMenu(pinned, sources, counts);
    const offered = pins.map((option): MissedPin => {
      const source = sources[option]!;
      const key = pinnedOfferKey(source, (counts.get(source) ?? 0) + 1);
      offeredAt.set(key, menu);
      return { key, source, at, menu, gated: false, instead: false };
    });
    const takes = pins.includes(selected) ? sources[selected] : undefined;
    const gated = menuGates[menu]!
      .filter(({ key, source }) => offeredAt.get(key) !== menu && !(takes && !isListedAfter(takes, source)))
      .map((pin): MissedPin => ({ ...pin, menu, gated: true, instead: takes !== undefined }));
    return takes ? gated : [...offered, ...gated];
  });
  const turn = ({ key, menu }: MissedPin) => offeredAt.get(key) ?? menu;
  return missed
    .filter(({ key }) => !taken.has(key))
    .sort(
      (a, b) =>
        turn(a) - turn(b) ||
        parseInt(a.source) - parseInt(b.source) ||
        Number(a.gated) - Number(b.gated),
    );
};

const takenOn = ({ plan }: FallbackPlan, pinned: PinnedOptions): number =>
  pinsTakenOn(plan.choices, pinned).size;

const followMissedPins = (
  natural: FallbackPlan,
  pinned: PinnedOptions,
  planFollowing: (pin: FollowedPin) => FallbackPlan | null,
): RoutePlan => {
  const follow = (from: FallbackPlan, start: number): FallbackPlan => {
    let instead: FallbackPlan | null = null;
    for (const pin of missedPins(from, pinned)) {
      if (pin.at < start) {
        continue;
      }
      const found = planFollowing({ ...pin, before: from.plan.decisions.slice(0, pin.at) });
      if (!found) {
        continue;
      }
      const next = follow(found, pin.at + 1);
      const gained = takenOn(next, pinned) - takenOn(from, pinned);
      if (gained > 0) {
        return next;
      }
      if (pin.instead && gained === 0) {
        instead ??= next;
      }
    }
    return instead ?? from;
  };
  return follow(natural, 0).plan;
};

const followPlayed = (
  usual: RoutePlan,
  pinned: PinnedOptions,
  played: PinnedOptions,
  budget: FallbackBudget,
  search: (usual: UsualPlan) => FallbackPlan | null,
): RoutePlan => {
  const playedLeft = playedLeftOn(usual.choices, played);
  if (playedLeft === 0) {
    return usual;
  }
  const { nodesExpanded } = lastSearchStats;
  const { stepsRemaining } = budget;
  const found = search({
    played,
    playedLeft,
    forced: forcedOn(usual.decisions),
    pinsTaken: pinsTakenOn(usual.choices, pinned),
  });
  const cut = found === null && budget.cut !== null;
  lastSearchStats.playedSearch = {
    nodesExpanded: lastSearchStats.nodesExpanded - nodesExpanded,
    stepsUsed: stepsRemaining - budget.stepsRemaining,
    cut,
  };
  return found?.plan ?? (cut ? { ...usual, playedCut: true } : usual);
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
    following: null,
    usual: null,
    raisedErrors: new Set<string>(),
  };
  const startNode = () =>
    options?.resumeFrom
      ? makeResumeNode(options.resumeFrom, options.played)
      : makeStartNode(vm, states, from, options?.start);

  try {
    const outcome = runFallbackQueue(search, from, to, isBfs, startNode());
    if (outcome.found) {
      routePlan = followMissedPins(outcome.found, search.pinned, (following) => {
        budget.visited = new Set();
        return runFallbackQueue({ ...search, following }, from, to, isBfs, startNode()).found;
      });
    }
    lastSearchStats.exhaustedBudget = budget.cut !== null;
    lastSearchStats.endReason = routePlan
      ? "found"
      : (budget.cut ?? (outcome.nodeErrored ? "errored" : "exhausted"));
    if (routePlan && options?.played) {
      routePlan = followPlayed(
        routePlan,
        search.pinned,
        options.played,
        budget,
        (usual) => {
          budget.visited = new Set();
          budget.cut = null;
          return runFallbackQueue({ ...search, usual }, from, to, isBfs, startNode()).found;
        },
      );
    }
    lastSearchStats.stepsUsed = startingSteps - budget.stepsRemaining;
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
