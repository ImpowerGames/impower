import type { ProgramAddress } from "../compiler/types/programAddress";
import { isWithin, type PinArrival } from "./pinProgress";
import {
  beatenBy,
  compareRoutes,
  type RouteCandidate,
} from "./routeCandidates";
import type { SearchNode } from "./routeTypes";

const left = (
  keys: readonly string[],
  ignored: readonly string[],
): readonly string[] => keys.filter((key) => !ignored.includes(key));

const departuresOf = ({ plan }: RouteCandidate): ReadonlySet<ProgramAddress> =>
  new Set(
    plan.decisions.flatMap((decision) =>
      decision.kind === "condition" && decision.departs ? [decision.site] : [],
    ),
  );

const compareFull = (a: RouteCandidate, b: RouteCandidate): number =>
  a.forced - b.forced ||
  b.pins.followed.length - a.pins.followed.length ||
  compareRoutes(a.plan, b.plan);

const firstBy = (
  candidates: readonly RouteCandidate[],
  compare: (a: RouteCandidate, b: RouteCandidate) => number,
): RouteCandidate | undefined =>
  candidates.reduce<RouteCandidate | undefined>(
    (first, candidate) =>
      !first || compare(candidate, first) < 0 ? candidate : first,
    undefined,
  );

const arrivalKey = ({ followed, lost, due, strayed }: PinArrival): string =>
  [followed, lost, due, strayed].map((part) => part.join(",")).join("|");

export class PinRanking {
  protected _mostStrayed: number;

  protected readonly _arrivals = new Map<string, PinArrival>();

  protected readonly _candidates: RouteCandidate[] = [];

  protected readonly _departures = new Map<
    RouteCandidate,
    ReadonlySet<ProgramAddress>
  >();

  protected _settled?: { readonly lost: number; readonly route: RouteCandidate | null };

  constructor(usual: RouteCandidate) {
    this._mostStrayed = usual.pins.strayed.length;
  }

  arrive(arrival: PinArrival): void {
    const key = arrivalKey(arrival);
    if (!this._arrivals.has(key)) {
      this._arrivals.set(key, arrival);
      this._settled = undefined;
    }
  }

  add(candidate: RouteCandidate): void {
    this._candidates.push(candidate);
    this._mostStrayed = Math.min(
      this._mostStrayed,
      candidate.pins.strayed.length,
    );
    this._departures.set(candidate, departuresOf(candidate));
    this._settled = undefined;
  }

  prunes(node: SearchNode): boolean {
    const { lost, followed, open } = node.pins;
    return this._candidates.some(
      ({ pins, forced, plan }) =>
        forced <= node.forced &&
        isWithin(pins.lost, lost) &&
        isWithin(followed, pins.followed) &&
        isWithin(open, pins.followed) &&
        (forced < node.forced ||
          pins.lost.length < lost.length ||
          beatenBy(node, plan)),
    );
  }

  mayFollowMore(route: RouteCandidate, { pins }: SearchNode): boolean {
    const { followed, open, gated, strayed } = pins;
    const met = [...followed, ...gated.map(({ key }) => key)];
    return (
      !isWithin(met, route.pins.followed) &&
      isWithin(route.pins.followed, [...followed, ...open]) &&
      (strayed.length <= this._mostStrayed || this.strays(strayed, route))
    );
  }

  mayFindMore(route: RouteCandidate): boolean {
    return [...this._arrivals.values()].some(
      ({ due, followed, strayed }) =>
        strayed.length <= this._mostStrayed &&
        !this.strays(strayed, route) &&
        due.some(
          (key) =>
            !route.pins.followed.includes(key) &&
            !this.reachesLineWith([...followed, key]),
        ),
    );
  }

  settled(lost: number): RouteCandidate | null {
    if (this._settled?.lost !== lost) {
      let route: RouteCandidate | undefined;
      for (const ignored of [[], ...this.lostUpTo(lost)]) {
        route ??= this.fullWithout(ignored);
      }
      this._settled = { lost, route: route ?? null };
    }
    return this._settled.route;
  }

  protected strays(
    strayed: readonly ProgramAddress[],
    route: RouteCandidate,
  ): boolean {
    const departures = this._departures.get(route)!;
    return strayed.every((site) => departures.has(site));
  }

  protected reachesLineWith(keys: readonly string[]): boolean {
    return this._candidates.some(
      ({ pins }) =>
        pins.strayed.length <= this._mostStrayed &&
        isWithin(keys, pins.followed),
    );
  }

  protected lostUpTo(most: number): (readonly string[])[] {
    const sets = new Map<string, readonly string[]>();
    const losing = this._candidates.filter(
      ({ pins }) => pins.lost.length > 0 && pins.lost.length <= most,
    );
    losing.sort(
      (a, b) => a.pins.lost.length - b.pins.lost.length || compareFull(a, b),
    );
    for (const { pins } of losing) {
      sets.set([...pins.lost].sort().join(","), pins.lost);
    }
    return [...sets.values()];
  }

  pick(): RouteCandidate | null {
    for (let ignored: readonly string[] = []; ; ) {
      const full = this.fullWithout(ignored);
      if (full) {
        return full;
      }
      const least = this.leastLost(ignored);
      const more = least
        ? left(least.pins.lost, ignored)
        : this.unfollowed(ignored);
      if (more.length === 0) {
        return (
          firstBy(
            this._candidates,
            (a, b) =>
              b.pins.followed.length - a.pins.followed.length ||
              compareFull(a, b),
          ) ?? null
        );
      }
      ignored = [...ignored, ...more];
    }
  }

  protected unfollowed(ignored: readonly string[]): readonly string[] {
    const due = new Set([...this._arrivals.values()].flatMap((at) => at.due));
    return left([...due], ignored).filter(
      (key) => !this._candidates.some(({ pins }) => pins.followed.includes(key)),
    );
  }

  protected leastLost(
    ignored: readonly string[],
  ): RouteCandidate | undefined {
    const count = ({ pins }: RouteCandidate) => left(pins.lost, ignored).length;
    return firstBy(
      this._candidates.filter((candidate) => count(candidate) > 0),
      (a, b) => count(a) - count(b) || compareFull(a, b),
    );
  }

  protected fullWithout(
    ignored: readonly string[],
  ): RouteCandidate | undefined {
    const arrivals = [...this._arrivals.values()].flatMap(
      ({ lost, due, followed, strayed }) => {
        const [first, ...others] = left(due, ignored);
        if (first === undefined || !isWithin(lost, ignored)) {
          return [];
        }
        const sparing =
          strayed.length <= this._mostStrayed
            ? [first, ...others].find((key) =>
                this.reachesLineWith([...followed, key]),
              )
            : undefined;
        return [
          { keys: left([...followed, first], ignored), strayed },
          ...(sparing === undefined
            ? []
            : [{ keys: left([...followed, sparing], ignored), strayed: [] }]),
        ];
      },
    );
    return firstBy(
      this._candidates.filter((candidate) => {
        const followed = left(candidate.pins.followed, ignored);
        return (
          isWithin(candidate.pins.lost, ignored) &&
          !arrivals.some(
            ({ keys, strayed }) =>
              keys.length > followed.length &&
              isWithin(followed, keys) &&
              this.strays(strayed, candidate),
          )
        );
      }),
      compareFull,
    );
  }
}
