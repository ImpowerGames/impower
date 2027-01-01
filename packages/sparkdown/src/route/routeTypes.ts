import type { SnapshotId, Vm } from "../vm";
import type { ProgramAddress } from "../compiler/types/programAddress";
import type { PinnedOptions } from "./routePins";

export interface SimulationError {
  message: string;
  type: number;
  location: {
    uri: string;
    range: {
      start: { line: number; character: number };
      end: { line: number; character: number };
    };
  };
}

export type SimulationFailure =
  | "timeout"
  | "exhausted"
  | "unroutable"
  | "diverged"
  | "errored";

export interface RoutePlan {
  from: string;
  to: ProgramAddress;
  steps: RouteStep[];
  decisions: RouteOverride[];
  conditions: { selected: boolean }[];
  choices: RouteChoice[];
  fallback?: true;
  pins?: string;
  played?: string;
  playedCut?: true;
}

export interface RouteChoice {
  options: string[];
  selected: number;
  sources?: string[];
}

export type SearchState = SnapshotId;

export interface Trail<T> {
  readonly prev: Trail<T> | null;
  readonly items: readonly T[];
  readonly count: number;
  readonly length: number;
}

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
  playedLeft: number;
  metPins: readonly string[];
  gatedPins: readonly string[];
  passedPins: readonly string[];
  route: number;
  work: number;
  continued?: true;
}

export interface ForkArrival {
  readonly forced: number;
  readonly left: number;
  readonly playedLeft: number;
  readonly metPins: readonly string[];
  readonly choices: Trail<RouteChoice> | null;
  readonly decisions: Trail<RouteOverride> | null;
}

export type ForkArrivals = Map<string, readonly ForkArrival[]>;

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
  costless?: true;
}

export interface ConditionOverride {
  kind: "condition";
  site: ProgramAddress;
  value: boolean;
  departs?: true;
  open?: true;
}

export interface ChoiceOverride {
  kind: "choice";
  site: ProgramAddress;
  value: string;
}

export interface RouteStart {
  readonly key: string;
  readonly enter: (vm: Vm) => void;
}

export interface SearchOptions {
  searchStrategy?: "bfs" | "dfs";
  maxSteps?: number;
  maxNodes?: number;
  searchTimeout?: number;
  stayWithinKnot?: boolean;
  pins?: PinnedOptions;
  played?: PinnedOptions;
  callerResetsStory?: boolean;
  resumeFrom?: RouteResumePoint;
  start?: RouteStart;
  levelZeroStore?: LevelZeroStore;
  callDepthLimit?: number;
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
  readonly snapshots: readonly SnapshotId[];
  readonly pinsMet: readonly string[];
  readonly cut: SearchCutReason | null;
  readonly stepsRemaining: number;
  readonly nodesRemaining: number;
  readonly decided: number;
  readonly spentSteps: number;
  readonly msRemaining: number;
  readonly arrivals: ReadonlyMap<string, readonly ForkArrival[]>;
  readonly nodesExpanded: number;
  readonly forkSitesSkipped: number;
  readonly errors: readonly SearchError[];
  readonly nodeErrored: boolean;
}

export interface LevelZeroTrace {
  chunks: Set<number>;
  moves: Map<number, Set<number>>;
  first: number | null;
  ends: Set<number>;
  last: number;
}

export interface SearchRunOptions {
  readonly steps: number;
  readonly limit: number;
  readonly target: ProgramAddress | null;
  readonly within: string | undefined;
  readonly tunnelAtBase: "error" | "end";
  readonly callDepthLimit: number;
}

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

export type SearchCutReason = "max-steps" | "max-nodes" | "timeout";

export type SearchEndReason =
  | "found"
  | SearchCutReason
  | "errored"
  | "exhausted";

export interface SearchError {
  message: string;
  address: ProgramAddress | null;
}

export type RunAhead =
  | { kind: "beat" }
  | { kind: "fin" | "out"; at: number | null }
  | { kind: "error"; message: string | null; at: number | null }
  | { kind: "unknown" };

export interface RunAheadOptions {
  readonly maxSteps?: number;
  readonly callDepthLimit?: number;
  readonly tunnelAtBase?: "error" | "end";
}
