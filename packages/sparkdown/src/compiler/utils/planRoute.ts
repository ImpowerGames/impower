import type { Simulator,SimulatorSnapshot } from "../../runtime/Simulator";
import { ErrorType } from "../../runtime/Error";
import type { ProgramStory as Story } from "../../program/ProgramStory";
import { StepLimitExceeded } from "../../runtime/StoryException";
import { imageDigest, type ProgramImage } from "../../program/ProgramImages";
import type { ProgramRoot, SequenceRow } from "../../program/ProgramRoot";
import { chunkOfAddress } from "../../program/ProgramChunk";
import { TOP_LEVEL_START, type ProgramAddress } from "../types/ProgramAddress";
import { START_FLOW_NAME } from "../../program/ProgramSymbols";
import { planRouteFallback } from "./planRouteFallback";
import { startStoryAt } from "../../program/startingValues";
import {
  startSettingKey,
  type StartSetting,
} from "../../program/startingValueLiterals";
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

export type SearchState = string | ProgramImage;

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

  functions?: string[];

  pins?: PinnedOptions;

  callerResetsStory?: boolean;

  resumeFrom?: RouteResumePoint;

  start?: StartSetting;

  stateImages?: boolean;

  levelZeroStore?: LevelZeroStore;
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
    options?.functions ?? [],
    options?.stateImages !== false,
    maxSteps,
    maxNodes,
    faithfulBudget.steps,
    faithfulBudget.total,
    startSettingKey(options?.start),
    options?.pins?.key ?? "",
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

export interface StoryPositions {
  previous(): ProgramAddress | undefined;
  knot(): string | undefined;
  stackHolds(knot: string | undefined): boolean;
  errorAddress(
    raised: { path?: string | null; address?: number } | null | undefined,
  ): ProgramAddress | null;
}

const chunkScenes = new WeakMap<
  ProgramRoot,
  Map<number, string | undefined>
>();

const sceneOfAddress = (
  root: ProgramRoot,
  address: number,
): string | undefined => {
  if (address < 0) {
    return undefined;
  }
  let scenes = chunkScenes.get(root);
  if (!scenes) {
    scenes = new Map();
    chunkScenes.set(root, scenes);
  }
  const id = chunkOfAddress(address);
  if (!scenes.has(id)) {
    scenes.set(id, root.sceneAt(address));
  }
  return scenes.get(id);
};

export const storyPositions = (story: Story): StoryPositions => {
  let lastSequence: SequenceRow | null = null;
  let lastScene: string | undefined;
  return {
    previous: () => {
      const address = story.previousAddress;
      return address >= 0 ? address : (story.endedAt ?? undefined);
    },
    knot: () => {
      const sequence = story.state.position?.sequence ?? null;
      if (!sequence) {
        return undefined;
      }
      if (sequence !== lastSequence) {
        lastSequence = sequence;
        lastScene = story.root.sceneOf(sequence);
      }
      return lastScene;
    },
    stackHolds: (knot) =>
      story
        .stackAddresses()
        .some((address) => sceneOfAddress(story.root, address) === knot),
    errorAddress: (raised) => {
      if (raised?.address !== undefined) {
        return raised.address;
      }
      const address = story.previousAddress;
      return address >= 0 ? address : null;
    },
  };
};

interface StatePort {
  fork(): { state: SearchState; key: string };
  restore(state: SearchState): void;
}

const statePort = (story: Story, images: boolean): StatePort => {
  if (images) {
    const program = story;
    return {
      fork: () => {
        const image = program.capture();
        return { state: image, key: imageDigest(image) };
      },
      restore: (state) => {
        if (typeof state === "string") {
          story.state.LoadJson(state);
        } else if (!program.restore(state)) {
          throw new Error("A search node's image names a position the program does not hold.");
        }
      },
    };
  }
  return {
    fork: () => {
      const json = story.state.toJson();
      return { state: json, key: extendSeq("", json) };
    },
    restore: (state) => story.state.LoadJson(state as string),
  };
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

export interface SearchError {
  message: string;
  address: ProgramAddress | null;
}

const planRouteFaithful = (
  story: Story,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  lastSearchStats.nodesExpanded = 0;
  lastSearchStats.stepsUsed = 0;
  lastSearchStats.forkSitesSkipped = 0;
  lastSearchStats.exhaustedBudget = false;
  lastSearchStats.endReason = "exhausted";
  lastSearchStats.errors = [];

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
  const fromKnotName = from.split(".")[0] || undefined;
  const positions = storyPositions(story);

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

  const port = statePort(story, options?.stateImages !== false);
  const prevOnError = story.onError;
  const prevOnExecute = story.onExecute;
  const prevOnMakeChoice = story.onMakeChoice;
  const prevOnEvaluateCondition = story.onEvaluateCondition;
  const beatImages = story as unknown as { keepBeatImages?: boolean };
  const prevKeepBeatImages = beatImages.keepBeatImages;
  if (prevKeepBeatImages !== undefined) {
    beatImages.keepBeatImages = false;
  }

  try {
    story.endsTunnelAtBase = story.startsAwayFromStoryStart(from);
    const start = reuse
      ? null
      : options?.resumeFrom
        ? makeResumeNode(options.resumeFrom)
        : makeStartNode(story, from, port, options?.start);

    const raisedErrors = new Set<string>(
      reuse?.errors.map((e) => `${e.address} ${e.message}`),
    );
    story.onError = (message, type, _source, raised) => {
      if (type !== ErrorType.Error) {
        return;
      }
      const error: SearchError = {
        message: raised?.message ?? message,
        address: positions.errorAddress(raised),
      };
      const key = `${error.address} ${error.message}`;
      if (!raisedErrors.has(key)) {
        raisedErrors.add(key);
        lastSearchStats.errors.push(error);
      }
    };
    story.onExecute = null;
    story.onMakeChoice = NOOP;
    story.onEvaluateCondition = NOOP;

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
        level.notTaken.delete(key);
        level.notTaken.set(key, notTaken);
        return;
      }
      const visit = ++visits;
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
        if (
          !node ||
          candidates.some((c) =>
            pinAware ? prunes(c, node) : beatenBy(node, c.plan),
          )
        ) {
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
            story,
            port,
            node,
            positions,
            fromKnotName,
            to,
            options?.stayWithinKnot !== false,
            options?.functions || [],
            budget,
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
            : makeStartNode(story, from, port, options?.start),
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
        store.keep({
          key,
          from,
          chunks: trace.chunks,
          moves: trace.moves,
          first: trace.first,
          ends: trace.ends,
          pins: pinned.key,
          queue: [...next],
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
      if (!routePlan || !options?.callerResetsStory) {
        resetStory(story);
      } else {
        story.CancelAsyncContinue();
      }
    } finally {
      story.onError = prevOnError;
      story.onExecute = prevOnExecute;
      story.onMakeChoice = prevOnMakeChoice;
      story.onEvaluateCondition = prevOnEvaluateCondition;
      if (prevKeepBeatImages !== undefined) {
        beatImages.keepBeatImages = prevKeepBeatImages;
      }
    }
  }

  return routePlan;
};

export const planRoute = (
  story: Story,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  const route = searchRoute(story, from, to, options);
  const pins = options?.pins?.key;
  return route && pins ? { ...route, pins } : route;
};

const searchRoute = (
  story: Story,
  from: string,
  to: ProgramAddress,
  options?: SearchOptions,
): RoutePlan | null => {
  if (options?.resumeFrom && !options.resumeFrom.charge) {
    const route = planRouteFallback(story, from, to, options);
    return route ? { ...route, fallback: true } : null;
  }
  const faithful = planRouteFaithful(story, from, to, options);
  if (faithful || options?.resumeFrom) {
    return faithful;
  }
  const route = planRouteFallback(story, from, to, options);
  return route ? { ...route, fallback: true } : null;
};

const runUntilDecisionOrBranch = (
  story: Story,
  port: StatePort,
  node: SearchNode,
  positions: StoryPositions,
  fromKnotName: string | undefined,
  target: ProgramAddress | null,
  stayWithinKnot: boolean,
  functions: string[],
  budget: SearchBudget,
  level: Level,
  defer: (forced: number, notTaken: NotTaken) => void,
  pinned: PinnedOptions,
  meetPin: (key: string, left: number) => void,
): RunResult => {
  port.restore(node.state);
  story.state.ResetErrors();
  story.endedAt = null;

  const prevPauseBeforeEvaluatingConditions =
    story.pauseBeforeEvaluatingConditions;
  const prevSimulator = story.simulator;

  const simulator = buildRouteSimulator(node.overrides);
  story.simulator = simulator;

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
  let pending = node.overrides;
  let putBack: RouteStep | undefined;
  if (budget.trace) {
    budget.trace.last = -1;
  }
  let turnEnd =
    work < 0
      ? Infinity
      : (Math.floor(work / RUN_TURN_STEPS) + 1) * RUN_TURN_STEPS;

  try {
    while (true) {
      if (stepBudgetExhausted(budget) || work >= faithfulBudget.steps) {
        terminal = true;
        break;
      }
      if (work >= turnEnd) {
        branches.push(nodeAt(port.fork().state, mark(), pending));
        terminal = true;
        break;
      }
      charge(1);

      const previous = positions.previous();

      if (previous !== undefined) {
        if (budget.trace) {
          traceStep(budget.trace, previous);
        }
        if (
          stepsEncountered.length === 0 ||
          previous !== stepsEncountered.at(-1)?.address
        ) {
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

      if (previous !== undefined && previous === target) {
        hitTarget = true;
        terminal = true;
        break;
      }

      if (!story.canContinue && story.currentChoices.length > 0) {
        const site = previous ?? TOP_LEVEL_START;
        if (simulator.willForceChoice(site)) {
          const forcedSourcePath = simulator?.forceChoice(site);
          const forced = story.currentChoices.find(
            (choice) => choice.sourcePath === forcedSourcePath,
          );
          if (forced) {
            story.ChooseChoice(forced);
          }
        } else {
          stepsEncountered.pop();
          decide();
          const fork = port.fork();
          const forkState = fork.state;
          if (!claimForkSite(budget, site, fork.key)) {
            terminal = true;
            break;
          }
          const options = story.currentChoices.map((c) => c.text);
          const sources = story.currentChoices.map((c) => c.sourcePath);
          const at = mark();
          const forkChoice = (
            selected: number,
            leftAt = left,
            met = metPins,
          ) => {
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
          const pinnedHere = counts
            ? pinnedAtMenu(pinned, sources, counts)
            : [];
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
          for (let i = 0; i < story.currentChoices.length; i++) {
            branches.push(forkChoice(i));
          }
          break;
        }
      }

      if (!story.canContinue) {
        if (budget.trace && budget.trace.last >= 0) {
          budget.trace.ends.add(budget.trace.last);
        }
        terminal = true;
        break;
      }

      if (stayWithinKnot && exitedKnot(story, positions, fromKnotName, functions)) {
        terminal = true;
        break;
      }

      story.pauseBeforeEvaluatingConditions = true;

      const stepsBefore = story.stepCount;
      const allowed = Math.max(
        0,
        work < 0
          ? budget.stepsRemaining
          : Math.min(
              budget.stepsRemaining,
              faithfulBudget.steps - work,
              faithfulBudget.total - budget.decided,
            ),
      );
      story.stepLimit = stepsBefore + 1 + allowed;
      let stopped = false;
      try {
        story.ContinueAsync();
      } catch (e) {
        if (!(e instanceof StepLimitExceeded)) {
          throw e;
        }
        stopped = true;
      } finally {
        story.stepLimit = null;
        charge(Math.max(0, story.stepCount - stepsBefore - 1));
      }
      if (stopped) {
        terminal = true;
        break;
      }
      pending = [];

      if (story.pausedBeforeCondition !== null) {
        decide();
        const site = story.pausedBeforeCondition;
        const natural = story.pausedConditionValue;
        putBack = stepsEncountered.pop();
        seq = stepsEncountered.at(-1)?.seq ?? node.seq;

        const fork = port.fork();
        if (!claimForkSite(budget, site, fork.key)) {
          terminal = true;
          break;
        }

        let gate: string | null = null;
        if (pinned.sites.has(site)) {
          const counts = pinnedOfferCounts(flattenTrail(node.choices), pinned);
          const count = counts.get(String(site)) ?? 0;
          if (
            pinsNextOffer(pinned, String(site), count) &&
            gateWinsMenu(
              pinned,
              story.state.generatedChoices.map((c) => c.sourcePath),
              counts,
            )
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
          defer(node.forced + 1, {
            site,
            route: node.route,
            node: () =>
              nodeAt(fork.state, at, [other], other, undefined, otherLeft, gateMet),
          });
          const ov: ConditionOverride = {
            kind: "condition",
            site,
            value: natural,
          };
          runDecisions.push(ov);
          runConditions.push({ selected: natural });
          simulator.add(ov);
          pending = [ov];
          metPins = gateMet;
          if (gate && !natural) {
            left += 1;
          }
          continue;
        }

        const at = mark();
        for (const value of [true, false]) {
          const ov: ConditionOverride = { kind: "condition", site, value, open: true };
          branches.push(
            nodeAt(fork.state, at, [ov], ov, undefined, gate && !value ? left + 1 : left, gateMet),
          );
        }
        break;
      }
    }
  } finally {
    story.pauseBeforeEvaluatingConditions = prevPauseBeforeEvaluatingConditions;
    story.simulator = prevSimulator;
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

const resetStory = (story: Story) => {
  story.ResetState();
};

const makeStartNode = (
  story: Story,
  from: string,
  port: StatePort,
  start?: StartSetting,
): SearchNode => {
  enterStart(story, from, start);
  return {
    state: port.fork().state,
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

export const enterStart = (story: Story, from: string, start?: StartSetting) => {
  story.endsTunnelAtBase = story.startsAwayFromStoryStart(from);
  if (start) {
    startStoryAt(story, { ...start, from });
    return;
  }
  if (!story.stateIsPristine) {
    resetStory(story);
  }
  if (from === START_FLOW_NAME) {
    story.ChooseStart();
  } else {
    story.ChoosePathString(from);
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

export const exitedKnot = (
  _story: Story,
  positions: StoryPositions,
  knotName: string | undefined,
  functions: string[],
): boolean => {
  const curKnot = positions.knot();

  if (curKnot === knotName) {
    return false;
  }

  if (curKnot === undefined) {
    return false;
  }

  if (functions.includes(curKnot)) {
    return false;
  }

  return !positions.stackHolds(knotName);
};

export interface RouteSimulator extends Simulator {
  add(override: RouteOverride): void;
  decisionsTaken(): number;
}

export const buildRouteSimulator = (
  decisions: RouteOverride[],
  fromDecision = 0,
): RouteSimulator => {
  const condQueues = new Map<ProgramAddress, boolean[]>();
  const conditionPointers = new Map<ProgramAddress, number>();
  const choiceQueues = new Map<ProgramAddress, string[]>();
  const choicePointers = new Map<ProgramAddress, number>();

  const pending = fromDecision > 0 ? decisions.slice(fromDecision) : decisions;
  let decisionsTaken = Math.max(fromDecision, 0);

  const add = (s: RouteOverride) => {
    if (s.kind === "condition") {
      const q = condQueues.get(s.site) ?? [];
      q.push(s.value);
      condQueues.set(s.site, q);
    } else {
      const q = choiceQueues.get(s.site) ?? [];
      q.push(s.value);
      choiceQueues.set(s.site, q);
    }
  };

  for (const s of pending) {
    add(s);
  }

  const nextFrom = <T>(
    queues: Map<ProgramAddress, T[]>,
    pointers: Map<ProgramAddress, number>,
    key: ProgramAddress,
  ): T | null => {
    const q = queues.get(key);
    if (!q || q.length === 0) {
      return null;
    }
    const i = pointers.get(key) ?? 0;
    if (i >= q.length) {
      return null;
    }
    const v = q[i];
    pointers.set(key, i + 1);
    decisionsTaken += 1;
    return v ?? null;
  };

  const saveSnapshot = (): SimulatorSnapshot => ({
    conditionPointer: Object.fromEntries(conditionPointers),
    choicePointer: Object.fromEntries(choicePointers),
  });

  const willForceCondition = (site: ProgramAddress) => {
    const q = condQueues.get(site);
    if (!q) {
      return false;
    }
    const i = conditionPointers.get(site) ?? 0;
    return i < q.length;
  };

  const willForceChoice = (site: ProgramAddress) => {
    const q = choiceQueues.get(site);
    if (!q) {
      return false;
    }
    const i = choicePointers.get(site) ?? 0;
    return i < q.length;
  };

  return {
    forceCondition: (site: ProgramAddress): boolean | null =>
      nextFrom(condQueues, conditionPointers, site),
    forceChoice: (site: ProgramAddress): string | null =>
      nextFrom(choiceQueues, choicePointers, site),
    willForceCondition,
    willForceChoice,
    saveSnapshot,
    add,
    decisionsTaken: () => decisionsTaken,
  };
};

const now = () =>
  typeof performance !== "undefined" && performance.now
    ? performance.now()
    : Date.now();

const NOOP = () => {};

export type RunAhead =
  | { kind: "beat" }
  | { kind: "fin" | "out"; at: number | null }
  | { kind: "error"; message: string | null; at: number | null }
  | { kind: "unknown" };

export const showsBeatAhead = (
  story: Story,
  maxSteps = DEFAULT_MAX_STEPS,
): boolean => runAhead(story, maxSteps).kind === "beat";

export const callDepthExceededMessage = (limit: number): string =>
  `Calls nested more than ${limit} deep: stack overflow, possible infinite recursion`;

const CALL_DEPTH_REACHED = new Error("call depth reached");

export const runAhead = (
  story: Story,
  maxSteps = DEFAULT_MAX_STEPS,
  callDepthLimit?: number,
): RunAhead => {
  const prevOnError = story.onError;
  const prevOnExecute = story.onExecute;
  const prevOnMakeChoice = story.onMakeChoice;
  const prevOnEvaluateCondition = story.onEvaluateCondition;
  const beatImages = story as unknown as { keepBeatImages?: boolean };
  const prevKeepBeatImages = beatImages.keepBeatImages;
  if (prevKeepBeatImages !== undefined) {
    beatImages.keepBeatImages = false;
  }
  let error: { message: string; at: number | null } | null = null;
  story.onError = (message, type, _source, raised) => {
    if (type === ErrorType.Error && !error) {
      const at = raised?.address ?? story.previousAddress;
      error = { message: raised?.message ?? message, at: at >= 0 ? at : null };
    }
  };
  story.onExecute =
    callDepthLimit === undefined
      ? null
      : (address) => {
          if (!error && story.state.callstackDepth > callDepthLimit) {
            error = { message: callDepthExceededMessage(callDepthLimit), at: address };
            throw CALL_DEPTH_REACHED;
          }
        };
  story.onMakeChoice = NOOP;
  story.onEvaluateCondition = NOOP;
  story.stepLimit = story.stepCount + maxSteps;
  const failed = (): RunAhead | null =>
    error ? { kind: "error", ...error } : null;
  try {
    story.state.ResetErrors();
    while (story.canContinue) {
      story.Continue();
      if (story.continueShowedSomething) {
        return { kind: "beat" };
      }
      const stopped = failed();
      if (stopped) {
        return stopped;
      }
    }
    if (story.currentChoices.length > 0) {
      return { kind: "beat" };
    }
    const ending = story.ending;
    if (ending === "error") {
      return failed() ?? { kind: "error", message: null, at: null };
    }
    const at =
      ending === "fin" && story.endedAt !== null
        ? story.endedAt
        : story.previousAddress;
    return { kind: ending ?? "out", at: at >= 0 ? at : null };
  } catch (e) {
    return (!(e instanceof StepLimitExceeded) && failed()) || { kind: "unknown" };
  } finally {
    story.stepLimit = null;
    story.onError = prevOnError;
    story.onExecute = prevOnExecute;
    story.onMakeChoice = prevOnMakeChoice;
    story.onEvaluateCondition = prevOnEvaluateCondition;
    if (prevKeepBeatImages !== undefined) {
      beatImages.keepBeatImages = prevKeepBeatImages;
    }
  }
};
