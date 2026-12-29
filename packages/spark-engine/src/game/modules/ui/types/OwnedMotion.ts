import type { Element } from "../classes/helpers/Element";

export type MotionPhase = "leave" | "arrive";

export type PageTurn = (settled: boolean) => void;

export interface OwnedMotion {
  phase: MotionPhase;
  drops?: boolean;
  ahead?: boolean;
  turn?: boolean;
  hides?: Element[];
  shows?: Element[];
  together?: boolean;
  late?: boolean;
  closes?: boolean;
  started?: Promise<unknown>;
  start: () => Promise<unknown>;
  finish: () => void;
  settle: () => void;
}
