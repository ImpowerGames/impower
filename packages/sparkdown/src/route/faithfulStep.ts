import { plainText } from "../display/storyParts";
import type { ProgramRoot } from "../program/ProgramRoot";
import type { Stop, Vm } from "../vm";
import type { ProgramAddress } from "../compiler/types/programAddress";
import {
  claimFork,
  nextRouteId,
  spentNodes,
  spentSteps,
  stepBudgetExhausted,
  traceStep,
  type FaithfulBudget,
  type NotTaken,
  type SearchLevel,
} from "./routeCandidates";
import {
  decisionGatesAt,
  endProgress,
  forceVerdict,
  meetGates,
  meetMenu,
  takeOption,
  type PinArrival,
  type PinProgress,
} from "./pinProgress";
import type { PinsOnTheWay } from "./pinsOnTheWay";
import {
  heldOffersKey,
  pinnedAtMenu,
  pinnedOfferCounts,
  playedLeftAt,
  type PinnedOptions,
} from "./routePins";
import {
  extendSeq,
  extendTrail,
  flattenTrail,
  lastOfTrail,
  trailLength,
} from "./routeTrail";
import type {
  ChoiceOverride,
  ConditionOverride,
  RouteChoice,
  RouteOverride,
  RouteStep,
  RunResult,
  SearchNode,
  SearchState,
} from "./routeTypes";
import {
  faithfulBudget,
  followsNaturally,
  noteSearchError,
  overranBy,
  RUN_TURN_STEPS,
  runSearch,
  searchedAddresses,
  searchedSteps,
  searchErrorsOf,
  verdictOf,
} from "./searchRunner";
import type { SearchStates } from "./searchStates";

export interface PlayedGuide {
  readonly options: PinnedOptions;
  readonly maxForced: number;
}

export interface FaithfulSearch {
  readonly vm: Vm;
  readonly root: ProgramRoot;
  readonly states: SearchStates;
  readonly budget: FaithfulBudget;
  readonly target: ProgramAddress | null;
  readonly within: string | undefined;
  readonly tunnelAtBase: "error" | "end";
  readonly callDepthLimit: number;
  readonly raisedErrors: Set<string>;
  readonly pins: PinsOnTheWay;
  readonly heeds: (pin: string) => boolean;
  readonly arrive?: (arrival: PinArrival) => void;
  readonly played?: PlayedGuide;
}

interface StepMark {
  steps: number;
  decisions: number;
  conditions: number;
  work: number;
}

interface ForkSpec {
  state: SearchState;
  at: StepMark;
  overrides: RouteOverride[];
  add?: RouteOverride;
  choice?: RouteChoice;
  playedLeft?: number;
  pins?: PinProgress;
}

interface NodeRunContext {
  readonly search: FaithfulSearch;
  readonly node: SearchNode;
  readonly level: SearchLevel;
  readonly defer: (forced: number, notTaken: NotTaken) => void;
  readonly handed: RouteOverride[];
  readonly runDecisions: RouteOverride[];
  readonly runConditions: { selected: boolean }[];
  readonly stepsEncountered: RouteStep[];
  readonly branches: SearchNode[];
  awaitingChoice: boolean;
  seq: string;
  work: number;
  turnEnd: number;
  pins: PinProgress;
  putBack: RouteStep | undefined;
  offersHeld: string | undefined;
  standingPassed: boolean;
}

const markOf = (ctx: NodeRunContext): StepMark => ({
  steps: ctx.stepsEncountered.length,
  decisions: ctx.runDecisions.length,
  conditions: ctx.runConditions.length,
  work: ctx.work,
});

const chargeSteps = (ctx: NodeRunContext, steps: number): void => {
  ctx.search.budget.stepsRemaining -= steps;
  if (ctx.work >= 0) {
    ctx.work += steps;
    ctx.search.budget.decided += steps;
  }
};

const enterDecidedWork = (ctx: NodeRunContext): void => {
  if (ctx.work < 0) {
    ctx.work = 0;
    ctx.turnEnd = RUN_TURN_STEPS;
  }
};

const buildForkNode = (ctx: NodeRunContext, spec: ForkSpec): SearchNode => {
  const { node } = ctx;
  let decisions = extendTrail(node.decisions, ctx.runDecisions, spec.at.decisions);
  let conditions = extendTrail(
    node.conditions,
    ctx.runConditions,
    spec.at.conditions,
  );
  let choices = node.choices;
  if (spec.add) {
    decisions = extendTrail(decisions, [spec.add]);
    if (spec.add.kind === "condition") {
      conditions = extendTrail(conditions, [{ selected: spec.add.value }]);
    }
  }
  if (spec.choice) {
    choices = extendTrail(choices, [spec.choice]);
  }
  ctx.search.states.hold(spec.state);
  return {
    state: spec.state,
    seq: ctx.stepsEncountered[spec.at.steps - 1]?.seq ?? node.seq,
    steps: extendTrail(node.steps, ctx.stepsEncountered, spec.at.steps),
    decisions,
    conditions,
    choices,
    overrides: spec.overrides,
    forced:
      node.forced + (spec.add?.kind === "condition" && spec.add.departs ? 1 : 0),
    playedLeft: spec.playedLeft ?? node.playedLeft,
    pins: spec.pins ?? ctx.pins,
    route: spec.add ? nextRouteId() : node.route,
    work: spec.add?.kind === "condition" && spec.add.departs ? 0 : spec.at.work,
  };
};

const recordPassedAddress = (
  ctx: NodeRunContext,
  previous: ProgramAddress | undefined,
): boolean => {
  const { budget, target } = ctx.search;
  chargeSteps(ctx, 1);
  if (previous !== undefined) {
    if (budget.trace) {
      traceStep(budget.trace, previous);
    }
    const last = ctx.stepsEncountered.at(-1) ?? lastOfTrail(ctx.node.steps);
    if (previous !== last?.address) {
      ctx.seq = extendSeq(ctx.seq, previous);
      const again = ctx.putBack?.address === previous ? ctx.putBack : undefined;
      const decision =
        trailLength(ctx.node.decisions) + ctx.runDecisions.length - 1;
      ctx.stepsEncountered.push(
        ctx.level.index === 0
          ? {
              decision,
              address: previous,
              seq: ctx.seq,
              spentSteps: again?.spentSteps ?? spentSteps(budget),
              spentNodes: again?.spentNodes ?? spentNodes(budget),
              spentWork: again?.spentWork ?? ctx.work,
              spentDecided: again?.spentDecided ?? budget.decided,
            }
          : { decision, address: previous, seq: ctx.seq },
      );
    }
    ctx.putBack = undefined;
  }
  return previous !== undefined && previous === target;
};

const claimForkSite = (
  ctx: NodeRunContext,
  site: ProgramAddress,
  stateKey: string,
): boolean => {
  const { budget, played, pins, heeds } = ctx.search;
  const { node } = ctx;
  const heeded = pins.keys.some(heeds);
  if (ctx.offersHeld === undefined) {
    const guides = [
      ...(heeded ? [pins.recurring] : []),
      ...(played ? [played.options] : []),
    ];
    const menus = guides.length > 0 ? flattenTrail(node.choices) : [];
    ctx.offersHeld = guides.map((guide) => heldOffersKey(guide, menus)).join("|");
  }
  const gated = heeded ? ctx.pins.gated.map(({ key }) => key) : [];
  return claimFork(
    budget.arrivals,
    [site, stateKey, ctx.offersHeld, gated].join("|"),
    {
      forced: node.forced,
      playedLeft: node.playedLeft,
      pins: ctx.pins,
      choices: node.choices,
      decisions: extendTrail(
        node.decisions,
        ctx.runDecisions,
        ctx.runDecisions.length,
      ),
    },
    heeds,
  );
};

const handleChoicesStop = (
  ctx: NodeRunContext,
  stop: Extract<Stop, { kind: "choices" }>,
): boolean => {
  if (ctx.awaitingChoice) {
    return true;
  }
  const { states, played, pins, arrive } = ctx.search;
  const site = stop.site;
  ctx.stepsEncountered.pop();
  enterDecidedWork(ctx);
  const fork = states.fork();
  const forkState = fork.state;
  if (!claimForkSite(ctx, site, fork.key)) {
    states.settle(forkState);
    return true;
  }
  const options = stop.choices.map((c) => plainText(c.parts));
  const sources = stop.choices.map((c) => String(c.address));
  const at = markOf(ctx);
  const playedHere = played
    ? pinnedAtMenu(
        played.options,
        sources,
        pinnedOfferCounts(flattenTrail(ctx.node.choices), played.options),
      )
    : [];
  const menu =
    pins.keys.length > 0
      ? meetMenu(
          ctx.pins,
          pins,
          sources,
          pinnedOfferCounts(flattenTrail(ctx.node.choices), pins.pinned),
        )
      : null;
  if (menu?.arrival) {
    arrive?.(menu.arrival);
  }
  sources.forEach((source, selected) => {
    const ov: ChoiceOverride = { kind: "choice", site, value: source };
    ctx.branches.push(
      buildForkNode(ctx, {
        state: forkState,
        at,
        overrides: [ov],
        add: ov,
        choice: { options, selected, sources },
        playedLeft: ctx.node.playedLeft + playedLeftAt(playedHere, selected),
        pins: menu ? takeOption(ctx.pins, pins, menu, selected, source) : ctx.pins,
      }),
    );
  });
  states.settle(forkState);
  return false;
};

const followCondition = (ctx: NodeRunContext, ov: ConditionOverride): void => {
  ctx.runDecisions.push(ov);
  ctx.runConditions.push({ selected: ov.value });
  ctx.handed.push(ov);
  ctx.search.vm.extendDecisions([verdictOf(ov)]);
  ctx.standingPassed = true;
};

const handleDecisionStop = (
  ctx: NodeRunContext,
  stop: Extract<Stop, { kind: "decision" }>,
): "continue" | "break" | "terminal" => {
  const { states, root, played, pins } = ctx.search;
  enterDecidedWork(ctx);
  const site = stop.site;
  const natural = stop.value;
  ctx.putBack = ctx.stepsEncountered.pop();
  ctx.seq = ctx.stepsEncountered.at(-1)?.seq ?? ctx.node.seq;

  if (natural !== null && followsNaturally(root, pins.pinned, site)) {
    followCondition(ctx, { kind: "condition", site, value: natural });
    return "continue";
  }

  const fork = states.fork();
  if (!claimForkSite(ctx, site, fork.key)) {
    states.settle(fork.state);
    return "terminal";
  }

  const gates = decisionGatesAt(pins, site, stop.raised, () =>
    flattenTrail(ctx.node.choices),
  );
  const at = markOf(ctx);
  ctx.pins = meetGates(ctx.pins, gates, stop.raised);

  if (natural !== null && played && ctx.node.forced >= played.maxForced) {
    states.settle(fork.state);
    followCondition(ctx, { kind: "condition", site, value: natural });
    return "continue";
  }

  if (natural !== null) {
    const other: ConditionOverride = {
      kind: "condition",
      site,
      value: !natural,
      departs: true,
    };
    const otherPins = forceVerdict(ctx.pins, gates, site, !natural);
    states.hold(fork.state);
    ctx.defer(ctx.node.forced + 1, {
      site,
      route: ctx.node.route,
      state: fork.state,
      node: () => {
        const deferred = buildForkNode(ctx, {
          state: fork.state,
          at,
          overrides: [other],
          add: other,
          pins: otherPins,
        });
        states.drop(fork.state);
        return deferred;
      },
    });
    followCondition(ctx, { kind: "condition", site, value: natural });
    return "continue";
  }

  for (const value of [true, false]) {
    const ov: ConditionOverride = { kind: "condition", site, value, open: true };
    ctx.branches.push(
      buildForkNode(ctx, {
        state: fork.state,
        at,
        overrides: [ov],
        add: ov,
      }),
    );
  }
  states.settle(fork.state);
  return "break";
};

const stepLimitFor = (ctx: NodeRunContext): number => {
  const { budget } = ctx.search;
  return Math.max(
    0,
    ctx.work < 0
      ? budget.stepsRemaining
      : Math.min(
          budget.stepsRemaining,
          faithfulBudget.steps - ctx.work,
          budget.maxDecided - budget.decided,
        ),
  );
};

const runVmSlice = (ctx: NodeRunContext): Stop | "hitTarget" | "terminal" => {
  const { vm, budget, target } = ctx.search;
  const limit = stepLimitFor(ctx);
  const run = runSearch(vm, {
    steps: Math.min(limit, Math.max(1, ctx.turnEnd - ctx.work)) + 1,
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
    if (recordPassedAddress(ctx, address)) {
      return "hitTarget";
    }
  }
  chargeSteps(ctx, Math.max(0, searchedSteps(run, limit, overran) - addresses.length));
  if (overran) {
    stepBudgetExhausted(budget);
    return "terminal";
  }
  return run.stop;
};

const buildRunResult = (
  ctx: NodeRunContext,
  hitTarget: boolean,
  terminal: boolean,
): RunResult => {
  if (!hitTarget) {
    return {
      hitTarget,
      branches: ctx.branches,
      steps: [],
      decisions: [],
      conditions: [],
      choices: [],
      terminal,
      pins: ctx.pins,
    };
  }
  const all = markOf(ctx);
  return {
    hitTarget,
    branches: ctx.branches,
    steps: flattenTrail(extendTrail(ctx.node.steps, ctx.stepsEncountered, all.steps)),
    decisions: flattenTrail(
      extendTrail(ctx.node.decisions, ctx.runDecisions, all.decisions),
    ),
    conditions: flattenTrail(
      extendTrail(ctx.node.conditions, ctx.runConditions, all.conditions),
    ),
    choices: flattenTrail(ctx.node.choices),
    terminal,
    pins: endProgress(ctx.pins),
  };
};

const createNodeRunContext = (
  search: FaithfulSearch,
  node: SearchNode,
  level: SearchLevel,
  defer: (forced: number, notTaken: NotTaken) => void,
): NodeRunContext => ({
  search,
  node,
  level,
  defer,
  handed: [...node.overrides],
  runDecisions: [],
  runConditions: [],
  stepsEncountered: [],
  branches: [],
  awaitingChoice: node.overrides.some((o) => o.kind === "choice"),
  seq: node.seq,
  work: node.work,
  turnEnd:
    node.work < 0
      ? Infinity
      : (Math.floor(node.work / RUN_TURN_STEPS) + 1) * RUN_TURN_STEPS,
  pins: node.pins,
  putBack: undefined,
  offersHeld: undefined,
  standingPassed: !node.continued,
});

export const runFaithfulNode = (
  search: FaithfulSearch,
  node: SearchNode,
  level: SearchLevel,
  defer: (forced: number, notTaken: NotTaken) => void,
): RunResult => {
  const { vm, states, budget } = search;
  states.restore(node.state);
  states.drop(node.state);
  vm.setDecisions(node.overrides.map(verdictOf));
  if (budget.trace) {
    budget.trace.last = -1;
  }

  const ctx = createNodeRunContext(search, node, level, defer);
  let hitTarget = false;
  let terminal = false;

  while (true) {
    if (stepBudgetExhausted(budget) || ctx.work >= faithfulBudget.steps) {
      terminal = true;
      break;
    }
    if (ctx.work >= ctx.turnEnd) {
      const fork = states.fork();
      const pending = ctx.handed.slice(vm.decisionCursors().taken);
      const sliced = buildForkNode(ctx, {
        state: fork.state,
        at: markOf(ctx),
        overrides: pending,
      });
      ctx.branches.push(ctx.standingPassed ? sliced : { ...sliced, continued: true });
      terminal = true;
      break;
    }
    if (ctx.standingPassed) {
      ctx.standingPassed = false;
      if (recordPassedAddress(ctx, vm.standing().previous ?? undefined)) {
        hitTarget = true;
        terminal = true;
        break;
      }
    }

    const slice = runVmSlice(ctx);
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
      terminal = handleChoicesStop(ctx, slice);
      break;
    }
    if (slice.kind === "ended") {
      if (budget.trace && budget.trace.last >= 0) {
        budget.trace.ends.add(budget.trace.last);
      }
      terminal = true;
      break;
    }
    if (slice.kind === "left" || slice.kind === "depthLimit") {
      terminal = true;
      break;
    }
    if (slice.kind === "decision") {
      const outcome = handleDecisionStop(ctx, slice);
      if (outcome === "continue") {
        continue;
      }
      terminal = outcome === "terminal";
      break;
    }
  }

  return buildRunResult(ctx, hitTarget, terminal);
};
