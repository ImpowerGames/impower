import type { ProgramAddress } from "../compiler/types/programAddress";
import type { PinsOnTheWay } from "./pinsOnTheWay";
import {
  dueGatesAt,
  pinnedAtMenu,
  pinnedOfferKey,
  type DueGates,
} from "./routePins";
import type { RouteChoice } from "./routeTypes";

interface GatedPin {
  readonly key: string;
  readonly source: string;
  readonly before: number;
}

export interface PinProgress {
  readonly followed: readonly string[];
  readonly lost: readonly string[];
  readonly passed: readonly string[];
  readonly open: readonly string[];
  readonly gated: readonly GatedPin[];
  readonly strayed: readonly ProgramAddress[];
}

export interface PinArrival {
  readonly followed: readonly string[];
  readonly lost: readonly string[];
  readonly due: readonly string[];
  readonly strayed: readonly ProgramAddress[];
}

interface DuePin {
  readonly key: string;
  readonly source: string;
  readonly option: number | null;
}

export interface PinnedMenu {
  readonly due: readonly DuePin[];
  readonly arrival: PinArrival | null;
}

export const isWithin = (
  keys: readonly string[],
  others: readonly string[],
): boolean => keys.every((key) => others.includes(key));

const without = (
  keys: readonly string[],
  removed: readonly string[],
): readonly string[] =>
  removed.length === 0 ? keys : keys.filter((key) => !removed.includes(key));

const joined = (
  keys: readonly string[],
  added: readonly string[],
): readonly string[] =>
  added.length === 0 ? keys : [...keys, ...without(added, keys)];

export const startProgress = (keys: readonly string[]): PinProgress => ({
  followed: [],
  lost: [],
  passed: [],
  open: keys,
  gated: [],
  strayed: [],
});

const keyOf = ({ key }: { readonly key: string }): string => key;

export const meetMenu = (
  progress: PinProgress,
  { pinned }: PinsOnTheWay,
  sources: readonly string[],
  counts: ReadonlyMap<string, number>,
): PinnedMenu => {
  const offered = pinnedAtMenu(pinned, sources, counts).map(
    (option): DuePin => {
      const source = sources[option]!;
      return {
        key: pinnedOfferKey(source, (counts.get(source) ?? 0) + 1),
        source,
        option,
      };
    },
  );
  const offeredKeys = offered.map(keyOf);
  const gated = progress.gated.filter(({ key }) => !offeredKeys.includes(key));
  const due = [
    ...gated.map(({ key, source, before }) => ({
      at: before - 0.5,
      pin: { key, source, option: null },
    })),
    ...offered.map((pin) => ({ at: pin.option!, pin })),
  ]
    .sort((a, b) => a.at - b.at)
    .map(({ pin }) => pin);
  return {
    due,
    arrival:
      due.length === 0
        ? null
        : {
            followed: progress.followed,
            lost: joined(
              progress.lost,
              without(progress.passed, due.map(keyOf)),
            ),
            due: due.map(keyOf),
            strayed: progress.strayed,
          },
  };
};

export const takeOption = (
  progress: PinProgress,
  { pinned, metAgain }: PinsOnTheWay,
  { due }: PinnedMenu,
  selected: number,
  source: string,
): PinProgress => {
  const taken = due.findIndex(({ option }) => option === selected);
  const ahead = taken < 0 ? due : due.slice(0, taken);
  const waits = ({ option, source: gated }: DuePin) =>
    option === null && metAgain.has(gated);
  const closed = due.filter((pin) => !waits(pin)).map(keyOf);
  const spent =
    pinned.once.has(source) && progress.open.length > 0
      ? progress.open.filter((key) => key.startsWith(`${source}:`))
      : [];
  return {
    followed: taken < 0 ? progress.followed : joined(progress.followed, [due[taken]!.key]),
    lost: joined(
      progress.lost,
      ahead.filter((pin) => !waits(pin)).map(keyOf),
    ),
    passed: joined(
      without(progress.passed, due.map(keyOf)),
      ahead.filter(waits).map(keyOf),
    ),
    open: without(progress.open, [...closed, ...spent]),
    gated: [],
    strayed: progress.strayed,
  };
};

export const decisionGatesAt = (
  { pinned }: PinsOnTheWay,
  site: ProgramAddress,
  raised: readonly ProgramAddress[],
  menusBefore: () => readonly RouteChoice[],
): DueGates =>
  pinned.gates.has(site)
    ? dueGatesAt(pinned, site, raised, menusBefore)
    : { gates: [], yields: false };

export const meetGates = (
  progress: PinProgress,
  { gates }: DueGates,
  raised: readonly ProgramAddress[],
): PinProgress => {
  const met = gates.filter(
    ({ key }) => !progress.gated.some((gated) => gated.key === key),
  );
  return met.length === 0
    ? progress
    : {
        ...progress,
        gated: [
          ...progress.gated,
          ...met.map(({ key, source }) => ({
            key,
            source,
            before: raised.length,
          })),
        ],
      };
};

export const forceVerdict = (
  progress: PinProgress,
  { gates, yields }: DueGates,
  site: ProgramAddress,
  verdict: boolean,
): PinProgress => {
  const opens = gates.some((gate) => gate.verdict === verdict);
  const strayed = opens ? progress.strayed : [...progress.strayed, site];
  const [gate] = gates;
  if (yields || !gate || gate.verdict === verdict) {
    return { ...progress, strayed };
  }
  return {
    ...progress,
    strayed,
    lost: joined(progress.lost, [gate.key]),
    open: without(progress.open, [gate.key]),
    gated: progress.gated.filter(({ key }) => key !== gate.key),
  };
};

export const endProgress = (progress: PinProgress): PinProgress =>
  progress.passed.length === 0
    ? progress
    : { ...progress, lost: joined(progress.lost, progress.passed), passed: [] };
