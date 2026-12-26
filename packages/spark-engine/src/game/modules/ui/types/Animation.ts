import { type Reference } from "../../../core/types/Reference";
import { type AnimationTiming } from "./AnimationTiming";

export interface AnimationKeyframe {
  offset?: number | string;
  composite?: "accumulate" | "add" | "auto" | "replace";
  [property: string]: any;
}

export interface Animation extends Reference<"animation"> {
  target: Reference<"layer">;
  keyframes: AnimationKeyframe[];
  timing: AnimationTiming;
}
