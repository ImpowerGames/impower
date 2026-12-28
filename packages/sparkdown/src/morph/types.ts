import type { PlainText, Worded } from "../compiler/types/diagnosticTypes";

export const MORPH_BAKE_FORMAT = 30;

export const MORPH_DEFAULT_FRAME_RATE = 60;

export type MorphBlend = "morph" | "fade" | "cut" | "scale";
export type MorphFallback = "fade" | "cut" | "scale";
export type MorphMethodName = "match" | "bend" | "trace";

export interface MorphPolicy {
  blend?: MorphBlend;
  method?: MorphMethodName;
  fallback?: MorphFallback;
  depth?: string;
  spread?: number;
  partner?: string[];
}

export interface MorphRecipe {
  name: string;
  blend: MorphBlend;
  method?: MorphMethodName;
  fallback: MorphFallback;
  depth?: string;
  spread?: number;
  layers: Record<string, MorphPolicy>;
  keyframes: { offset: number; states: Record<string, string> }[];
  rest?: Record<string, string>;
  clips: { between: string[]; targets: string[]; spread?: number }[];
  paints?: MorphPaintEntry[];
  motion?: string[];
}

export interface MorphPaintEntry {
  targets: string[];
  state: string;
  when?: string;
  fill?: string;
  stroke?: string;
  opacity?: number;
  span: number;
}

export interface MorphRef {
  morphs: string[];
  key: string;
  image: string;
  selection: string;
  groups: string[];
  src?: string;
  layered?: true;
  recipes?: Record<string, string>;
  source?: string;
}

export interface MorphTiming {
  trigger?: "appear" | "speech" | "change";
  sync?: "none" | "beep";
  duration: number;
  delay: number;
  easing: string;
  frame_rate?: number;
  iterations: number | "infinite";
  direction: "normal" | "reverse" | "alternate" | "alternate-reverse";
  iteration_delay_min?: number;
  iteration_delay_max?: number;
  replay?: MorphReplay[];
}

export interface MorphReplay {
  from: number;
  to: number;
  chance: number;
  count: number;
  delay_min?: number;
  delay_max?: number;
}

export interface MorphConditions {
  when?: string[];
  unless?: string[];
}

export const MORPH_PICK_NONE = "none";

export type MorphChangePoses = Partial<Record<"from" | "to", Record<string, string>>>;

export interface MorphProgramChannel {
  recipes: Record<string, string>;
  variants: Record<string, MorphRef[]>;
  conditions?: Record<string, MorphConditions>;
  speech?: Record<string, { default?: true }>;
  change?: Record<string, MorphChangePoses>;
  picks?: Record<string, Record<string, MorphRef[]>>;
}

export type MorphDiagnosticCode =
  | "method-failed"
  | "missing-method"
  | "pairing-count"
  | "edge-not-bend"
  | "edge-missing"
  | "edge-compound"
  | "aperture-ambiguous"
  | "aperture-unpaired"
  | "aperture-degenerate"
  | "clip-self-dependent"
  | "target-missing"
  | "mixed-groups"
  | "unsupported-transform"
  | "unsupported-element"
  | "resource-missing"
  | "source-unreadable"
  | "inactive-variant"
  | "depth-ignored"
  | "spread-ignored"
  | "paint-target-missing"
  | "partner-missing"
  | "motion-ignored";

export interface MorphDiagnosticPlace {
  uri?: string;
  morphs: string[];
  layer?: string;
  path?: string;
}

export type MorphBakeDiagnostic = MorphDiagnosticPlace & { variant?: string } & Worded<{
    code: MorphDiagnosticCode;
    severity: "warning" | "error";
    message: PlainText;
  }>;

export interface MorphPart {
  kind: "static" | "live";
  svg: string;
}

export interface MorphFrames {
  count: number;
  segmentCounts: number[];
  closed: boolean[];
  lines?: boolean;
  frames: number[][];
}

export interface MorphGeometryRef {
  index: number;
  reversed: boolean;
}

export type MorphTransition =
  | {
      kind: "morph";
      from: string;
      to: string;
      draw: string;
      shared: boolean;
      frames: MorphGeometryRef;
      paint?: MorphPaint;
      gradients?: { fill?: MorphGradientBlend; stroke?: MorphGradientBlend };
      partner?: true;
      spread?: number;
      overshoot?: true | "above" | "below";
    }
  | { kind: "fade"; from?: string; to?: string; spread?: number }
  | { kind: "cut"; from?: string; to?: string }
  | { kind: "scale"; node: string; draw: string; direction: "shrink" | "grow"; frames: MorphGeometryRef; spread?: number }
  | { kind: "hold"; node: string };

export type MorphColor = [number, number, number, number];

export interface MorphPaint {
  fill?: [MorphColor, MorphColor];
  stroke?: [MorphColor, MorphColor];
  "fill-opacity"?: [number, number];
  "stroke-opacity"?: [number, number];
  opacity?: [number, number];
}

export interface MorphGradient {
  kind: "linear" | "radial";
  units: "userSpaceOnUse" | "objectBoundingBox";
  spread: "pad" | "reflect" | "repeat";
  geometry: number[];
  transform: number[];
  stops: [number, MorphColor][];
}

export interface MorphGradientBlend {
  id: string;
  ends: [MorphGradient, MorphGradient];
}

export interface MorphPaintBase {
  fill?: MorphColor;
  stroke?: MorphColor;
  opacity?: number;
}

export interface MorphPaintPose {
  group: string;
  state: string;
  span: number;
  fill?: MorphColor;
  stroke?: MorphColor;
  opacity?: number;
  nodes: Record<string, MorphPaintBase>;
  tracks: {
    segment: number;
    draw: string;
    ends: { fill?: [MorphColor, MorphColor]; stroke?: [MorphColor, MorphColor]; opacity?: [number, number] };
  }[];
}

export interface MorphClipFrames {
  clip: number;
  loops: MorphGeometryRef;
  reach?: { aperture: string; loops: number[] }[];
}

export interface MorphSegment {
  group: string;
  from: { offset: number; state: string };
  to: { offset: number; state: string };
  transitions: MorphTransition[];
  clips: MorphClipFrames[];
  shapes?: Record<string, string>;
  carry?: { from?: Record<string, string>; to?: Record<string, string> };
  spread?: Record<string, number>;
}

export interface MorphClipTarget {
  clip: number;
  aperture: string;
  matrix: number[];
  spread?: number;
}

export type MorphSpreadFill =
  | { fill: MorphColor; "fill-opacity": number }
  | { gradient: string; alpha: number; "fill-opacity": number };

export interface MorphSpreadNode {
  outline: string;
  mask?: string;
  evenodd?: true;
  grow?: MorphSpreadFill;
}

export interface MorphArtifact {
  format: number;
  key: string;
  morphs: string[];
  groups: Record<string, string>;
  variant?: string;
  status: "live" | "static";
  viewBox?: string;
  preserveAspectRatio?: string;
  width?: string;
  height?: string;
  rest: string;
  rests?: Record<string, string>;
  idPrefix: string;
  parts: MorphPart[];
  visibility: Record<string, Record<string, string[]>>;
  schedules: Record<string, { offset: number; state: string }[]>;
  segments: MorphSegment[];
  frames: MorphFrames[];
  apertures: number[][][][];
  apertureEdges: number[][][][][];
  clipTargets: MorphClipTarget[];
  paints?: MorphPaintPose[];
  spreads?: Record<string, MorphSpreadNode>;
  diagnostics: MorphBakeDiagnostic[];
}
