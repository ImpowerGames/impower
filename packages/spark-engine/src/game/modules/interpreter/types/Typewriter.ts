import { type Reference } from "../../../core/types/Reference";

export interface Typewriter extends Reference<"typewriter"> {
  fade_duration: number;
  letter_pause: number;
  start_after?: string;
  word_pause?: number;
  phrase_pause_scale: number;
  em_dash_pause_scale: number;
  punctuated_pause_scale: number;
  bold_pitch_scale: number;
  bold_pause_scale: number;
  italic_pitch_scale: number;
  italic_pause_scale: number;
  underline_pitch_scale: number;
  underline_pause_scale: number;
  strikethrough_pitch_scale: number;
  strikethrough_pause_scale: number;
  yelled_pitch_scale: number;
  yelled_pause_scale: number;
  lilt_pause_scale: number;
  min_syllable_length: number;
  voiced: string;
  yelled: string;
  punctuated: string;
  prefix: string;
  suffix: string;
  tilde_effect?: string;
  colon_effect?: string;
}
