import {
  chunkOfAddress,
  type ProgramAddress,
} from "../compiler/types/programAddress";
import type { RouteChoice, RouteOverride } from "./routeTypes";

export interface RoutePin {
  uri: string;
  line: number;
  offer: number;
}

export interface OptionGate {
  readonly source: string;
  readonly verdict: boolean;
}

export interface GatesOf {
  readonly once: boolean;
  readonly verdicts: ReadonlyMap<ProgramAddress, boolean>;
}

export interface PinnedOptions {
  readonly offers: ReadonlyMap<string, ReadonlySet<number>>;
  readonly gates: ReadonlyMap<ProgramAddress, readonly OptionGate[]>;
  readonly once: ReadonlySet<string>;
  readonly unresolved: readonly RoutePin[];
  readonly key: string;
}

export const NO_PINS: PinnedOptions = {
  offers: new Map(),
  gates: new Map(),
  once: new Set(),
  unresolved: [],
  key: "",
};

export const pinnedOptionsOf = (
  pins: readonly RoutePin[],
  optionAt: (uri: string, line: number) => ProgramAddress | undefined,
  gatesOf?: (option: ProgramAddress) => GatesOf,
): PinnedOptions => {
  if (pins.length === 0) {
    return NO_PINS;
  }
  const offers = new Map<string, Set<number>>();
  const options = new Set<ProgramAddress>();
  const unresolved: RoutePin[] = [];
  for (const pin of pins) {
    const option = optionAt(pin.uri, pin.line);
    if (option === undefined || !(pin.offer >= 1)) {
      unresolved.push(pin);
      continue;
    }
    options.add(option);
    const source = String(option);
    let pinned = offers.get(source);
    if (!pinned) {
      pinned = new Set();
      offers.set(source, pinned);
    }
    pinned.add(pin.offer);
  }
  const gates = new Map<ProgramAddress, OptionGate[]>();
  const once = new Set<string>();
  for (const option of [...options].sort((a, b) => a - b)) {
    const source = String(option);
    const found = gatesOf?.(option);
    if (found?.once) {
      once.add(source);
    }
    for (const [site, verdict] of found?.verdicts ?? [[option, true]]) {
      const gated = gates.get(site);
      if (gated) {
        gated.push({ source, verdict });
      } else {
        gates.set(site, [{ source, verdict }]);
      }
    }
  }
  const key = [...offers]
    .flatMap(([source, pinned]) =>
      [...pinned].map((offer) => `${source}:${offer}`),
    )
    .sort()
    .join(",");
  return { offers, gates, once, unresolved, key };
};

export const pinnedOfferCounts = (
  menus: Iterable<{ sources?: readonly string[] }>,
  pinned: PinnedOptions,
): Map<string, number> => {
  const counts = new Map<string, number>();
  if (pinned.offers.size === 0) {
    return counts;
  }
  for (const menu of menus) {
    for (const source of menu.sources ?? []) {
      if (pinned.offers.has(source)) {
        counts.set(source, (counts.get(source) ?? 0) + 1);
      }
    }
  }
  return counts;
};

export const pinsNextOffer = (
  pinned: PinnedOptions,
  source: string,
  count: number,
): boolean => pinned.offers.get(source)?.has(count + 1) ?? false;

export const pinnedOfferKey = (source: string, offer: number): string =>
  `${source}:${offer}`;

const pickedBefore = (menus: readonly RouteChoice[], source: string): boolean =>
  menus.some((menu) => menu.sources?.[menu.selected] === source);

export const dueGateAt = (
  pinned: PinnedOptions,
  site: ProgramAddress,
  raised: readonly ProgramAddress[],
  menusBefore: () => readonly RouteChoice[],
): { source: string; offer: number; verdict: boolean } | null => {
  const gates = pinned.gates.get(site);
  if (!gates) {
    return null;
  }
  const menus = menusBefore();
  const counts = pinnedOfferCounts(menus, pinned);
  const isDue = (source: string) =>
    pinsNextOffer(pinned, source, counts.get(source) ?? 0);
  if (raised.some((option) => isDue(String(option)))) {
    return null;
  }
  const due = gates.find(
    ({ source }) =>
      isDue(source) && !(pinned.once.has(source) && pickedBefore(menus, source)),
  );
  return due
    ? {
        source: due.source,
        offer: (counts.get(due.source) ?? 0) + 1,
        verdict: due.verdict,
      }
    : null;
};

export const forcedForMenu = (
  pinned: PinnedOptions,
  decisions: readonly RouteOverride[],
  sources: readonly string[],
): boolean => {
  for (let i = decisions.length - 1; i >= 0; i -= 1) {
    const decision = decisions[i]!;
    if (decision.kind === "choice") {
      return false;
    }
    if (
      decision.departs &&
      pinned.gates
        .get(decision.site)
        ?.some(({ source, verdict }) => verdict === decision.value && sources.includes(source))
    ) {
      return true;
    }
  }
  return false;
};

export const pinnedAtMenu = (
  pinned: PinnedOptions,
  sources: readonly string[],
  counts: ReadonlyMap<string, number>,
): number[] => {
  const indices: number[] = [];
  if (pinned.offers.size === 0) {
    return indices;
  }
  sources.forEach((source, index) => {
    if (pinsNextOffer(pinned, source, counts.get(source) ?? 0)) {
      indices.push(index);
    }
  });
  return indices;
};

export const offersOf = (menus: readonly RouteChoice[]): Set<string> => {
  const counts = new Map<string, number>();
  const offered = new Set<string>();
  for (const source of menus.flatMap((menu) => menu.sources ?? [])) {
    const offer = (counts.get(source) ?? 0) + 1;
    counts.set(source, offer);
    offered.add(pinnedOfferKey(source, offer));
  }
  return offered;
};

export const pinsTakenOn = (
  menus: readonly RouteChoice[],
  pinned: PinnedOptions,
): Set<string> => {
  const counts = new Map<string, number>();
  const taken = new Set<string>();
  for (const { sources = [], selected } of menus) {
    const source = sources[selected];
    if (source !== undefined) {
      const count = counts.get(source) ?? 0;
      if (pinsNextOffer(pinned, source, count)) {
        taken.add(pinnedOfferKey(source, count + 1));
      }
    }
    for (const offered of sources) {
      counts.set(offered, (counts.get(offered) ?? 0) + 1);
    }
  }
  return taken;
};

export const pinnedNotOffered = (
  pinned: PinnedOptions,
  sources: readonly string[],
  counts: ReadonlyMap<string, number>,
  offeredBefore: ReadonlySet<string> = new Set(),
): { source: string; offer: number }[] => {
  const missing: { source: string; offer: number }[] = [];
  if (pinned.offers.size === 0 || sources.length === 0) {
    return missing;
  }
  const chunks = new Set(
    sources.map((source) => chunkOfAddress(Number(source))),
  );
  for (const [source, offers] of pinned.offers) {
    if (
      sources.includes(source) ||
      (!chunks.has(chunkOfAddress(Number(source))) &&
        !offeredBefore.has(source))
    ) {
      continue;
    }
    const offer = (counts.get(source) ?? 0) + 1;
    if (offers.has(offer)) {
      missing.push({ source, offer });
    }
  }
  return missing;
};
