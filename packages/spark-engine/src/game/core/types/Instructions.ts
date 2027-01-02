import type {
AudioInstruction,
CutsceneInstruction,
ImageInstruction,
LoadInstruction,
LayoutInstruction,
TextInstruction,
} from "./Instruction";
import type { ScriptLocation } from "./ScriptLocation";

export type BeatKind =
  | "action"
  | "dialogue"
  | "title"
  | "heading"
  | "transition"
  | "choice";

export interface BeatSpeaker {
  name: string;
  parenthetical: string;
  character?: string;
}

export interface BeatSpeech {
  character: string;
  spans: [number, number][];
  beeps?: number[];
  voiced?: true;
}

export interface SurroundingReads {
  branches: (number | null)[];
  props: (string | number | null | false)[][];
  params: Record<string, string | number | boolean>[];
  shows?: boolean[];
  drawn?: (number[] | null)[];
}

export interface ClearReading {
  on: string[];
  off: string[];
  got?: string[];
  failed?: true;
}

export interface Instructions {
  kind?: BeatKind;
  speaker?: BeatSpeaker;
  variant?: string;
  speech?: BeatSpeech;
  options?: string[];
  source?: ScriptLocation;
  load?: LoadInstruction[];
  /** `[[play NAME]]` cutscenes. The interpreter queues each one as a beat of
   *  its own, so a beat the Coordinator runs holds at most one. */
  cutscene?: CutsceneInstruction[];
  text?: Record<string, TextInstruction[]>;
  writes?: Record<string, TextInstruction[]>;
  image?: Record<string, ImageInstruction[]>;
  imageOrder?: string[];
  audio?: Record<string, AudioInstruction[]>;
  layout?: LayoutInstruction[];
  /** How many of the leading `layout` events come from the screen line above
   *  this beat, which a preview joins to it. They are applied before the beat
   *  clears the screen, as they are when the line above plays by itself. */
  layoutsAbove?: number;
  passedLayouts?: string[];
  choices?: string[];
  uuids?: string[];
  auto?: boolean;
  pause?: number;
  waits?: true;
  timed?: true;
  onward?: true;
  gatherEnds?: true;
  /** Present on a beat queued again for a run that starts on it (#1606):
   *  it waits for the player whatever it holds, though the beat as it first
   *  ran may have advanced on its own. */
  hold?: boolean;
  around?: Record<string, SurroundingReads>;
  clears?: Record<string, ClearReading>;
  /** Present on a beat that carries on in the box the beat before it left
   *  (`A .. >` then `.. B`): for each text target, how many of its leading events that
   *  box already shows. They are written at once, and only the rest is
   *  revealed with the typewriter. The beat keeps the pictures and the `sound`
   *  and `voice` audio already playing. Empty on a beat with no text of its
   *  own (pictures, sound or a load while the box waits), which leaves the
   *  box's text on the page. */
  extended?: Record<string, number>;
  wordsAfter?: number;
  end: number;
}
