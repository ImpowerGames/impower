import type {
  TextEffect,
  TextEffectColor,
  TextEffectKeyframe,
  TextEffectLength,
} from "@impower/sparkdown/src/compiler/types";
import type { AnimationTiming } from "../../../spark-engine/src/game/modules/ui/types/AnimationTiming";

const formatLength = (length: TextEffectLength): string =>
  `${length.value}${length.unit}`;

const formatColor = ([r, g, b, a]: TextEffectColor): string => {
  const red = Math.round(Math.max(0, Math.min(255, r)));
  const green = Math.round(Math.max(0, Math.min(255, g)));
  const blue = Math.round(Math.max(0, Math.min(255, b)));
  const alpha = Math.round(Math.max(0, Math.min(1, a)) * 1000) / 1000 || 0;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
};

export const textEffectKeyframeToWebKeyframe = (
  keyframe: TextEffectKeyframe,
): Keyframe => {
  const converted: Keyframe = {};
  if (keyframe.offset != null) {
    converted.offset = keyframe.offset;
  }
  if (keyframe.easing != null) {
    converted.easing = keyframe.easing;
  }
  if (keyframe.translate != null) {
    converted["translate"] = `${formatLength(keyframe.translate.x)} ${formatLength(keyframe.translate.y)}`;
  }
  if (keyframe.rotate != null) {
    converted["rotate"] = `${keyframe.rotate}deg`;
  }
  if (keyframe.scale != null) {
    converted["scale"] = `${keyframe.scale[0]} ${keyframe.scale[1]}`;
  }
  if (keyframe.opacity != null) {
    converted["opacity"] = String(keyframe.opacity);
  }
  if (keyframe.color != null) {
    converted["color"] = formatColor(keyframe.color);
  }
  return converted;
};

export const textEffectToWebKeyframes = (effect: TextEffect): Keyframe[] =>
  (effect.keyframes ?? [])
    .filter((keyframe): keyframe is TextEffectKeyframe => Boolean(keyframe))
    .map(textEffectKeyframeToWebKeyframe);

export const textEffectTimingForLetter = (
  effect: TextEffect,
  index: number,
): AnimationTiming => {
  const timing = effect.timing ?? {
    duration: 0,
    delay: 0,
    easing: "ease",
    iterations: 1,
    direction: "normal",
    fill: "both",
    stagger_delay: 0,
  };
  const isLooping = timing.iterations === "infinite";
  const stagger = timing.stagger_delay ?? 0;
  const baseDelay = timing.delay ?? 0;
  const delay = isLooping
    ? baseDelay - index * stagger
    : baseDelay + index * stagger;
  return {
    duration: timing.duration ?? 0,
    delay: delay === 0 ? 0 : delay,
    easing: timing.easing ?? "ease",
    iterations: timing.iterations ?? 1,
    direction: timing.direction ?? "normal",
    fill: timing.fill ?? "both",
  };
};
