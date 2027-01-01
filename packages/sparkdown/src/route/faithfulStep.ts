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
  dueGatesAt,
  gatesPassedBy,
  offersKey,
  pinnedAtMenu,
  pinnedOfferCounts,
  pinnedOfferKey,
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
  readonly isRequired: (pin: string) => boolean;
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
  leftAt?: number;
  playedLeft?: number;
  met?: readonly string[];
  gated?: readonly string[];
  passed?: readonly string[];
}

interface NodeRunContext {
  readonly search: FaithfulSearch;
  readonly node: SearchNode;
  readonly level: SearchLevel;
  readonly defer: (forced: number, notTaken: NotTaken) => void;
  readonly pinned: PinnedOptions;
  readonly meetPin: (key: string, left: number) => void;
  readonly handed: RouteOverride[];
  readonly runDecisions: RouteOverride[];
  readonly runConditions: { selected: boolean }[];
  readonly stepsEncountered: RouteStep[];
  readonly branches: SearchNode[];
  awaitingChoice: boolean;
  seq: string;
  work: number;
  turnEnd: number;
  metPins: readonly string[];
  gatedPins: readonly string[];
  passedPins: readonly string[];
  left: number;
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
    left: spec.leftAt ?? ctx.left,
    playedLeft: spec.playedLeft ?? node.playedLeft,
    metPins: spec.met ?? ctx.metPins,
    gatedPins: spec.gated ?? ctx.gatedPins,
    passedPins: spec.passed ?? ctx.passedPins,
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
  const { budget, played } = ctx.search;
  const { node, pinned } = ctx;
  if (ctx.offersHeld === undefined) {
    const guides = played ? [pinned, played.options] : [pinned];
    const guiding = guides.filter(({ offers }) => offers.size > 0);
    const menus = guiding.length > 0 ? flattenTrail(node.choices) : [];
    ctx.offersHeld = guiding.map((guide) => offersKey(guide, menus)).join("|");
  }
  return claimFork(
    budget.arrivals,
    [site, stateKey, ctx.offersHeld, ctx.gatedPins, ctx.passedPins].join("|"),
    {
      forced: node.forced,
      left: ctx.left,
      playedLeft: node.playedLeft,
      metPins: ctx.metPins,
      choices: node.choices,
      decisions: extendTrail(
        node.decisions,
        ctx.runDecisions,
        ctx.runDecisions.length,
      ),
    },
    played?.isRequired,
  );
};

const passMenu = (ctx: NodeRunContext, offered: readonly string[]): number => {
  const unoffered = ctx.gatedPins.filter((key) => !offered.includes(key));
  const missed = gatesPassedBy(ctx.gatedPins, offered);
  const passed = ctx.passedPins.filter(
    (key) => !offered.includes(key) && !missed.includes(key),
  );
  missed.forEach((key, i) => ctx.meetPin(key, ctx.left + passed.length + i));
  ctx.gatedPins = [];
  ctx.passedPins = [...passed, ...missed];
  return unoffered.length - missed.length;
};

const handleChoicesStop = (
  ctx: NodeRunContext,
  stop: Extract<Stop, { kind: "choices" }>,
): boolean => {
  if (ctx.awaitingChoice) {
    return true;
  }
  const { states, played } = ctx.search;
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
  const forkChoice = (
    selected: number,
    leftAt = ctx.left,
    met = ctx.metPins,
  ) => {
    const ov: ChoiceOverride = { kind: "choice", site, value: sources[selected]! };
    return buildForkNode(ctx, {
      state: forkState,
      at,
      overrides: [ov],
      add: ov,
      choice: { options, selected, sources },
      leftAt,
      playedLeft: ctx.node.playedLeft + playedLeftAt(playedHere, selected),
      met,
    });
  };
  const counts =
    ctx.pinned.offers.size > 0
      ? pinnedOfferCounts(flattenTrail(ctx.node.choices), ctx.pinned)
      : null;
  const pinnedHere = counts ? pinnedAtMenu(ctx.pinned, sources, counts) : [];
  const behind = passMenu(
    ctx,
    pinnedHere.map((i) =>
      pinnedOfferKey(sources[i]!, (counts!.get(sources[i]!) ?? 0) + 1),
    ),
  );
  if (pinnedHere.length > 0) {
    const taken = pinnedHere[0]!;
    const source = sources[taken]!;
    const meeting = pinnedOfferKey(source, (counts!.get(source) ?? 0) + 1);
    ctx.meetPin(meeting, ctx.left + ctx.passedPins.length);
    const met = [...ctx.metPins, meeting];
    for (let i = 0; i < sources.length; i += 1) {
      const pin = pinnedHere.indexOf(i);
      const givenUp = pin >= 0 ? pin : pinnedHere.length + behind;
      ctx.branches.push(forkChoice(i, ctx.left + givenUp, met));
    }
    states.settle(forkState);
    return false;
  }
  for (let i = 0; i < sources.length; i += 1) {
    ctx.branches.push(forkChoice(i));
  }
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
  const { states, root, played } = ctx.search;
  enterDecidedWork(ctx);
  const site = stop.site;
  const natural = stop.value;
  ctx.putBack = ctx.stepsEncountered.pop();
  ctx.seq = ctx.stepsEncountered.at(-1)?.seq ?? ctx.node.seq;

  if (natural !== null && followsNaturally(root, ctx.pinned, site)) {
    followCondition(ctx, { kind: "condition", site, value: natural });
    return "continue";
  }

  const fork = states.fork();
  if (!claimForkSite(ctx, site, fork.key)) {
    states.settle(fork.state);
    return "terminal";
  }

  const gates = dueGatesAt(ctx.pinned, site, stop.raised, () =>
    flattenTrail(ctx.node.choices),
  );
  const [gate] = gates;
  const gated = [
    ...ctx.gatedPins,
    ...gates.map(({ key }) => key).filter((key) => !ctx.gatedPins.includes(key)),
  ];
  const at = markOf(ctx);

  if (natural !== null && played && ctx.node.forced >= played.maxForced) {
    states.settle(fork.state);
    followCondition(ctx, { kind: "condition", site, value: natural });
    ctx.gatedPins = gated;
    return "continue";
  }

  if (natural !== null) {
    const other: ConditionOverride = {
      kind: "condition",
      site,
      value: !natural,
      departs: true,
    };
    const dodges = gate !== undefined && gate.verdict === natural;
    const otherLeft = dodges ? ctx.left + 1 : ctx.left;
    const otherGated = dodges
      ? gated.filter((key) => key !== gate.key)
      : gated;
    const passed = ctx.passedPins;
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
          leftAt: otherLeft,
          gated: otherGated,
          passed,
        });
        states.drop(fork.state);
        return deferred;
      },
    });
    followCondition(ctx, { kind: "condition", site, value: natural });
    ctx.gatedPins = gated;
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
        gated,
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
      metPins: ctx.metPins,
      left: ctx.left,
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
    metPins: ctx.metPins,
    left: ctx.left + ctx.passedPins.length,
  };
};

const createNodeRunContext = (
  search: FaithfulSearch,
  node: SearchNode,
  level: SearchLevel,
  defer: (forced: number, notTaken: NotTaken) => void,
  pinned: PinnedOptions,
  meetPin: (key: string, left: number) => void,
): NodeRunContext => ({
  search,
  node,
  level,
  defer,
  pinned,
  meetPin,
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
  metPins: node.metPins,
  gatedPins: node.gatedPins,
  passedPins: node.passedPins,
  left: node.left,
  putBack: undefined,
  offersHeld: undefined,
  standingPassed: !node.continued,
});

export const runFaithfulNode = (
  search: FaithfulSearch,
  node: SearchNode,
  level: SearchLevel,
  defer: (forced: number, notTaken: NotTaken) => void,
  pinned: PinnedOptions,
  meetPin: (key: string, left: number) => void,
): RunResult => {
  const { vm, states, budget } = search;
  states.restore(node.state);
  states.drop(node.state);
  vm.setDecisions(node.overrides.map(verdictOf));
  if (budget.trace) {
    budget.trace.last = -1;
  }

  const ctx = createNodeRunContext(search, node, level, defer, pinned, meetPin);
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
