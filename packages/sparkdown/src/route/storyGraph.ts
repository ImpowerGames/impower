import type { ProgramAddress } from "../compiler/types/programAddress";
import {
  runFaithfulNode,
  type FaithfulSearch,
  type ForkPoint,
} from "./faithfulStep";
import { newLevel, searchBudgetExhausted } from "./routeCandidates";
import type { PinsOnTheWay } from "./pinsOnTheWay";
import {
  dueGatesAt,
  pinnedAtMenu,
  pinnedOfferKey,
  playedLeftAt,
  type DueGate,
} from "./routePins";
import { extendTrail, flattenTrail, lastOfTrail } from "./routeTrail";
import type {
  RouteChoice,
  RouteOverride,
  RouteStep,
  RunResult,
  SearchNode,
  Trail,
} from "./routeTypes";
import { faithfulBudget, lastSearchStats } from "./searchRunner";

export interface RouteTrails {
  readonly steps: Trail<RouteStep> | null;
  readonly decisions: Trail<RouteOverride> | null;
  readonly conditions: Trail<{ selected: boolean }> | null;
}

export interface StoryLanding {
  readonly node: StoryNode;
  readonly entry: RouteTrails;
}

export interface StoryEdge {
  readonly departs: boolean;
  readonly strays: number;
  readonly rank: number;
  readonly opens: PinKeys;
  readonly choice?: RouteChoice;
  readonly pin?: string;
  readonly pinsLeft: number;
  readonly playedLeft: number;
  readonly exit: RouteTrails | null;
  readonly land: () => StoryLanding | null;
}

export interface StoryNode {
  readonly edges: readonly StoryEdge[];
  readonly gates: readonly DueGate[];
  readonly owed: number;
  readonly arrival: RouteTrails | null;
}

type PinKeys = readonly string[];

interface StoryRun {
  readonly forks: RunFork[];
  readonly exits: Map<ProgramAddress, RunExit[]>;
  readonly met: MetOptions;
  first: StoryLanding | null;
}

interface RunFork extends RouteTrails {
  readonly site: ProgramAddress;
  readonly gates: readonly DueGate[];
}

interface RunExit {
  readonly fork: number;
  readonly node: () => SearchNode;
  readonly drop: () => void;
}

interface RunPlace {
  readonly run: StoryRun;
  readonly fork: number;
}

interface MetOptions {
  readonly offered: ReadonlyMap<string, number>;
  readonly picked: ReadonlySet<string>;
  readonly owed: readonly PinKeys[];
}

const NO_TRAILS: RouteTrails = { steps: null, decisions: null, conditions: null };

const DEAD_END: StoryNode = { edges: [], gates: [], owed: 0, arrival: null };

const NOTHING_MET: MetOptions = {
  offered: new Map(),
  picked: new Set(),
  owed: [],
};

const PASSES_KEPT = 8;

const opensFor = (
  gates: readonly DueGate[],
  verdict: boolean | undefined,
): PinKeys =>
  gates.flatMap((gate) => (gate.verdict === verdict ? [gate.key] : []));

const strayedAt = (
  owed: readonly PinKeys[],
  pin: string | undefined,
): number =>
  owed.filter((opened) => pin === undefined || !opened.includes(pin)).length;

export class StoryGraph {
  protected readonly _places = new Map<string, RunPlace>();

  protected readonly _landings = new Map<StoryRun, Map<number, StoryLanding | null>>();

  protected _isFrozen = false;

  constructor(
    protected readonly _search: FaithfulSearch,
    protected readonly _pins: PinsOnTheWay,
    protected readonly _played: PinsOnTheWay,
  ) {}

  get isCut(): boolean {
    return this._search.budget.cut !== null;
  }

  get isFrozen(): boolean {
    return this._isFrozen;
  }

  freeze(): void {
    this._isFrozen = true;
  }

  enter(start: SearchNode): StoryLanding | null {
    const met = flattenTrail(start.choices).reduce(
      (before, { sources = [], selected }) =>
        this.metAfter(before, sources, selected),
      NOTHING_MET,
    );
    return this.follow({ ...start, choices: null }, met);
  }

  protected metAfter(
    { offered, picked }: MetOptions,
    sources: readonly string[],
    selected: number,
  ): MetOptions {
    const owed: readonly PinKeys[] = [];
    const isTracked = (source: string) =>
      this._pins.pinned.offers.has(source) ||
      this._played.pinned.offers.has(source);
    const tracked = sources.filter(isTracked);
    if (tracked.length === 0) {
      return { offered, picked, owed };
    }
    const source = sources[selected]!;
    return {
      offered: new Map([
        ...offered,
        ...tracked.map(
          (option) => [option, (offered.get(option) ?? 0) + 1] as const,
        ),
      ]),
      picked: this._pins.pinned.once.has(source)
        ? new Set([...picked, source])
        : picked,
      owed,
    };
  }

  protected metKey({ offered, picked, owed }: MetOptions): string {
    const counts = [this._pins, this._played].map(({ recurring }) =>
      [...recurring.offers].map(([source, offers]) =>
        Math.min(offered.get(source) ?? 0, Math.max(...offers)),
      ),
    );
    const spent = [...picked].filter((source) => this._pins.metAgain.has(source));
    return [...counts, spent.sort(), owed.join(";")].join("|");
  }

  protected follow(start: SearchNode, met: MetOptions): StoryLanding | null {
    const run: StoryRun = { forks: [], exits: new Map(), met, first: null };
    const { budget } = this._search;
    const { stepsRemaining } = budget;
    const end = this.runToEnd(run, start) ?? DEAD_END;
    if (stepsRemaining - budget.stepsRemaining >= faithfulBudget.steps) {
      this.keepLastPasses(run);
    }
    this.link(run, end);
    return run.first;
  }

  protected keepLastPasses({ exits }: StoryRun): void {
    for (const passes of exits.values()) {
      for (const { drop } of passes.splice(0, passes.length - 1)) {
        drop();
      }
    }
  }

  protected runToEnd(run: StoryRun, start: SearchNode): StoryNode | null {
    const { met } = run;
    const metKey = this.metKey(met);
    let joined: RunPlace | undefined;
    const search: FaithfulSearch = {
      ...this._search,
      claim: (point) => {
        const key = `${point.site}|${point.key}|${metKey}`;
        joined = this._places.get(key);
        run.forks.push(this.forkAt(point, met));
        if (joined) {
          lastSearchStats.forkSitesSkipped += 1;
          return false;
        }
        this._places.set(key, { run, fork: run.forks.length - 1 });
        return true;
      },
    };
    let node = start;
    while (true) {
      const result = this.runNode(run, search, node);
      const [next] = result?.branches ?? [];
      if (next?.route === node.route) {
        node = next;
        continue;
      }
      if (result?.hitTarget) {
        const { steps, decisions, conditions } = result;
        return {
          edges: [],
          gates: [],
          owed: met.owed.length,
          arrival: {
            steps: extendTrail(null, steps),
            decisions: extendTrail(null, decisions),
            conditions: extendTrail(null, conditions),
          },
        };
      }
      if (joined) {
        return this.joinNode(run.forks.at(-1)!, joined);
      }
      return result && this.branchNode(run, result.branches);
    }
  }

  protected runNode(
    { forks, exits }: StoryRun,
    search: FaithfulSearch,
    node: SearchNode,
  ): RunResult | null {
    search.budget.nodesRemaining -= 1;
    lastSearchStats.nodesExpanded += 1;
    try {
      return runFaithfulNode(
        search,
        node,
        newLevel(0),
        (_, { site, node: leave, state }) => {
          const passes = exits.get(site) ?? [];
          if (passes.length === PASSES_KEPT) {
            passes.pop()!.drop();
          }
          passes.push({
            fork: forks.length - 1,
            node: leave,
            drop: () => search.states.drop(state),
          });
          exits.set(site, passes);
        },
      );
    } catch {
      return null;
    }
  }

  protected forkAt(
    { site, raised, ...trails }: ForkPoint,
    { offered, picked }: MetOptions,
  ): RunFork {
    const { pinned } = this._pins;
    return {
      site,
      ...trails,
      gates: dueGatesAt(pinned, site, raised, offered, picked),
    };
  }

  protected link(run: StoryRun, end: StoryNode): void {
    const landings = new Map<number, StoryLanding | null>();
    let node = end;
    let last = run.forks.length;
    const isDead = (at: StoryNode) => at.edges.length === 0 && !at.arrival;
    const landAt = (at: StoryNode, fork: number): StoryLanding | null =>
      isDead(at) ? null : { node: at, entry: run.forks[fork] ?? NO_TRAILS };
    const exits = [...run.exits.values()].flat();
    for (const exit of exits.sort((a, b) => b.fork - a.fork)) {
      for (let fork = last - 1; fork > exit.fork; fork -= 1) {
        landings.set(fork, landAt(node, fork));
      }
      last = exit.fork + 1;
      node = this.forkNode(run, exit, node);
    }
    for (let fork = last - 1; fork >= 0; fork -= 1) {
      landings.set(fork, landAt(node, fork));
    }
    this._landings.set(run, landings);
    run.first = isDead(node) ? null : { node, entry: NO_TRAILS };
  }

  protected forkNode(
    { forks, met }: StoryRun,
    { fork, node }: RunExit,
    natural: StoryNode,
  ): StoryNode {
    const { gates } = forks[fork]!;
    const departure = node();
    const { value } = lastOfTrail(departure.decisions)!;
    const opened = opensFor(gates, Boolean(value));
    const opens = opened.some((pin) => strayedAt(met.owed, pin) === 0)
      ? opened
      : [];
    const shutBy = (chosen: boolean) =>
      gates.filter(({ verdict }) => verdict !== chosen).length;
    return {
      gates,
      owed: met.owed.length,
      arrival: null,
      edges: [
        {
          departs: false,
          strays: 0,
          rank: 0,
          opens: opensFor(gates, !value),
          pinsLeft: shutBy(!value),
          playedLeft: 0,
          exit: null,
          land: () =>
            natural.edges.length === 0 && !natural.arrival
              ? null
              : { node: natural, entry: NO_TRAILS },
        },
        {
          departs: true,
          strays: opens.length > 0 ? 0 : 1,
          rank: 1,
          opens,
          pinsLeft: shutBy(Boolean(value)),
          playedLeft: 0,
          exit: forks[fork]!,
          land: this.landing(
            departure,
            opens.length > 0 ? { ...met, owed: [...met.owed, opens] } : met,
          ),
        },
      ],
    };
  }

  protected joinNode(
    exit: RouteTrails,
    { run, fork }: RunPlace,
  ): StoryNode {
    return {
      gates: [],
      owed: run.met.owed.length,
      arrival: null,
      edges: [
        {
          departs: false,
          strays: 0,
          rank: 0,
          opens: [],
          pinsLeft: 0,
          playedLeft: 0,
          exit,
          land: () => this._landings.get(run)?.get(fork) ?? null,
        },
      ],
    };
  }

  protected branchNode(
    { forks, met }: StoryRun,
    branches: readonly SearchNode[],
  ): StoryNode {
    const menu = lastOfTrail(branches[0]?.choices ?? null);
    const gates = menu ? [] : (forks.at(-1)?.gates ?? []);
    const sources = menu?.sources ?? [];
    const pinned = pinnedAtMenu(this._pins.pinned, sources, met.offered);
    const played = pinnedAtMenu(this._played.pinned, sources, met.offered);
    return {
      gates,
      owed: met.owed.length,
      arrival: null,
      edges: branches.map((branch, option) => {
        const { steps, decisions, conditions } = branch;
        const source = sources[option];
        const pin =
          source !== undefined && pinned.includes(option)
            ? pinnedOfferKey(source, (met.offered.get(source) ?? 0) + 1)
            : undefined;
        const opens = opensFor(gates, lastOfTrail(conditions)?.selected);
        const shut = menu ? pinned.length : gates.length - opens.length;
        return {
          departs: false,
          strays: menu ? strayedAt(met.owed, pin) : 0,
          rank: option,
          opens,
          pinsLeft: pin === undefined ? shut : 0,
          playedLeft: menu ? playedLeftAt(played, option) : 0,
          ...(menu ? { choice: lastOfTrail(branch.choices)! } : {}),
          ...(pin === undefined ? {} : { pin }),
          exit: {
            steps,
            decisions: decisions!.prev,
            conditions: menu ? conditions : conditions!.prev,
          },
          land: this.landing(
            branch,
            menu ? this.metAfter(met, sources, option) : met,
          ),
        };
      }),
    };
  }

  protected landing(
    node: SearchNode,
    met: MetOptions,
  ): () => StoryLanding | null {
    let landed: StoryLanding | null | undefined;
    return () => {
      if (landed === undefined) {
        if (this._isFrozen || searchBudgetExhausted(this._search.budget)) {
          return null;
        }
        const decision = lastOfTrail(node.decisions)!;
        landed = this.follow(
          {
            ...node,
            steps: null,
            decisions: extendTrail(null, [decision]),
            conditions:
              decision.kind === "condition"
                ? extendTrail(null, [{ selected: decision.value }])
                : null,
            choices: null,
          },
          met,
        );
      }
      return landed;
    };
  }
}
