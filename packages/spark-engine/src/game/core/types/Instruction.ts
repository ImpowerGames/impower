import type { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { TextEffectApplication } from "@impower/sparkdown/src/compiler/types";

export interface IInstruction {
  control?: string;
  after?: number;
  afterIsBeatOffset?: true;
  over?: number;
  ease?: string;
  wait?: boolean;
}

/** `[[load NAME]]` (and every `load` arrow): preload the scene and/or world
 *  named NAME behind the loading layout before the story goes on. */
export interface LoadInstruction extends IInstruction {
  name: string;
  /** Transition for opening and closing the loading layout (`using` clause). */
  using?: string;
}

/** `[[play NAME]]`: play the video NAME full screen, above every layout, until
 *  it ends or the player skips it. */
export interface CutsceneInstruction extends IInstruction {
  name: string;
  /** Plays until the player skips it (`loop` clause). */
  loop?: boolean;
  /** Silences the video's sound (`mute` clause). */
  mute?: boolean;
  /** Transition for showing and hiding the cutscene (`using` clause). */
  using?: string;
}

export interface TextInstruction extends IInstruction {
  text: string;
  wordsAfter?: number;
  replace?: true;
  classes?: string[];
  effects?: TextEffectApplication[];
  style?: {
    position?: string;
    inset?: string;
    "text-weight"?: string;
    "text-style"?: string;
    "text-decoration-line"?: string;
    "text-align"?: string;
    "white-space"?: string;
    background_color?: string;
    display?: string;
    [property: string]: string | number | undefined;
  };
}

export interface WithInstruction {
  name: string;
  after?: number;
  afterIsBeatOffset?: true;
  over?: number;
  ease?: string;
  loop?: boolean;
  once?: boolean;
  kept?: true;
}

export interface ImageInstruction extends IInstruction {
  control: "show" | "hide" | "animate";
  startsWithLine?: true;
  place?: "hold" | "take";
  assets?: string[];
  with?: WithInstruction[];
  using?: string;
  morph?: string;
  at?: string;
  to?: string;
  speaker?: string;
  /** `loop`, `once` and `mute` as written: they apply to a video name, which
   *  loops unless `once` is written. */
  loop?: boolean;
  once?: boolean;
  mute?: boolean;
  style?: {
    position?: string;
    inset?: string;
  };
}

export interface AudioInstruction extends IInstruction {
  control: "play" | "start" | "stop" | "fade" | "queue" | "await";
  assets?: string[];
  now?: boolean;
  loop?: boolean;
  to?: number;
}

export interface LayoutInstruction extends IInstruction {
  control: LayoutVerb;
  name: string;
  carry?: (string | number | null)[];
  /** For `navigate` (`[[navigate <screen> to <layout>]]`): the screen to route
   *  within. Closing is scoped to open layouts in this screen; layouts in other
   *  screens (and uncategorized layouts) are left untouched. */
  screen?: string;
  with?: WithInstruction[];
  using?: string;
  auto?: true;
}

export type Instruction =
  | TextInstruction
  | ImageInstruction
  | AudioInstruction
  | LayoutInstruction;
