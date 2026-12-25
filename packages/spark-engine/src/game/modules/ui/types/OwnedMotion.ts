import type { Element } from "../classes/helpers/Element";

export type MotionPhase = "leave" | "move" | "arrive";

export interface OwnedMotion {
  phase: MotionPhase;
  removes?: boolean;
  drops?: boolean;
  ahead?: boolean;
  hides?: Element[];
  shows?: Element[];
  together?: boolean;
  late?: boolean;
  resumes?: boolean;
  closes?: boolean;
  started?: Promise<unknown>;
  start: () => Promise<unknown>;
  finish: () => void;
  settle: () => void;
}
