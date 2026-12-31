import type { Element } from "../classes/helpers/Element";
import type { PresenceMotion } from "../classes/messages/PresenceElementsMessage";
import type { StyleBend } from "../media/StyleImagePort";
import type { Animation } from "../types/Animation";
import type { HeldPresence } from "../utils/presenceRecords";
import type { BeatWait } from "./Composition";
import type { SwapTurn } from "./SwapGroups";

export type ContentKind = "text" | "image";

export type LeaveHide = (keepShown: boolean) => void;

export interface Leave {
  kind: ContentKind;
  hide: LeaveHide;
  moves: boolean;
  draws?: boolean;
  shownLater?: LeaveHide;
  stays?: boolean;
  returns?: boolean;
  turn?: SwapTurn;
}

export type RetirementHolder = "presence" | "beside" | "inside";

export interface Departure {
  gone?: ((cut?: boolean) => void)[];
}

export interface StandingPlace {
  owner: object;
  key: unknown;
}

export interface Retirement extends Departure {
  closes?: boolean;
  held: Set<string>;
  element: Element;
  epoch: number;
  root: Element | undefined;
  pins: readonly string[];
  holders?: Set<RetirementHolder>;
  swaps?: boolean;
  stays?: boolean;
  turn?: SwapTurn;
  place?: StandingPlace;
}

export interface RetirementOptions {
  pins?: readonly string[];
  holders?: readonly RetirementHolder[];
  swaps?: boolean;
  closes?: boolean;
  moves?: boolean;
  place?: StandingPlace;
}

export interface PictureExit extends Departure {
  elements: Element[];
  epoch: number;
}

export interface PresenceRecord extends HeldPresence {
  presence: PresenceMotion;
  leave?: Leave;
  retiring?: Retirement;
  bend?: StyleBend<BeatWait>;
  returns?: boolean;
}

export interface ElementEffect {
  element: Element;
  animations: Animation[];
}

export interface LayoutDeparture {
  place?: StandingPlace;
  pins?: readonly string[];
  styled: boolean;
  effects: ElementEffect[];
  after?: Promise<unknown>;
  inside?: readonly Departure[];
}
