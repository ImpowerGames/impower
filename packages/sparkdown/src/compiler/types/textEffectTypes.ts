export type TextEffectLengthUnit = "em" | "%" | "px";

export interface TextEffectLength {
  value: number;
  unit: TextEffectLengthUnit;
}

export interface TextEffectTranslate {
  x: TextEffectLength;
  y: TextEffectLength;
}

export type TextEffectColor = [number, number, number, number];

export interface TextEffectKeyframe {
  offset?: number;
  easing?: string;
  translate?: TextEffectTranslate;
  rotate?: number;
  scale?: [number, number];
  opacity?: number;
  color?: TextEffectColor;
}

export type TextEffectDirection =
  | "normal"
  | "reverse"
  | "alternate"
  | "alternate-reverse";

export type TextEffectFill = "none" | "forwards" | "backwards" | "both" | "auto";

export interface TextEffectTiming {
  duration: number;
  delay: number;
  easing: string;
  iterations: number | "infinite";
  direction: TextEffectDirection;
  fill: TextEffectFill;
  stagger_delay: number;
}

export interface TextEffect {
  $type: "texteffect";
  $name: string;
  $extends?: string;
  keyframes: TextEffectKeyframe[];
  timing: TextEffectTiming;
}

export interface TextEffectApplication {
  name: string;
  index: number;
}
