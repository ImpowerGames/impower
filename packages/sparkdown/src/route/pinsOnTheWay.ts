import {
  chunkOfAddress,
  offsetOfAddress,
  type ProgramAddress,
} from "../compiler/types/programAddress";
import type { ProgramRoot } from "../program/ProgramRoot";
import {
  NO_PINS,
  pinnedOfferKey,
  type OptionGate,
  type PinnedOptions,
} from "./routePins";

export interface PinsOnTheWay {
  readonly pinned: PinnedOptions;
  readonly keys: readonly string[];
  readonly metAgain: ReadonlySet<string>;
  readonly recurring: PinnedOptions;
}

interface PlacedPin {
  readonly kept: boolean;
  readonly metAgain: boolean;
}

const keysOf = ({ offers }: PinnedOptions): string[] =>
  [...offers].flatMap(([source, pinned]) =>
    [...pinned].map((offer) => pinnedOfferKey(source, offer)),
  );

const gatesOfSource = (
  { gates }: PinnedOptions,
  source: string,
): ProgramAddress[] =>
  [...gates].flatMap(([site, gated]) =>
    gated.some((gate) => gate.source === source) ? [site] : [],
  );

const entrancesOf = (pinned: PinnedOptions, source: string): number[] => {
  const gates = gatesOfSource(pinned, source);
  return gates.length > 0 ? gates : [Number(source) - 1];
};

const withSources = (
  pinned: PinnedOptions,
  isKept: (source: string) => boolean,
): PinnedOptions => {
  const offers = new Map(
    [...pinned.offers].filter(([source]) => isKept(source)),
  );
  return offers.size === pinned.offers.size
    ? pinned
    : withOffers(pinned, offers);
};

const withOffers = (
  pinned: PinnedOptions,
  offers: PinnedOptions["offers"],
): PinnedOptions => {
  if (offers.size === 0) {
    return NO_PINS;
  }
  const isKept = ({ source }: OptionGate) => offers.has(source);
  const kept = {
    ...pinned,
    offers,
    gates: new Map(
      [...pinned.gates].flatMap(([site, gated]) => {
        const left = gated.filter(isKept);
        return left.length > 0 ? [[site, left] as const] : [];
      }),
    ),
    once: new Set([...pinned.once].filter((source) => offers.has(source))),
  };
  return { ...kept, key: keysOf(kept).sort().join(",") };
};

export const onlyPins = (
  pinned: PinnedOptions,
  keys: ReadonlySet<string>,
): PinnedOptions =>
  withOffers(
    pinned,
    new Map(
      [...pinned.offers].flatMap(([source, offers]) => {
        const kept = [...offers].filter((offer) =>
          keys.has(pinnedOfferKey(source, offer)),
        );
        return kept.length > 0 ? [[source, new Set(kept)] as const] : [];
      }),
    ),
  );

const placePins = (
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  within: string | undefined,
  pinned: PinnedOptions,
): ((source: string) => PlacedPin) => {
  const anywhere = { kept: true, metAgain: true };
  const symbol = root.table.symbolIds.get(from);
  const start = symbol === undefined ? undefined : root.place(symbol);
  const aheadOf = (sequence: number, entry: number, offset: number) =>
    root.countsAhead.placesFrom(
      { places: [{ sequence, entry, offset }], nested: false },
      within,
    );
  const fromStart =
    start && aheadOf(start.sequence.id, start.entry, start.offset);
  return (source) => {
    const option = Number(source);
    const at = root.position(chunkOfAddress(option));
    if (!fromStart || !at || fromStart.includesNested(option)) {
      return anywhere;
    }
    if (!fromStart.includes(option)) {
      return { kept: false, metAgain: false };
    }
    const onward = aheadOf(at.sequence.id, at.entry, offsetOfAddress(option));
    return onward
      ? {
          kept: onward.includes(to),
          metAgain:
            offsetOfAddress(option) === 0 ||
            entrancesOf(pinned, source).some((site) => onward.includes(site)),
        }
      : anywhere;
  };
};

export const pinsOnTheWay = (
  root: ProgramRoot,
  from: string,
  to: ProgramAddress,
  within: string | undefined,
  pinned: PinnedOptions = NO_PINS,
): PinsOnTheWay => {
  if (pinned.offers.size === 0) {
    return { pinned, keys: [], metAgain: new Set(), recurring: pinned };
  }
  const placeOf = placePins(root, from, to, within, pinned);
  const placed = new Map(
    [...pinned.offers.keys()].map((source) => [source, placeOf(source)]),
  );
  const kept = withSources(pinned, (source) => placed.get(source)!.kept);
  const metAgain = new Set(
    [...kept.offers.keys()].filter((source) => placed.get(source)!.metAgain),
  );
  return {
    pinned: kept,
    keys: keysOf(kept),
    metAgain,
    recurring: withSources(kept, (source) => metAgain.has(source)),
  };
};
