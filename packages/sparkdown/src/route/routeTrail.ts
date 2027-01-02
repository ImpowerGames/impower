import type { ProgramAddress } from "../compiler/types/programAddress";
import {
  NO_PINS,
  pinnedAtMenu,
  pinsNextOffer,
  playedLeftOn,
  takesEveryPin,
  type PinnedOptions,
} from "./routePins";
import type {
  ConditionOverride,
  RouteCharge,
  RouteOverride,
  RoutePlan,
  Trail,
} from "./routeTypes";

export const extendTrail = <T>(
  prev: Trail<T> | null,
  items: readonly T[],
  count = items.length,
): Trail<T> | null =>
  count === 0
    ? prev
    : { prev, items, count, length: (prev?.length ?? 0) + count };

export const trailLength = <T>(trail: Trail<T> | null): number =>
  trail?.length ?? 0;

export const lastOfTrail = <T>(trail: Trail<T> | null): T | undefined =>
  trail ? trail.items[trail.count - 1] : undefined;

export const flattenTrail = <T>(trail: Trail<T> | null): T[] => {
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
      pinned.gates
        .get(decision.site)
        ?.some(({ source }) =>
          pinsNextOffer(pinned, source, offers.get(source) ?? 0),
        )
    ) {
      return i;
    }
  }
  return -1;
};

export const forcedOn = (decisions: readonly RouteOverride[]): number =>
  decisions.filter((d) => d.kind === "condition" && d.departs === true).length;

export const costsNothing = (
  { decisions, choices }: RoutePlan,
  played: PinnedOptions = NO_PINS,
  pinned: PinnedOptions = NO_PINS,
): boolean =>
  forcedOn(decisions) === 0 &&
  playedLeftOn(choices, played) === 0 &&
  takesEveryPin(choices, pinned);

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
  stepsBefore(
    route,
    pinned,
    (d) => d.kind === "condition" && d.departs === true,
  );

export const stepsBeforePinMet = (
  route: RoutePlan,
  pinned: PinnedOptions,
): number => stepsBeforeDecision(route, firstPinMet(route, pinned));

const stepsBeforeMenuOr = (
  route: RoutePlan,
  pinned: PinnedOptions,
  decides: (condition: ConditionOverride) => boolean,
): number => {
  let menus = 0;
  return stepsBefore(route, pinned, (d) =>
    d.kind === "choice"
      ? (route.choices[menus++]?.options.length ?? 2) > 1
      : decides(d),
  );
};

export const stepsBeforeTargetDecision = (
  route: RoutePlan,
  pinned: PinnedOptions = NO_PINS,
): number =>
  stepsBeforeMenuOr(
    route,
    pinned,
    (condition) => condition.departs === true || condition.open === true,
  );

export const stepsBeforeAnyDecision = (
  route: RoutePlan,
  pinned: PinnedOptions = NO_PINS,
): number => stepsBeforeMenuOr(route, pinned, () => true);
