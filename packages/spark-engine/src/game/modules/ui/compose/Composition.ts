import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import type { Element } from "../classes/helpers/Element";
import type { WordStarts } from "../classes/messages/StartWordsMessage";
import type { SweepReconcileParams } from "../classes/messages/SweepReconcileMessage";
import type { OwnedMotion, PageTurn } from "../types/OwnedMotion";
import type { StandingScreen } from "../types/StandingScreen";
import type { LineStart } from "../utils/togetherMotions";

export interface AnsweredStarts extends WordStarts {
  lag?: number;
}

export interface WordsAsked {
  writes: readonly IMessage[];
  answer: Promise<AnsweredStarts | undefined>;
  entry?: boolean;
}

export interface BeatWait {
  time: number;
  hold: number;
  lag: number;
  number: number;
  wordless?: boolean;
  turns?: boolean;
  pages?: PageTurn[];
  entersInTurn?: boolean;
  entersAfterLeave?: boolean;
  started?: boolean;
  asks: WordsAsked[];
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
  turning?: boolean;
  messages: IMessage[];
  realizing: { done: boolean }[];
  afterSent: ((number?: number) => void)[];
  starts: LineStart;
  created: WeakSet<Element>;
  expected: (string | number)[];
  ending?: boolean;
  heldForBeat?: boolean;
  closing?: NotificationMessage<string, SweepReconcileParams>;
  time?: number;
  sweep?: boolean;
  swap?: boolean;
  settled?: boolean;
  passes?: boolean;
  after?: string[];
  source?: ScriptLocation;
  standing?: StandingScreen;
  empty?: { text: Set<Element>; image: Set<Element> };
  bending?: Element[];
  settledStyleElements?: Element[];
}

export const closeStartingScreen = (
  c: Composition | undefined,
  flush: () => void,
  opening: (messages: readonly IMessage[]) => Pick<SweepReconcileParams, "openingPictures">,
): void => {
  if (c?.heldForBeat && c.closing) {
    flush();
    c.messages.push({ ...c.closing, params: { ...c.closing.params, ...opening(c.messages) } } as typeof c.closing);
    c.closing = undefined;
    c.created = new WeakSet();
  }
};
