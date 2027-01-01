import type { ProgramAddress } from "../compiler/types/programAddress";
import type {
  ScriptAlternator,
  ScriptBody,
  ScriptLoop,
  ScriptStructure,
} from "../compiler/types/programAddress";
import {
  NO_PINS,
  offersOf,
  pinnedAtMenu,
  pinnedOfferKey,
  pinnedNotOffered,
  type PinnedOptions,
} from "./routePins";
import type {
  ChoiceOverride,
  ConditionOverride,
  RoutePlan,
  RouteStep,
} from "./routeTypes";

export type RouteDecisionKind =
  | "pinned"
  | "played"
  | "auto"
  | "forced"
  | "clipped";

export interface RouteOption {
  site: ProgramAddress;
  text: string;
  offer: number;
  pinned?: true;
  played?: true;
}

export interface ForcedArm {
  script: number;
  line: number;
  head: string;
  arm: number | "past";
}

export interface RouteDecision {
  kind: RouteDecisionKind;
  site: ProgramAddress;
  override: number;
  option?: string;
  meeting?: number;
  menu?: ProgramAddress;
  options?: RouteOption[];
  notFollowed?: true;
  playedNotFollowed?: "pin" | "route" | "limit";
  unoffered?: { site: ProgramAddress; offer: number }[];
  verdict?: boolean;
  passes?: number;
  loop?: { script: number; line: number };
  forcedArm?: ForcedArm;
}

export type AlternatorOf = (site: ProgramAddress) =>
  | {
      script: number;
      key: string;
      read: () => ScriptAlternator | undefined;
    }
  | undefined;

export type LineOf = (
  address: ProgramAddress,
) => { script: number; line: number } | undefined;

export type StructureOf = (script: number) => ScriptStructure;

const STEPS_READ = 4096;
const DECISIONS_READ = 100_000;

interface ChoiceTracking {
  readonly offers: Map<string, number>;
  readonly missed: Set<string>;
  readonly offeredAt: Map<ProgramAddress, Set<string>>;
  readonly offeredOnRoute: ReadonlySet<string>;
  menus: number;
}

const playedLeftFor = (
  route: RoutePlan,
  kind: RouteDecisionKind,
): NonNullable<RouteDecision["playedNotFollowed"]> => {
  if (kind === "pinned") {
    return "pin";
  }
  return route.playedCut ? "limit" : "route";
};

const formatChoiceDecision = (
  route: RoutePlan,
  decision: ChoiceOverride,
  index: number,
  pinned: PinnedOptions,
  played: PinnedOptions,
  tracking: ChoiceTracking,
): RouteDecision => {
  const menu = route.choices[tracking.menus];
  tracking.menus += 1;
  const sources = menu?.sources ?? [decision.value];
  const pinnedHere = new Set(
    pinnedAtMenu(pinned, sources, tracking.offers).map((i) => sources[i]!),
  );
  const playedHere = new Set(
    pinnedAtMenu(played, sources, tracking.offers).map((i) => sources[i]!),
  );
  const kind = pinnedHere.has(decision.value)
    ? "pinned"
    : playedHere.has(decision.value)
      ? "played"
      : "auto";
  let notFollowed = [...pinnedHere].some((s) => s !== decision.value);
  const unoffered: { site: ProgramAddress; offer: number }[] = [];
  let offeredBefore = tracking.offeredAt.get(decision.site);
  if (!offeredBefore) {
    offeredBefore = new Set();
    tracking.offeredAt.set(decision.site, offeredBefore);
  }
  for (const { source, offer } of pinnedNotOffered(
    pinned,
    sources,
    tracking.offers,
    offeredBefore,
  )) {
    const key = pinnedOfferKey(source, offer);
    if (!tracking.missed.has(key) && !tracking.offeredOnRoute.has(key)) {
      tracking.missed.add(key);
      notFollowed = true;
      unoffered.push({ site: Number(source), offer });
    }
  }
  for (const source of sources) {
    tracking.offers.set(source, (tracking.offers.get(source) ?? 0) + 1);
    offeredBefore.add(source);
  }
  return {
    kind,
    site: Number(decision.value),
    override: index,
    option: menu?.options[menu.selected] ?? "",
    meeting: tracking.offers.get(decision.value) ?? 1,
    menu: decision.site,
    options: sources.map((source, i) => ({
      site: Number(source),
      text: menu?.options[i] ?? "",
      offer: tracking.offers.get(source) ?? 1,
      ...(pinnedHere.has(source) ? { pinned: true as const } : {}),
      ...(playedHere.has(source) ? { played: true as const } : {}),
    })),
    ...(notFollowed ? { notFollowed: true as const } : {}),
    ...([...playedHere].some((source) => source !== decision.value)
      ? { playedNotFollowed: playedLeftFor(route, kind) }
      : {}),
    ...(unoffered.length > 0 ? { unoffered } : {}),
  };
};

const forcedArmVisit = (
  decisions: RoutePlan["decisions"],
  index: number,
  alternatorOf: AlternatorOf,
): { last: number; arm: ForcedArm } | undefined => {
  const forced = decisions[index] as ConditionOverride;
  const alternator = alternatorOf(forced.site);
  const source = alternator?.read();
  if (!alternator || !source) {
    return undefined;
  }
  const testAt = (i: number): ConditionOverride | undefined => {
    const decision = decisions[i] as ConditionOverride;
    return alternatorOf(decision.site)?.key === alternator.key
      ? decision
      : undefined;
  };
  let tested = 1;
  let first = forced.site;
  for (let i = index - 1; decisions[i]?.kind === "condition"; i -= 1) {
    const test = testAt(i);
    if (!test) {
      continue;
    }
    if (test.value || test.site >= first) {
      break;
    }
    first = test.site;
    tested += 1;
  }
  let last = index;
  let test = forced;
  for (
    let i = index + 1;
    !test.value && decisions[i]?.kind === "condition";
    i += 1
  ) {
    const next = testAt(i);
    if (!next) {
      continue;
    }
    if (next.site <= test.site) {
      break;
    }
    test = next;
    last = i;
    tested += 1;
  }
  const arm = test.value ? tested : tested + 1;
  const line = source.arms[arm - 1];
  return {
    last,
    arm: {
      script: alternator.script,
      line: line ?? source.line,
      head: source.head,
      arm: line === undefined ? "past" : arm,
    },
  };
};

export const routeDecisions = (
  route: RoutePlan,
  lineOf: LineOf,
  structureOf?: StructureOf,
  pinned: PinnedOptions = NO_PINS,
  alternatorOf?: AlternatorOf,
  played: PinnedOptions = NO_PINS,
): RouteDecision[] => {
  const decisions: RouteDecision[] = [];
  const tracking: ChoiceTracking = {
    offers: new Map<string, number>(),
    missed: new Set<string>(),
    offeredAt: new Map<ProgramAddress, Set<string>>(),
    offeredOnRoute: offersOf(route.choices),
    menus: 0,
  };
  let reported = -1;
  route.decisions.forEach((decision, index) => {
    if (decision.kind === "choice") {
      decisions.push(
        formatChoiceDecision(route, decision, index, pinned, played, tracking),
      );
      return;
    }
    if (!decision.departs || index <= reported) {
      return;
    }
    const visit =
      alternatorOf && forcedArmVisit(route.decisions, index, alternatorOf);
    reported = visit?.last ?? index;
    const around = structureOf
      ? loopAround(route.decisions[reported]!.site, lineOf, structureOf)
      : undefined;
    const clipped = around && clippedLoop(route, reported, around, lineOf);
    const entersForIn =
      around?.loop.kind === "forIn" && around.isTest(decision.site);
    decisions.push(
      clipped === undefined
        ? {
            kind: "forced",
            site: decision.site,
            override: index,
            ...(visit
              ? { forcedArm: visit.arm }
              : { verdict: entersForIn ? !decision.value : decision.value }),
          }
        : {
            kind: "clipped",
            site: decision.site,
            override: index,
            verdict: decision.value,
            ...clipped,
          },
    );
  });
  return decisions;
};

interface LoopAround {
  at: { script: number; line: number };
  loop: ScriptLoop;
  bodies: readonly ScriptBody[];
  isTest: (site: ProgramAddress) => boolean;
}

const loopAround = (
  site: ProgramAddress,
  lineOf: LineOf,
  structureOf: StructureOf,
): LoopAround | undefined => {
  const at = lineOf(site);
  if (!at) {
    return undefined;
  }
  const structure = structureOf(at.script);
  let loop: ScriptLoop | undefined;
  for (const candidate of structure.loops) {
    if (
      candidate.header <= at.line &&
      at.line <= candidate.end &&
      (!loop || candidate.header >= loop.header)
    ) {
      loop = candidate;
    }
  }
  if (!loop) {
    return undefined;
  }
  const { header } = loop;
  return {
    at,
    loop,
    bodies: structure.bodies,
    isTest: (tested) => {
      const line = lineOf(tested);
      return line?.script === at.script && line.line === header;
    },
  };
};

const clippedLoop = (
  route: RoutePlan,
  index: number,
  { at, loop, bodies, isTest }: LoopAround,
  lineOf: LineOf,
): { passes: number; loop: { script: number; line: number } } | undefined => {
  const forced = route.decisions[index] as ConditionOverride;
  const leavesOn = loop.kind === "forIn";
  const leaves =
    (isTest(forced.site) && forced.value === leavesOn) ||
    leftLoop(route, index, at, loop, bodies, lineOf);
  if (!leaves) {
    return undefined;
  }
  let passes = loop.kind === "repeat" ? 1 : 0;
  for (let i = index - 1; i >= 0; i -= 1) {
    const earlier = route.decisions[i]!;
    if (earlier.kind !== "condition" || !isTest(earlier.site)) {
      continue;
    }
    if (earlier.value === leavesOn) {
      break;
    }
    passes += 1;
  }
  return { passes, loop: { script: at.script, line: loop.header } };
};

const leftLoop = (
  route: RoutePlan,
  index: number,
  at: { script: number; line: number },
  loop: ScriptLoop,
  bodies: readonly ScriptBody[],
  lineOf: LineOf,
): boolean => {
  const elsewhere = bodies.filter(
    (body) => body.start > loop.header || loop.header > body.end,
  );
  const inScope = (line: { script: number; line: number }) =>
    line.script === at.script &&
    !elsewhere.some((body) => body.start <= line.line && line.line <= body.end);
  let next = route.decisions.length;
  for (
    let j = index + 1;
    j < route.decisions.length && j <= index + DECISIONS_READ;
    j += 1
  ) {
    const line = lineOf(route.decisions[j]!.site);
    if (line && inScope(line)) {
      next = j;
      break;
    }
  }
  const steps = route.steps;
  const from = firstStepAfter(steps, index);
  const end =
    next < route.decisions.length ? firstStepAfter(steps, next) : steps.length;
  for (let i = end - 1; i >= from && i >= end - STEPS_READ; i -= 1) {
    const line = lineOf(steps[i]!.address);
    if (!line || !inScope(line)) {
      continue;
    }
    return line.line < loop.header || line.line > loop.end;
  }
  return false;
};

const firstStepAfter = (steps: RouteStep[], decision: number): number => {
  let lo = 0;
  let hi = steps.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (steps[mid]!.decision >= decision) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return lo;
};
