import { plainText } from "../../display/storyParts";
import type { ProgramRoot } from "../../program/ProgramRoot";
import type {
  Beat,
  Diagnostic,
  RunResult as VmRunResult,
  SnapshotId,
  Stop,
  Verdict,
  Vm,
} from "../../vm";
import {
  chunkOfAddress,
  START_FLOW_NAME,
  TOP_LEVEL_START,
  type ProgramAddress,
} from "../types/ProgramAddress";
import { planRouteFallback } from "./planRouteFallback";
import {
  gateWinsMenu,
  NO_PINS,
  pinnedAtMenu,
  pinnedOfferCounts,
  pinnedOfferKey,
  pinsNextOffer,
  type PinnedOptions,
} from "./routePins";

export interface RoutePlan {
  from: string;
  to: ProgramAddress;
  steps: RouteStep[];
  decisions: RouteOverride[];
  conditions: { selected: boolean }[];
  choices: RouteChoice[];
  fallback?: true;
  pins?: string;
}

export interface RouteChoice {
  options: string[];
  selected: number;
  sources?: string[];
}

export type SearchState = SnapshotId;

interface Trail<T> {
  readonly prev: Trail<T> | null;
  readonly items: readonly T[];
  readonly count: number;
  readonly length: number;
}

const extendTrail = <T>(
  prev: Trail<T> | null,
  items: readonly T[],
  count = items.length,
): Trail<T> | null =>
  count === 0
    ? prev
    : { prev, items, count, length: (prev?.length ?? 0) + count };

const trailLength = <T>(trail: Trail<T> | null): number => trail?.length ?? 0;

const lastOfTrail = <T>(trail: Trail<T> | null): T | undefined =>
  trail ? trail.items[trail.count - 1] : undefined;

const flattenTrail = <T>(trail: Trail<T> | null): T[] => {
  const parts: Trail<T>[] = [];
  for (let part = trail; part; part = part.prev) {
    parts.push(part);
  }
  const all: T[] = [];
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i]!;
    for (let j = 0; j < part.count; j += 1) {
      all.push(part.items[j]!);
    }
  }
  return all;
};

export interface SearchNode {
  state: SearchState;
  seq: string;
  steps: Trail<RouteStep> | null;
  decisions: Trail<RouteOverride> | null;
  conditions: Trail<{ selected: boolean }> | null;
  choices: Trail<RouteChoice> | null;
  overrides: RouteOverride[];
  forced: number;
  left: number;
  metPins: readonly string[];
  route: number;
  work: number;
  continued?: true;
}

let lastRoute = 0;
const newRoute = (): number => (lastRoute += 1);

export const faithfulBudget = {
  nodes: 4_096,
  steps: 150_000,
  total: 600_000,
  timeoutMs: 20_000,
};

export const RUN_TURN_STEPS = 16_384;

export const CALL_DEPTH_LIMIT = 5_000;

export const extendSeq = (
  seq: string,
  path: ProgramAddress | string,
): string => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let piece = seq ? 0 : 2; piece < 3; piece += 1) {
    if (piece === 2 && typeof path === "number") {
      const low = path % 4294967296;
      const high = (path - low) / 4294967296;
      h1 = Math.imul(h1 ^ low, 2654435761);
      h2 = Math.imul(h2 ^ low, 1597334677);
      h1 = Math.imul(h1 ^ high, 2654435761);
      h2 = Math.imul(h2 ^ high, 1597334677);
      continue;
    }
    const text = piece === 0 ? seq : piece === 1 ? "|" : (path as string);
    for (let i = 0; i < text.length; i += 1) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return String.fromCharCode(h1 & 0xffff, h1 >>> 16, h2 & 0xffff, h2 >>> 16);
};

export type RouteOverride = ConditionOverride | ChoiceOverride;

export interface RouteStep {
  seq: string;
  address: ProgramAddress;
  decision: number;
  checkpoint?: number;
  spentSteps?: number;
  spentNodes?: number;
  spentWork?: number;
  spentDecided?: number;
}

export interface RouteCharge {
  steps: number;
  nodes: number;
  work: number;
  decided: number;
}

export interface RouteResumePoint {
  state: SearchState;
  steps: RouteStep[];
  decisions: RouteOverride[];
  conditions: { selected: boolean }[];
  choices: RouteChoice[];
  charge?: RouteCharge;
}

export const routeChargeAt = (
  route: RoutePlan,
  at: number,
): RouteCharge | null => {
  const step = route.steps[at];
  if (
    step?.spentSteps == null ||
    step.spentNodes == null ||
    step.spentWork == null ||
    step.spentDecided == null
  ) {
    return null;
  }
  return {
    steps: step.spentSteps,
    nodes: step.spentNodes,
    work: step.spentWork,
    decided: step.spentDecided,
  };
};

export interface ConditionOverride {
  kind: "condition";
  site: ProgramAddress;
  value: boolean;
  departs?: true;
  open?: true;
}

export const firstPinMet = (
  route: RoutePlan,
  pinned: PinnedOptions,
): number => {
  if (pinned.offers.size === 0) {
    return -1;
  }
  const offers = new Map<string, number>();
  let menus = 0;
  for (let i = 0; i < route.decisions.length; i += 1) {
    const decision = route.decisions[i]!;
    if (decision.kind === "choice") {
      const sources = route.choices[menus]?.sources ?? [decision.value];
      menus += 1;
      if (pinnedAtMenu(pinned, sources, offers).length > 0) {
        return i;
      }
      for (const source of sources) {
        offers.set(source, (offers.get(source) ?? 0) + 1);
      }
    } else if (
      pinned.sites.has(decision.site) &&
      pinsNextOffer(
        pinned,
        String(decision.site),
        offers.get(String(decision.site)) ?? 0,
      )
    ) {
      return i;
    }
  }
  return -1;
};

const stepsBefore = (
  route: RoutePlan,
  pinned: PinnedOptions,
  decides: (decision: RouteOverride) => boolean,
): number => {
  const decided = route.decisions.findIndex(decides);
  const met = firstPinMet(route, pinned);
  return stepsBeforeDecision(
    route,
    decided < 0 ? met : met < 0 ? decided : Math.min(decided, met),
  );
};

export const stepsBeforeDeparture = (
  route: RoutePlan,
  pinned: PinnedOptions = NO_PINS,
): number =>
  stepsBefore(route, pinned, (d) => d.kind === "condition" && d.departs === true);

export const stepsBeforePinMet = (
  route: RoutePlan,
  pinned: PinnedOptions,
): number => stepsBeforeDecision(route, firstPinMet(route, pinned));

export const stepsBeforeTargetDecision = (
  route: RoutePlan,
  pinned: PinnedOptions = NO_PINS,
): number => {
  let menus = 0;
  return stepsBefore(route, pinned, (d) =>
    d.kind === "choice"
      ? (route.choices[menus++]?.options.length ?? 2) > 1
      : d.departs === true || d.open === true,
  );
};

const stepsBeforeDecision = (route: RoutePlan, first: number): number => {
  if (first < 0) {
    return route.steps.length;
  }
  let lo = 0;
  let hi = route.steps.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (route.steps[mid]!.decision >= first) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return lo;
};

export interface ChoiceOverride {
  kind: "choice";
  site: ProgramAddress;
  value: string;
}

export interface SearchOptions {
  searchStrategy?: "bfs" | "dfs";

  maxSteps?: number;

  maxNodes?: number;

  searchTimeout?: number;

  stayWithinKnot?: boolean;

  pins?: PinnedOptions;

  callerResetsStory?: boolean;

  resumeFrom?: RouteResumePoint;

  start?: RouteStart;

  levelZeroStore?: LevelZeroStore;

  callDepthLimit?: number;
}

export interface RouteStart {
  readonly key: string;
  readonly enter: (vm: Vm) => void;
}

export interface LevelZeroStore {
  find(key: string): LevelZeroWork | undefined;
  keep(work: LevelZeroWork): void;
}

export interface LevelZeroWork {
  readonly key: string;
  readonly from: string;
  readonly chunks: ReadonlySet<number>;
  readonly moves: ReadonlyMap<number, ReadonlySet<number>>;
  readonly first: number | null;
  readonly ends: ReadonlySet<number>;
  readonly pins: string;
  readonly queue: readonly (SearchNode | (() => SearchNode | null))[];
  readonly snapshots: readonly SnapshotId[];
  readonly pinsMet: readonly string[];
  readonly cut: SearchCutReason | null;
  readonly stepsRemaining: number;
  readonly nodesRemaining: number;
  readonly decided: number;
  readonly spentSteps: number;
  readonly msRemaining: number;
  readonly visited: ReadonlySet<string>;
  readonly nodesExpanded: number;
  readonly forkSitesSkipped: number;
  readonly errors: readonly SearchError[];
  readonly nodeErrored: boolean;
}

interface LevelZeroTrace {
  chunks: Set<number>;
  moves: Map<number, Set<number>>;
  first: number | null;
  ends: Set<number>;
  last: number;
}

const levelZeroKey = (
  from: string,
  options: SearchOptions | undefined,
  maxSteps: number,
  maxNodes: number,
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
    options?.callDepthLimit ?? CALL_DEPTH_LIMIT,
  ]);

const traceStep = (trace: LevelZeroTrace, address: ProgramAddress) => {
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

const RELEASE_BATCH = 64;

export class SearchStates {
  protected readonly _held = new Map<SnapshotId, number>();

  protected readonly _releasing: SnapshotId[] = [];

  constructor(protected readonly _vm: Vm) {}

  protected release(state: SearchState): void {
    this._releasing.push(state);
    if (this._releasing.length >= Math.max(RELEASE_BATCH, this._held.size)) {
      this.flush();
    }
  }

  protected flush(): void {
    for (const state of this._releasing) {
      this._vm.releaseSnapshot(state);
    }
    this._releasing.length = 0;
  }

  fork(): { state: SearchState; key: string } {
    const state = this._vm.capture("delta");
    this._held.set(state, 0);
    return { state, key: this._vm.snapshotDigest(state) ?? String(state) };
  }

  hold(state: SearchState): void {
    const holders = this._held.get(state);
    if (holders !== undefined) {
      this._held.set(state, holders + 1);
    }
  }

  drop(state: SearchState): void {
    const holders = this._held.get(state);
    if (holders === undefined) {
      return;
    }
    if (holders > 1) {
      this._held.set(state, holders - 1);
      return;
    }
    this._held.delete(state);
    this.release(state);
  }

  settle(state: SearchState): void {
    if (this._held.get(state) === 0) {
      this._held.delete(state);
      this.release(state);
    }
  }

  hand(states: Iterable<SearchState>): void {
    for (const state of states) {
      this._held.delete(state);
    }
  }

  restore(state: SearchState): void {
    if (!this._vm.restore(state).ok) {
      throw new Error("A search node's snapshot names a position the program does not hold.");
    }
  }

  releaseAll(): void {
    this.flush();
    for (const state of this._held.keys()) {
      this._vm.releaseSnapshot(state);
    }
    this._held.clear();
  }
}

export const verdictOf = (override: RouteOverride): Verdict =>
  override.kind === "condition"
    ? { kind: "condition", site: override.site, value: override.value }
    : { kind: "choice", site: override.site, choice: Number(override.value) };

export const routeVerdicts = (
  decisions: readonly RouteOverride[],
  fromDecision = 0,
): Verdict[] =>
  (fromDecision > 0 ? decisions.slice(fromDecision) : decisions).map(verdictOf);

export interface SearchRunOptions {
  readonly steps: number;
  readonly limit: number;
  readonly target: ProgramAddress | null;
  readonly within: string | undefined;
  readonly tunnelAtBase: "error" | "end";
  readonly callDepthLimit: number;
}

export const runSearch = (vm: Vm, options: SearchRunOptions): VmRunResult =>
  vm.run({
    steps: Math.min(options.steps, RUN_TURN_STEPS + 1),
    callbackSteps: options.limit,
    callDepth: options.callDepthLimit,
    history: "skip",
    tunnelAtBase: options.tunnelAtBase,
    recordExecuted: true,
    decisions: "pause",
    stopAtBeats: false,
    ...(options.target !== null ? { breakpoints: [options.target] } : {}),
    ...(options.within !== undefined ? { within: options.within } : {}),
  });

export const overranBy = (run: VmRunResult, limit: number): boolean =>
  run.steps > limit;

export const searchedAddresses = (
  run: VmRunResult,
  limit: number,
  overran: boolean,
): readonly ProgramAddress[] =>
  overran ? run.executed.slice(0, limit) : run.executed;

export const searchedSteps = (
  run: VmRunResult,
  limit: number,
  overran: boolean,
): number => (overran ? limit + 1 : run.steps);

export const searchErrorsOf = (
  run: VmRunResult,
  overran: boolean,
): readonly Diagnostic[] => {
  const ended = run.stop.kind === "ended" && run.stop.ending === "error";
  const diagnostics =
    overran && ended ? run.diagnostics.slice(0, -1) : run.diagnostics;
  return diagnostics.filter((diagnostic) => diagnostic.severity === "error");
};

export const searchWithin = (
  from: string,
  options: SearchOptions | undefined,
): string | undefined =>
  options?.stayWithinKnot !== false ? from.split(".")[0] || undefined : undefined;

export const noteSearchError = (
  raised: Set<string>,
  diagnostic: Diagnostic,
): void => {
  const error: SearchError = {
    message: diagnostic.message,
    address: diagnostic.address,
  };
  const key = `${error.address} ${error.message}`;
  if (!raised.has(key)) {
    raised.add(key);
    lastSearchStats.errors.push(error);
  }
};

export interface RunResult {
  hitTarget: boolean;
  steps: RouteStep[];
  branches: SearchNode[];
  decisions: RouteOverride[];
  conditions: { selected: boolean }[];
  choices: RouteChoice[];
  terminal: boolean;
  metPins?: readonly string[];
  left: number;
}

export const DEFAULT_MAX_STEPS = 2_000_000;

export const DEFAULT_MAX_NODES = 100_000;

export const DEFAULT_SEARCH_TIMEOUT = 30_000;

export type SearchCutReason = "max-steps" | "max-nodes" | "timeout";

export type SearchEndReason =
  | "found"
  | SearchCutReason
  | "errored"
  | "exhausted";

interface SearchBudget {
  stepsRemaining: number;
  nodesRemaining: number;
  maxSteps: number;
  maxNodes: number;
  deadlineTime: number;
  cut: SearchCutReason | null;
  visited: Set<string>;
  decided: number;
  trace?: LevelZeroTrace;
}

const stepBudgetExhausted = (budget: SearchBudget): boolean => {
  if (
    budget.stepsRemaining <= 0 ||
    budget.decided >= faithfulBudget.total
  ) {
    budget.cut ??= "max-steps";
    return true;
  }
  if (now() >= budget.deadlineTime) {
    budget.cut ??= "timeout";
    return true;
  }
  return false;
};

const spentSteps = (budget: SearchBudget): number =>
  budget.maxSteps - budget.stepsRemaining;

const spentNodes = (budget: SearchBudget): number =>
  budget.maxNodes - budget.nodesRemaining;

type QueueEntry = SearchNode | (() => SearchNode | null);

interface NotTaken {
  site: ProgramAddress;
  route: number;
  state: SearchState;
  node: () => SearchNode;
}

const notTakenKey = (notTaken: NotTaken): string =>
  `${notTaken.route}|${notTaken.site}`;

interface Level {
  index: number;
  notTaken: Map<string, NotTaken>;
}

const newLevel = (index: number): Level => ({
  index,
  notTaken: new Map(),
});

interface Candidate {
  plan: RoutePlan;
  left: number;
  forced: number;
  met: readonly string[];
}

const nextLevelQueue = (level: Level): QueueEntry[] =>
  [...level.notTaken.values()].reverse().map((notTaken) => notTaken.node);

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

const compareRoutes = (a: RoutePlan, b: RoutePlan): number =>
  a.choices.length - b.choices.length ||
  firstDifference(a.decisions, a.choices, b.decisions, b.choices) ||
  a.decisions.length - b.decisions.length;

const beatenBy = (node: SearchNode, best: RoutePlan): boolean => {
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

const searchBudgetExhausted = (budget: SearchBudget): boolean => {
  if (budget.nodesRemaining <= 0) {
    budget.cut ??= "max-nodes";
    return true;
  }
  return stepBudgetExhausted(budget);
};

const claimForkSite = (
  budget: SearchBudget,
  site: ProgramAddress,
  stateKey: string,
): boolean => {
  const key = `${site}|${stateKey}`;
  if (budget.visited.has(key)) {
    lastSearchStats.forkSitesSkipped += 1;
    return false;
  }
  budget.visited.add(key);
  return true;
};

export const lastSearchStats: {
  nodesExpanded: number;
  stepsUsed: number;
  forkSitesSkipped: number;
  exhaustedBudget: boolean;
  endReason: SearchEndReason;
  errors: SearchError[];
} = {
  nodesExpanded: 0,
  stepsUsed: 0,
  forkSitesSkipped: 0,
  exhaustedBudget: false,
  endReason: "exhausted",
  errors: [],
};

export const resetSearchStats = (): void => {
  lastSearchStats.nodesExpanded = 0;
  lastSearchStats.stepsUsed = 0;
  lastSearchStats.forkSitesSkipped = 0;
  lastSearchStats.exhaustedBudget = false;
  lastSearchStats.endReason = "exhausted";
  lastSearchStats.errors = [];
};

export interface SearchError {
  message: string;
  address: ProgramAddress | null;
}

export const followsNaturally = (
  root: ProgramRoot,
  pinned: PinnedOptions,
  site: ProgramAddress,
): boolean =>
  !pinned.sites.has(site) && root.functionAt(site);

interface FaithfulSearch {
  readonly vm: Vm;
  readonly root: ProgramRoot;
  readonly states: SearchStates;
  readonly budget: SearchBudget;
  readonly target: ProgramAddress | null;
  readonly within: string | undefined;
  readonly tunnelAtBase: "error" | "end";
  readonly callDepthLimit: number;
  readonly raisedErrors: Set<string>;
}

const planRouteFaithful = (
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
  const maxSteps = options?.maxSteps ?? DEFAULT_MAX_STEPS;
  const maxNodes = Math.min(
    options?.maxNodes ?? DEFAULT_MAX_NODES,
    faithfulBudget.nodes,
  );
  const charge = options?.resumeFrom?.charge;
  const prefixSteps = charge ? Math.max(0, charge.steps - 1) : 0;
  const prefixNodes = charge ? Math.max(0, charge.nodes - 1) : 0;
  const budget: SearchBudget = {
    stepsRemaining: maxSteps - prefixSteps,
    nodesRemaining: maxNodes - prefixNodes,
    maxSteps,
    maxNodes,
    deadlineTime: startTime + Math.min(searchTimeout, faithfulBudget.timeoutMs),
    cut: null,
    visited: new Set(),
    decided: charge?.decided ?? 0,
  };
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

  let routePlan: RoutePlan | null = null;
  let nodeErrored = reuse?.nodeErrored ?? false;
  const startingSteps = budget.stepsRemaining;

  const states = new SearchStates(vm);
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

  try {
    const start = reuse
      ? null
      : options?.resumeFrom
        ? makeResumeNode(options.resumeFrom)
        : makeStartNode(vm, states, from, options?.start);

    let level = newLevel(0);
    const levelZero = level;
    let queue: (QueueEntry | undefined)[] = start ? [start] : [];
    let head = 0;
    const pinsMet = new Set<string>(reuse?.pinsMet);
    const meetPin = (key: string, left: number) => {
      if (left === 0) {
        pinsMet.add(key);
      }
    };
    const pinKeys = [...pinned.offers].flatMap(([source, offers]) =>
      [...offers].map((offer) => pinnedOfferKey(source, offer)),
    );
    const missed = (c: Candidate): number =>
      [...pinsMet].filter((key) => !c.met.includes(key)).length;
    const full = (c: Candidate): boolean => c.left === 0 && missed(c) === 0;
    const complete = (c: Candidate): boolean =>
      c.left === 0 && pinKeys.every((key) => c.met.includes(key));
    const prunes = (c: Candidate, node: SearchNode): boolean =>
      complete(c)
        ? node.left > 0 || beatenBy(node, c.plan)
        : node.left > 0 &&
          (c.left === 0
            ? node.forced >= c.forced
            : c.left < node.left ||
              (c.left === node.left && c.forced < node.forced));
    const fewest = (list: Candidate[]): Candidate | null =>
      list.reduce<Candidate | null>(
        (min, c) =>
          !min ||
          (c.forced - min.forced || compareRoutes(c.plan, min.plan)) < 0
            ? c
            : min,
        null,
      );
    const pick = (list: Candidate[]): Candidate | null => {
      const followed = list.filter(full);
      if (followed.length > 0) {
        return fewest(followed);
      }
      const held = fewest(list.filter((c) => c.left === 0));
      const departed = list.filter((c) => c.left > 0);
      const tier = Math.min(...departed.map((c) => c.left));
      const first = fewest(departed.filter((c) => c.left === tier));
      return held && (!first || held.forced <= first.forced) ? held : first;
    };
    let stopped = false;
    if (reuse) {
      budget.stepsRemaining = reuse.stepsRemaining;
      budget.nodesRemaining = reuse.nodesRemaining;
      budget.decided = reuse.decided;
      budget.deadlineTime = now() + reuse.msRemaining;
      budget.visited = new Set(reuse.visited);
      budget.cut = reuse.cut;
      lastSearchStats.nodesExpanded = reuse.nodesExpanded;
      lastSearchStats.forkSitesSkipped = reuse.forkSitesSkipped;
      lastSearchStats.errors = [...reuse.errors];
      stopped = reuse.cut !== null;
      if (!stopped) {
        level = newLevel(1);
        queue = [...reuse.queue];
      }
    }
    const joining = new Map<string, { visit: number; notTaken: NotTaken }>();
    let visits = 0;
    const defer = (forced: number, notTaken: NotTaken) => {
      const key = notTakenKey(notTaken);
      if (forced > level.index) {
        const replaced = level.notTaken.get(key);
        if (replaced) {
          states.drop(replaced.state);
        }
        level.notTaken.delete(key);
        level.notTaken.set(key, notTaken);
        return;
      }
      const visit = ++visits;
      const superseded = joining.get(key);
      if (superseded) {
        states.drop(superseded.notTaken.state);
      }
      joining.set(key, { visit, notTaken });
      queue.push(() => {
        const latest = joining.get(key);
        return latest?.visit === visit ? latest.notTaken.node() : null;
      });
    };
    let found: Candidate[] = [];
    const candidates: Candidate[] = [];
    let unaware: Candidate[] = [];
    let pinAware = false;
    let tier = 0;
    const waiting = new Map<number, SearchNode[]>();
    while (!stopped) {
      while (head < queue.length) {
        if (searchBudgetExhausted(budget)) {
          break;
        }

        let entry: QueueEntry | undefined;
        if (isBfs) {
          entry = queue[head];
          queue[head] = undefined;
          head += 1;
        } else {
          entry = queue.pop();
        }
        const node = typeof entry === "function" ? entry() : entry;
        if (!node) {
          continue;
        }
        if (
          candidates.some((c) =>
            pinAware ? prunes(c, node) : beatenBy(node, c.plan),
          )
        ) {
          states.drop(node.state);
          continue;
        }
        if (pinAware && node.left > tier) {
          const bucket = waiting.get(node.left);
          if (bucket) {
            bucket.push(node);
          } else {
            waiting.set(node.left, [node]);
          }
          continue;
        }
        budget.nodesRemaining -= 1;
        lastSearchStats.nodesExpanded += 1;
        try {
          const result = runUntilDecisionOrBranch(
            search,
            node,
            level,
            defer,
            pinned,
            meetPin,
          );

          if (result.hitTarget) {
            const candidate: Candidate = {
              plan: {
                from,
                to,
                steps: result.steps,
                decisions: result.decisions,
                conditions: result.conditions,
                choices: result.choices,
              },
              left: result.left,
              forced: node.forced,
              met: result.metPins ?? [],
            };
            found.push(candidate);
            candidates.push(candidate);
            continue;
          }

          for (const b of result.branches) {
            queue.push(b);
          }
        } catch {
          nodeErrored = true;
        }
      }
      if (!budget.cut && waiting.size > 0) {
        tier = Math.min(...waiting.keys());
        queue = waiting.get(tier)!;
        waiting.delete(tier);
        head = 0;
        continue;
      }
      tier = 0;
      waiting.clear();
      if (!pinAware && candidates.length > 0) {
        const followed = fewest(candidates.filter(full));
        if (followed) {
          routePlan = followed.plan;
          break;
        }
        pinAware = true;
        budget.cut = null;
        budget.stepsRemaining = maxSteps - prefixSteps;
        budget.nodesRemaining = maxNodes - prefixNodes;
        budget.decided = charge?.decided ?? 0;
        budget.deadlineTime =
          now() + Math.min(searchTimeout, faithfulBudget.timeoutMs);
        budget.visited = new Set();
        budget.trace = undefined;
        pinsMet.clear();
        joining.clear();
        unaware = candidates.splice(0);
        found = [];
        level = newLevel(0);
        queue = [
          options?.resumeFrom
            ? makeResumeNode(options.resumeFrom)
            : makeStartNode(vm, states, from, options?.start),
        ];
        head = 0;
        continue;
      }
      if (found.some(full) || (budget.cut && candidates.length > 0)) {
        routePlan = pick(candidates)!.plan;
        break;
      }
      const next = budget.cut ? [] : nextLevelQueue(level);
      if (store && budget.trace && level === levelZero && !found.length) {
        const trace = budget.trace;
        budget.trace = undefined;
        const snapshots = budget.cut
          ? []
          : [...level.notTaken.values()].map((notTaken) => notTaken.state);
        states.hand(snapshots);
        store.keep({
          key,
          from,
          chunks: trace.chunks,
          moves: trace.moves,
          first: trace.first,
          ends: trace.ends,
          pins: pinned.key,
          queue: [...next],
          snapshots,
          pinsMet: [...pinsMet],
          cut: budget.cut,
          stepsRemaining: budget.stepsRemaining,
          nodesRemaining: budget.nodesRemaining,
          decided: budget.decided,
          spentSteps: spentSteps(budget),
          msRemaining: budget.deadlineTime - now(),
          visited: new Set(budget.visited),
          nodesExpanded: lastSearchStats.nodesExpanded,
          forkSitesSkipped: lastSearchStats.forkSitesSkipped,
          errors: [...lastSearchStats.errors],
          nodeErrored,
        });
      }
      if (budget.cut || !next.length) {
        break;
      }
      level = newLevel(level.index + 1);
      queue = next;
      head = 0;
      found = [];
    }
    routePlan ??= pick(candidates)?.plan ?? pick(unaware)?.plan ?? null;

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

export const planRoute = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  const route = searchRoute(vm, root, from, to, options);
  const pins = options?.pins?.key;
  return route && pins ? { ...route, pins } : route;
};

const searchRoute = (
  vm: Vm,
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  if (to === TOP_LEVEL_START) {
    resetSearchStats();
    vm.setDecisions([]);
    if (!vm.standing().untouched) {
      vm.reset();
    }
    return null;
  }
  if (options?.resumeFrom && !options.resumeFrom.charge) {
    const route = planRouteFallback(vm, root, from, to, options);
    return route ? { ...route, fallback: true } : null;
  }
  const faithful = planRouteFaithful(vm, root, from, to, options);
  if (faithful || options?.resumeFrom) {
    return faithful;
  }
  const route = planRouteFallback(vm, root, from, to, options);
  return route ? { ...route, fallback: true } : null;
};

const runUntilDecisionOrBranch = (
  search: FaithfulSearch,
  node: SearchNode,
  level: Level,
  defer: (forced: number, notTaken: NotTaken) => void,
  pinned: PinnedOptions,
  meetPin: (key: string, left: number) => void,
): RunResult => {
  const { vm, states, budget, target } = search;
  states.restore(node.state);
  states.drop(node.state);
  vm.setDecisions(node.overrides.map(verdictOf));

  const handed: RouteOverride[] = [...node.overrides];
  const pendingVerdicts = (): RouteOverride[] =>
    handed.slice(vm.decisionCursors().taken);
  let awaitingChoice = node.overrides.some((o) => o.kind === "choice");

  const runDecisions: RouteOverride[] = [];
  const runConditions: { selected: boolean }[] = [];
  const decisionCount = () => trailLength(node.decisions) + runDecisions.length;

  const branches: SearchNode[] = [];
  let hitTarget = false;
  let terminal = false;

  let seq = node.seq;
  const stepsEncountered: RouteStep[] = [];

  let work = node.work;
  const charge = (steps: number) => {
    budget.stepsRemaining -= steps;
    if (work >= 0) {
      work += steps;
      budget.decided += steps;
    }
  };
  const decide = () => {
    if (work < 0) {
      work = 0;
      turnEnd = RUN_TURN_STEPS;
    }
  };

  type Mark = {
    steps: number;
    decisions: number;
    conditions: number;
    work: number;
  };
  const mark = (): Mark => ({
    steps: stepsEncountered.length,
    decisions: runDecisions.length,
    conditions: runConditions.length,
    work,
  });

  let metPins = node.metPins;
  let left = node.left;

  const nodeAt = (
    state: SearchState,
    at: Mark,
    overrides: RouteOverride[],
    add?: RouteOverride,
    choice?: RouteChoice,
    leftAt = left,
    met = metPins,
  ): SearchNode => {
    let decisions = extendTrail(node.decisions, runDecisions, at.decisions);
    let conditions = extendTrail(node.conditions, runConditions, at.conditions);
    let choices = node.choices;
    if (add) {
      decisions = extendTrail(decisions, [add]);
      if (add.kind === "condition") {
        conditions = extendTrail(conditions, [{ selected: add.value }]);
      }
    }
    if (choice) {
      choices = extendTrail(choices, [choice]);
    }
    states.hold(state);
    return {
      state,
      seq: stepsEncountered[at.steps - 1]?.seq ?? node.seq,
      steps: extendTrail(node.steps, stepsEncountered, at.steps),
      decisions,
      conditions,
      choices,
      overrides,
      forced: node.forced + (add?.kind === "condition" && add.departs ? 1 : 0),
      left: leftAt,
      metPins: met,
      route: add ? newRoute() : node.route,
      work: add?.kind === "condition" && add.departs ? 0 : at.work,
    };
  };
  let putBack: RouteStep | undefined;
  if (budget.trace) {
    budget.trace.last = -1;
  }
  let turnEnd =
    work < 0
      ? Infinity
      : (Math.floor(work / RUN_TURN_STEPS) + 1) * RUN_TURN_STEPS;

  const passed = (previous: ProgramAddress | undefined): boolean => {
    charge(1);
    if (previous !== undefined) {
      if (budget.trace) {
        traceStep(budget.trace, previous);
      }
      const last = stepsEncountered.at(-1) ?? lastOfTrail(node.steps);
      if (previous !== last?.address) {
        seq = extendSeq(seq, previous);
        const again = putBack?.address === previous ? putBack : undefined;
        stepsEncountered.push(
          level.index === 0
            ? {
                decision: decisionCount() - 1,
                address: previous,
                seq,
                spentSteps: again?.spentSteps ?? spentSteps(budget),
                spentNodes: again?.spentNodes ?? spentNodes(budget),
                spentWork: again?.spentWork ?? work,
                spentDecided: again?.spentDecided ?? budget.decided,
              }
            : { decision: decisionCount() - 1, address: previous, seq },
        );
      }
      putBack = undefined;
    }
    return previous !== undefined && previous === target;
  };

  let standingPassed = !node.continued;
  while (true) {
    if (stepBudgetExhausted(budget) || work >= faithfulBudget.steps) {
      terminal = true;
      break;
    }
    if (work >= turnEnd) {
      const fork = states.fork();
      const sliced = nodeAt(fork.state, mark(), pendingVerdicts());
      branches.push(standingPassed ? sliced : { ...sliced, continued: true });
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

    const limit = Math.max(
      0,
      work < 0
        ? budget.stepsRemaining
        : Math.min(
            budget.stepsRemaining,
            faithfulBudget.steps - work,
            faithfulBudget.total - budget.decided,
          ),
    );
    const run = runSearch(vm, {
      steps: Math.min(limit, Math.max(1, turnEnd - work)) + 1,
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
    charge(Math.max(0, searchedSteps(run, limit, overran) - addresses.length));
    if (overran) {
      stepBudgetExhausted(budget);
      terminal = true;
      break;
    }
    const stop: Stop = run.stop;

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
      decide();
      const fork = states.fork();
      const forkState = fork.state;
      if (!claimForkSite(budget, site, fork.key)) {
        states.settle(forkState);
        terminal = true;
        break;
      }
      const options = stop.choices.map((c) => plainText(c.parts));
      const sources = stop.choices.map((c) => String(c.address));
      const at = mark();
      const forkChoice = (selected: number, leftAt = left, met = metPins) => {
        const ov: ChoiceOverride = {
          kind: "choice",
          site,
          value: sources[selected]!,
        };
        return nodeAt(
          forkState,
          at,
          [ov],
          ov,
          { options, selected, sources },
          leftAt,
          met,
        );
      };
      const counts =
        pinned.offers.size > 0
          ? pinnedOfferCounts(flattenTrail(node.choices), pinned)
          : null;
      const pinnedHere = counts ? pinnedAtMenu(pinned, sources, counts) : [];
      if (pinnedHere.length > 0) {
        const taken = pinnedHere[0]!;
        const source = sources[taken]!;
        const meeting = pinnedOfferKey(source, (counts!.get(source) ?? 0) + 1);
        meetPin(meeting, left);
        const met = [...metPins, meeting];
        for (let i = 0; i < sources.length; i++) {
          branches.push(forkChoice(i, i === taken ? left : left + 1, met));
        }
        break;
      }
      for (let i = 0; i < sources.length; i++) {
        branches.push(forkChoice(i));
      }
      states.settle(forkState);
      break;
    }

    if (stop.kind === "ended") {
      if (budget.trace && budget.trace.last >= 0) {
        budget.trace.ends.add(budget.trace.last);
      }
      terminal = true;
      break;
    }

    if (stop.kind === "left" || stop.kind === "depthLimit") {
      terminal = true;
      break;
    }

    if (stop.kind === "decision") {
      decide();
      const site = stop.site;
      const natural = stop.value;
      putBack = stepsEncountered.pop();
      seq = stepsEncountered.at(-1)?.seq ?? node.seq;

      if (natural !== null && followsNaturally(search.root, pinned, site)) {
        const ov: ConditionOverride = { kind: "condition", site, value: natural };
        runDecisions.push(ov);
        runConditions.push({ selected: natural });
        handed.push(ov);
        vm.extendDecisions([verdictOf(ov)]);
        standingPassed = true;
        continue;
      }

      const fork = states.fork();
      if (!claimForkSite(budget, site, fork.key)) {
        states.settle(fork.state);
        terminal = true;
        break;
      }

      let gate: string | null = null;
      if (pinned.sites.has(site)) {
        const counts = pinnedOfferCounts(flattenTrail(node.choices), pinned);
        const count = counts.get(String(site)) ?? 0;
        if (
          pinsNextOffer(pinned, String(site), count) &&
          gateWinsMenu(pinned, stop.raised.map(String), counts)
        ) {
          gate = pinnedOfferKey(String(site), count + 1);
          meetPin(gate, left);
        }
      }
      const gateMet = gate ? [...metPins, gate] : metPins;
      if (natural !== null) {
        const at = mark();
        const other: ConditionOverride = {
          kind: "condition",
          site,
          value: !natural,
          departs: true,
        };
        const otherLeft = gate && natural ? left + 1 : left;
        states.hold(fork.state);
        defer(node.forced + 1, {
          site,
          route: node.route,
          state: fork.state,
          node: () => {
            const deferred = nodeAt(fork.state, at, [other], other, undefined, otherLeft, gateMet);
            states.drop(fork.state);
            return deferred;
          },
        });
        const ov: ConditionOverride = {
          kind: "condition",
          site,
          value: natural,
        };
        runDecisions.push(ov);
        runConditions.push({ selected: natural });
        handed.push(ov);
        vm.extendDecisions([verdictOf(ov)]);
        metPins = gateMet;
        if (gate && !natural) {
          left += 1;
        }
        standingPassed = true;
        continue;
      }

      const at = mark();
      for (const value of [true, false]) {
        const ov: ConditionOverride = { kind: "condition", site, value, open: true };
        branches.push(
          nodeAt(fork.state, at, [ov], ov, undefined, gate && !value ? left + 1 : left, gateMet),
        );
      }
      states.settle(fork.state);
      break;
    }
  }

  const route = (all: Mark) => ({
    steps: flattenTrail(extendTrail(node.steps, stepsEncountered, all.steps)),
    decisions: flattenTrail(
      extendTrail(node.decisions, runDecisions, all.decisions),
    ),
    conditions: flattenTrail(
      extendTrail(node.conditions, runConditions, all.conditions),
    ),
    choices: flattenTrail(node.choices),
  });
  return {
    hitTarget,
    branches,
    ...(hitTarget
      ? route(mark())
      : { steps: [], decisions: [], conditions: [], choices: [] }),
    terminal,
    metPins,
    left,
  };
};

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
    metPins: [],
    route: newRoute(),
    work: -1,
  };
};

export const enterStart = (vm: Vm, from: string, start?: RouteStart): void => {
  if (start) {
    start.enter(vm);
    return;
  }
  if (!vm.standing().untouched) {
    vm.reset();
  }
  if (from !== START_FLOW_NAME) {
    const started = vm.start({ kind: "flow", name: from });
    if (!started.ok) {
      throw new Error(`Path not found: '${from}'`);
    }
  }
};

const makeResumeNode = (resumeFrom: RouteResumePoint): SearchNode => {
  return {
    state: resumeFrom.state,
    seq: resumeFrom.steps.at(-1)?.seq ?? "",
    steps: extendTrail(null, resumeFrom.steps),
    decisions: extendTrail(null, resumeFrom.decisions),
    conditions: extendTrail(null, resumeFrom.conditions),
    choices: extendTrail(null, resumeFrom.choices),
    overrides: [],
    forced: 0,
    left: 0,
    metPins: [],
    route: newRoute(),
    work:
      resumeFrom.charge === undefined || resumeFrom.charge.work < 0
        ? -1
        : Math.max(0, resumeFrom.charge.work - 1),
  };
};

const now = () =>
  typeof performance !== "undefined" && performance.now
    ? performance.now()
    : Date.now();

export type RunAhead =
  | { kind: "beat" }
  | { kind: "fin" | "out"; at: number | null }
  | { kind: "error"; message: string | null; at: number | null }
  | { kind: "unknown" };

export interface RunAheadOptions {
  readonly maxSteps?: number;
  readonly callDepthLimit?: number;
  readonly tunnelAtBase?: "error" | "end";
}

export const showsBeatAhead = (vm: Vm, options?: RunAheadOptions): boolean =>
  runAhead(vm, options).kind === "beat";

export const callDepthExceededMessage = (limit: number): string =>
  `Calls nested more than ${limit} deep: stack overflow, possible infinite recursion`;

export const runAhead = (vm: Vm, options: RunAheadOptions = {}): RunAhead => {
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  let spent = 0;
  let firstError: Diagnostic | null = null;
  const failed = (): RunAhead | null =>
    firstError
      ? { kind: "error", message: firstError.message, at: firstError.address }
      : null;
  const shows = (beat: Beat | null): boolean =>
    beat !== null && (beat.parts.length > 0 || beat.display.length > 0);
  for (;;) {
    if (spent >= maxSteps) {
      return { kind: "unknown" };
    }
    const allowed = maxSteps - spent;
    const run = vm.run({
      steps: allowed,
      callbackSteps: allowed,
      history: "skip",
      tunnelAtBase: options.tunnelAtBase ?? "error",
      ...(options.callDepthLimit !== undefined
        ? { callDepth: options.callDepthLimit }
        : {}),
    });
    spent += run.steps;
    if (overranBy(run, allowed)) {
      return { kind: "unknown" };
    }
    firstError ??= run.diagnostics.find((d) => d.severity === "error") ?? null;
    const stop = run.stop;
    if (stop.kind === "beat") {
      if (shows(stop.beat)) {
        return { kind: "beat" };
      }
      const stopped = failed();
      if (stopped) {
        return stopped;
      }
      continue;
    }
    if (stop.kind === "choices" || stop.kind === "chose") {
      return { kind: "beat" };
    }
    if (stop.kind === "depthLimit") {
      return (
        failed() ?? {
          kind: "error",
          message: callDepthExceededMessage(options.callDepthLimit!),
          at: run.standing.previous,
        }
      );
    }
    if (stop.kind === "ended") {
      if (shows(stop.last)) {
        return { kind: "beat" };
      }
      if (stop.ending === "error") {
        return failed() ?? { kind: "error", message: null, at: null };
      }
      const at = stop.address ?? run.standing.previous;
      return { kind: stop.ending ?? "out", at };
    }
    const stopped = failed();
    if (stopped) {
      return stopped;
    }
  }
};
