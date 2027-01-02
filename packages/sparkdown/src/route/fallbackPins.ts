import type { PinsOnTheWay } from "./pinsOnTheWay";
import {
  isListedAfter,
  pinnedAtMenu,
  pinnedOfferCounts,
  pinnedOfferKey,
  pinsTakenOn,
  type PinnedOptions,
} from "./routePins";
import type { RouteOverride, RoutePlan } from "./routeTypes";
import { forcedOn } from "./routeTrail";

export interface PassedPin {
  readonly key: string;
  readonly source: string;
  readonly at: number;
}

interface MissedPin extends PassedPin {
  readonly menu: number;
  readonly gated: boolean;
  readonly instead: boolean;
  readonly rival: PassedPin | null;
}

export interface FollowedPin extends PassedPin {
  readonly gated: boolean;
  readonly before: readonly RouteOverride[];
  readonly kept: readonly string[];
}

export interface FallbackPlan {
  readonly plan: RoutePlan;
  readonly menuGates: readonly (readonly PassedPin[])[];
  readonly strayed: number;
}

interface PinFollowing {
  readonly pins: PinsOnTheWay;
  readonly planFollowing: (pin: FollowedPin) => FallbackPlan | null;
  readonly planFewest: (
    mostStrayed: number,
    pin: FollowedPin | null,
  ) => FallbackPlan | null;
}

const missedPins = (
  { plan, menuGates }: FallbackPlan,
  pinned: PinnedOptions,
): MissedPin[] => {
  const taken = pinsTakenOn(plan.choices, pinned);
  const menuSites = plan.decisions.flatMap(({ kind }, at) =>
    kind === "choice" ? [at] : [],
  );
  const offeredAt = new Map<string, number>();
  const missed = plan.choices.flatMap(({ sources = [], selected }, menu): MissedPin[] => {
    const at = menuSites[menu]!;
    const counts = pinnedOfferCounts(plan.choices.slice(0, menu), pinned);
    const pins = pinnedAtMenu(pinned, sources, counts);
    const offered = pins.map((option): PassedPin => {
      const source = sources[option]!;
      const key = pinnedOfferKey(source, (counts.get(source) ?? 0) + 1);
      offeredAt.set(key, menu);
      return { key, source, at };
    });
    const takes = pins.includes(selected) ? sources[selected] : undefined;
    const rivals = offered.filter(({ source }) => !takes || source === takes);
    const gated = menuGates[menu]!
      .filter(
        ({ key, source }) =>
          offeredAt.get(key) !== menu && !(takes && !isListedAfter(takes, source)),
      )
      .map((pin): MissedPin => ({
        ...pin,
        menu,
        gated: true,
        instead: takes !== undefined,
        rival: rivals.find(({ source }) => isListedAfter(source, pin.source)) ?? null,
      }));
    const ahead = offered.filter(
      ({ source }) => !takes || isListedAfter(takes, source),
    );
    return [
      ...ahead.map((pin) => ({
        ...pin,
        menu,
        gated: false,
        instead: takes !== undefined,
        rival: null,
      })),
      ...gated,
    ];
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

const pinsToSeek = (
  { plan, menuGates }: FallbackPlan,
  { pinned, metAgain }: PinsOnTheWay,
): { key: string; source: string }[] => {
  const passed = new Set(
    menuGates.flatMap((gates) => gates.map(({ key }) => key)),
  );
  const counts = pinnedOfferCounts(plan.choices, pinned);
  return [...pinned.offers]
    .flatMap(([source, offers]) =>
      [...offers].map((offer) => ({
        key: pinnedOfferKey(source, offer),
        source,
        isMet: offer <= (counts.get(source) ?? 0),
      })),
    )
    .filter(
      ({ key, source, isMet }) =>
        metAgain.has(source) || !(isMet || passed.has(key)),
    )
    .sort((a, b) => parseInt(a.source) - parseInt(b.source));
};

const followLater = (
  { plan: { decisions } }: FallbackPlan,
  pin: MissedPin,
  { pins: { pinned, metAgain }, planFollowing }: PinFollowing,
): { plan: FallbackPlan; at: number } | null => {
  const { rival } = pin;
  if (!rival || !metAgain.has(pin.source)) {
    return null;
  }
  const plan = planFollowing({
    ...pin,
    before: [
      ...decisions.slice(0, rival.at),
      { ...decisions[rival.at]!, value: rival.source } as RouteOverride,
    ],
    kept: [],
  });
  return plan && pinsTakenOn(plan.plan.choices, pinned).has(rival.key)
    ? { plan, at: rival.at }
    : null;
};

const followMissedPins = (
  natural: FallbackPlan,
  following: PinFollowing,
): FallbackPlan => {
  const { pinned } = following.pins;
  const takenOn = ({ plan }: FallbackPlan) =>
    pinsTakenOn(plan.choices, pinned).size;
  const follow = (from: FallbackPlan, start: number): FallbackPlan => {
    for (const pin of missedPins(from, pinned)) {
      if (pin.at < start) {
        continue;
      }
      const later = followLater(from, pin, following);
      if (later) {
        return follow(later.plan, later.at + 1);
      }
      const found = following.planFollowing({
        ...pin,
        before: from.plan.decisions.slice(0, pin.at),
        kept: [],
      });
      const next = found && follow(found, pin.at + 1);
      if (next && takenOn(next) >= takenOn(from)) {
        return next;
      }
    }
    return from;
  };
  return follow(natural, 0);
};

export const followPins = (
  natural: FallbackPlan,
  following: PinFollowing,
): RoutePlan => {
  const { pins, planFewest } = following;
  let route = followMissedPins(natural, following);
  const followed = pinsTakenOn(route.plan.choices, pins.pinned);
  const sought = pinsToSeek(route, pins).filter(({ key }) => !followed.has(key));
  if (sought.length === 0) {
    return route.plan;
  }
  const mostStrayed =
    route.strayed === 0
      ? 0
      : (planFewest(route.strayed, null)?.strayed ?? route.strayed);
  const sparing: PinFollowing = {
    ...following,
    planFollowing: (pin) => planFewest(mostStrayed, pin),
  };
  const hunt = (
    { key, source }: { key: string; source: string },
    mayForce: boolean,
  ): boolean => {
    const taken = pinsTakenOn(route.plan.choices, pins.pinned);
    if (taken.has(key)) {
      return false;
    }
    const found = planFewest(mostStrayed, {
      key,
      source,
      at: 0,
      gated: false,
      before: [],
      kept: [...taken],
    });
    if (!found) {
      return false;
    }
    if (
      !mayForce &&
      forcedOn(found.plan.decisions) > forcedOn(route.plan.decisions)
    ) {
      return true;
    }
    const next = followMissedPins(found, sparing);
    if (pinsTakenOn(next.plan.choices, pins.pinned).size > taken.size) {
      route = next;
    }
    return false;
  };
  for (const pin of sought.filter((missed) => hunt(missed, false))) {
    hunt(pin, true);
  }
  return route.plan;
};
