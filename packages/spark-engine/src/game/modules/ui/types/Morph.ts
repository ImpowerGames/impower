import { type Reference } from "../../../core/types/Reference";

export type MorphBlend = "morph" | "fade" | "cut" | "scale";
export type MorphFallback = "fade" | "cut" | "scale";
export type MorphMethod = "match" | "bend" | "trace";

export interface MorphPolicy {
  blend?: MorphBlend;
  method?: MorphMethod;
  fallback?: MorphFallback;
  depth?: string;
  spread?: string | number;
}

export interface MorphLayer extends MorphPolicy {
  partner?: string | string[];
}

export interface MorphTiming {
  trigger?: "appear" | "speech" | "change";
  sync?: "none" | "beep";
  duration: number;
  delay: number;
  easing: string;
  frame_rate: number;
  iterations: number | "infinite";
  direction: "normal" | "reverse" | "alternate" | "alternate-reverse";
  iteration_delay_min?: number;
  iteration_delay_max?: number;
}

export interface MorphReplayBlock {
  from?: string | number;
  to?: string | number;
  chance?: string | number;
  count?: number;
  delay_min?: number;
  delay_max?: number;
}

export interface MorphPose {
  state?: string;
  translate?: string | number;
  rotate?: string | number;
  scale?: string | number;
  transform?: string;
  transform_origin?: string | number;
  opacity?: number | string;
}

export interface MorphKeyframe {
  offset?: number;
  [container: string]: MorphPose | number | undefined;
}

export interface MorphClip {
  between: string[];
  targets: string[];
  spread?: string | number;
}

export interface MorphPaint {
  targets: string[];
  state: string;
  when?: string;
  fill?: string;
  stroke?: string;
  opacity?: string | number;
  span?: string | number;
}

export interface Morph extends Reference<"morph">, MorphPolicy {
  layers: Record<string, MorphLayer>;
  keyframes: MorphKeyframe[];
  timing: MorphTiming;
  replay?: MorphReplayBlock | MorphReplayBlock[];
  clips: MorphClip[];
  paints?: MorphPaint[];
  rest?: Record<string, { state: string }>;
  when?: string | string[];
  unless?: string | string[];
  default?: boolean;
}
