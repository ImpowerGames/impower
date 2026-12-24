import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import type { Element } from "../classes/helpers/Element";
import type { OwnedMotion } from "../types/OwnedMotion";
import type { StandingScreen } from "../types/StandingScreen";
import type { LineStart } from "../utils/togetherMotions";

export interface BeatWait {
  time: number;
  hold: number;
  lag: number;
  number: number;
  presenting: boolean;
  composition?: Composition;
  held: IMessage[];
  motions: OwnedMotion[];
  leavePlayed?: boolean;
  swapping?: boolean;
  swapSent?: boolean;
  cut?: boolean;
  cutPending?: boolean;
  afterLeave?: (() => void)[];
  joins?: Promise<void>[];
  arriving?: boolean;
  entering?: Element[];
  staged?: WeakSet<Element>;
  settledBySent?: boolean;
  settling: Promise<void>;
  settle: () => void;
  resolve: (time: number | null) => void;
}

export type TakenMessage = { by: "alone" } | { by: "composition"; result: unknown };

export type CompositionKind = "display" | "beat";

export interface Composition {
  kind: CompositionKind;
  number: number;
  beat?: BeatWait;
  adopted?: BeatWait;
  messages: IMessage[];
  realizing: { done: boolean }[];
  afterSent: (() => void)[];
  starts: LineStart;
  expected: (string | number)[];
  ending?: boolean;
  heldForBeat?: boolean;
  time?: number;
  sweep?: boolean;
  swap?: boolean;
  settled?: boolean;
  after?: string[];
  source?: ScriptLocation;
  standing?: StandingScreen;
  empty?: { text: Set<Element>; image: Set<Element> };
  bending?: Element[];
  settledStyleElements?: Element[];
}
