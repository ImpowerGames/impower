import type { ProgramAddress } from "../compiler/types/programAddress";
import type { ProgramRoot } from "../program/ProgramRoot";
import type { Diagnostic, RunResult as VmRunResult, Verdict, Vm } from "../vm";
import type { PinnedOptions } from "./routePins";
import type {
  RouteOverride,
  SearchEndReason,
  SearchError,
  SearchOptions,
  SearchRunOptions,
} from "./routeTypes";

export const faithfulBudget = {
  nodes: 4_096,
  steps: 150_000,
  total: 600_000,
  timeoutMs: 20_000,
  pinShare: 4,
  pinNodes: 2048,
};

export const RUN_TURN_STEPS = 16_384;

export const CALL_DEPTH_LIMIT = 5_000;

export const DEFAULT_MAX_STEPS = 2_000_000;

export const DEFAULT_MAX_NODES = 100_000;

export const DEFAULT_SEARCH_TIMEOUT = 30_000;

export interface PlayedSearchStats {
  nodesExpanded: number;
  stepsUsed: number;
  cut: boolean;
}

export const lastSearchStats: {
  nodesExpanded: number;
  stepsUsed: number;
  forkSitesSkipped: number;
  exhaustedBudget: boolean;
  endReason: SearchEndReason;
  errors: SearchError[];
  playedSearch: PlayedSearchStats | null;
} = {
  nodesExpanded: 0,
  stepsUsed: 0,
  forkSitesSkipped: 0,
  exhaustedBudget: false,
  endReason: "exhausted",
  errors: [],
  playedSearch: null,
};

export const resetSearchStats = (): void => {
  lastSearchStats.nodesExpanded = 0;
  lastSearchStats.stepsUsed = 0;
  lastSearchStats.forkSitesSkipped = 0;
  lastSearchStats.exhaustedBudget = false;
  lastSearchStats.endReason = "exhausted";
  lastSearchStats.errors = [];
  lastSearchStats.playedSearch = null;
};

export const now = (): number =>
  typeof performance !== "undefined" && performance.now
    ? performance.now()
    : Date.now();

export const verdictOf = (override: RouteOverride): Verdict =>
  override.kind === "condition"
    ? { kind: "condition", site: override.site, value: override.value }
    : { kind: "choice", site: override.site, choice: Number(override.value) };

export const routeVerdicts = (
  decisions: readonly RouteOverride[],
  fromDecision = 0,
): Verdict[] =>
  (fromDecision > 0 ? decisions.slice(fromDecision) : decisions).map(verdictOf);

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
  options?.stayWithinKnot !== false
    ? from.split(".")[0] || undefined
    : undefined;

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

export const followsNaturally = (
  root: ProgramRoot,
  pinned: PinnedOptions,
  site: ProgramAddress,
): boolean => !pinned.gates.has(site) && root.functionAt(site);
