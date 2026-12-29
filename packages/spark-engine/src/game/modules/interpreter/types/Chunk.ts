import type { TextEffectApplication } from "@impower/sparkdown/src/compiler/types";
import type { WithInstruction } from "../../../core/types/Instruction";

export interface Chunk {
  tag?: string;
  control?: string;
  target?: string;
  to?: string[];
  text?: string;
  assets?: string[];
  clauses?: {
    after?: number;
    over?: number;
    to?: number | string;
    at?: string;
    with?: string;
    using?: string;
    ease?: string;
    morph?: string;
    wait?: boolean;
    loop?: boolean;
    once?: boolean;
    mute?: boolean;
    unmute?: boolean;
    now?: boolean;
  };
  with?: WithInstruction[];

  shown?: boolean;
  inPrefix?: true;
  voicedSyllable?: boolean;
  punctuatedSyllable?: boolean;
  timingContinues?: boolean;
  pitch?: number;
  pitchMultiplier?: number;

  speed: number;

  duration: number;

  voiced?: boolean;
  yelled?: number;
  tilde?: boolean;

  raw?: boolean;

  centered?: number;
  bolded?: number;
  italicized?: number;
  underlined?: number;
  struck?: number;
  effects?: TextEffectApplication[];

  classes?: string[];
  look?: Record<string, string>;
}
