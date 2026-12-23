import type { AnimationTiming } from "../../../spark-engine/src/game/modules/ui/types/AnimationTiming";
import { formatColor, isSafeCssEasing } from "@impower/sparkdown/src/compiler/syntax";
import type {
  TextEffect,
  TextEffectKeyframe,
  TextEffectLength,
} from "@impower/sparkdown/src/compiler/types";

const SAFE_EFFECT_NAME = /^[a-zA-Z0-9_-]+$/;
const VALID_UNITS: ReadonlySet<string> = new Set(["em", "%", "px"]);
const VALID_DIRECTIONS: ReadonlySet<string> = new Set([
  "normal",
  "reverse",
  "alternate",
  "alternate-reverse",
]);
const VALID_FILLS: ReadonlySet<string> = new Set([
  "none",
  "forwards",
  "backwards",
  "both",
  "auto",
]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isLength(value: unknown): value is TextEffectLength {
  return (
    value !== null &&
    typeof value === "object" &&
    isFiniteNumber((value as TextEffectLength).value) &&
    typeof (value as TextEffectLength).unit === "string" &&
    VALID_UNITS.has((value as TextEffectLength).unit)
  );
}

function formatLength(length: TextEffectLength): string {
  return `${length.value}${length.unit}`;
}

function formatOffsetPercent(offset: number): string {
  const pct = Math.round(offset * 1000000) / 10000;
  return `${pct}%`;
}

function resolveOffsets(keyframes: readonly TextEffectKeyframe[]): number[] {
  const len = keyframes.length;
  if (len === 0) return [];
  if (len === 1) {
    return [isFiniteNumber(keyframes[0]!.offset) ? keyframes[0]!.offset : 1];
  }
  const offsets: (number | null)[] = keyframes.map((kf) =>
    isFiniteNumber(kf.offset) ? kf.offset : null,
  );
  if (offsets[0] === null) offsets[0] = 0;
  if (offsets[len - 1] === null) offsets[len - 1] = 1;
  let lastDefined = 0;
  for (let i = 1; i < len; i += 1) {
    if (offsets[i] !== null) {
      const gap = i - lastDefined;
      if (gap > 1) {
        const start = offsets[lastDefined]!;
        const end = offsets[i]!;
        for (let j = 1; j < gap; j += 1) {
          offsets[lastDefined + j] = start + ((end - start) * j) / gap;
        }
      }
      lastDefined = i;
    }
  }
  return offsets as number[];
}

interface NormalizedTextEffectKeyframe {
  translate?: string;
  rotate?: string;
  scale?: string;
  opacity?: number;
  color?: string;
  easing?: string;
}

interface NormalizedTextEffectTiming {
  duration: number;
  delay: number;
  easing: string;
  iterations: number | "infinite";
  direction: NonNullable<AnimationTiming["direction"]>;
  fill: NonNullable<AnimationTiming["fill"]>;
  staggerDelay: number;
}

function normalizeTextEffectKeyframe(
  kf: TextEffectKeyframe,
): NormalizedTextEffectKeyframe {
  const normalized: NormalizedTextEffectKeyframe = {};
  if (kf.translate && isLength(kf.translate.x) && isLength(kf.translate.y)) {
    normalized.translate = `${formatLength(kf.translate.x)} ${formatLength(kf.translate.y)}`;
  }
  if (isFiniteNumber(kf.rotate)) {
    normalized.rotate = `${kf.rotate}deg`;
  }
  if (
    Array.isArray(kf.scale) &&
    kf.scale.length === 2 &&
    isFiniteNumber(kf.scale[0]) &&
    isFiniteNumber(kf.scale[1])
  ) {
    normalized.scale = `${kf.scale[0]} ${kf.scale[1]}`;
  }
  if (isFiniteNumber(kf.opacity)) {
    normalized.opacity = kf.opacity;
  }
  if (
    Array.isArray(kf.color) &&
    kf.color.length === 4 &&
    kf.color.every(isFiniteNumber)
  ) {
    normalized.color = formatColor(kf.color);
  }
  if (typeof kf.easing === "string" && isSafeCssEasing(kf.easing)) {
    normalized.easing = kf.easing.trim();
  }
  return normalized;
}

function normalizeTextEffectTiming(effect: TextEffect): NormalizedTextEffectTiming {
  const timing = effect.timing ?? {};
  return {
    duration: isFiniteNumber(timing.duration) ? timing.duration : 0,
    delay: isFiniteNumber(timing.delay) ? timing.delay : 0,
    easing:
      typeof timing.easing === "string" && isSafeCssEasing(timing.easing)
        ? timing.easing.trim()
        : "ease",
    iterations:
      timing.iterations === "infinite"
        ? "infinite"
        : isFiniteNumber(timing.iterations)
          ? timing.iterations
          : 1,
    direction:
      typeof timing.direction === "string" && VALID_DIRECTIONS.has(timing.direction)
        ? (timing.direction as NonNullable<AnimationTiming["direction"]>)
        : "normal",
    fill:
      typeof timing.fill === "string" && VALID_FILLS.has(timing.fill)
        ? (timing.fill as NonNullable<AnimationTiming["fill"]>)
        : "both",
    staggerDelay: isFiniteNumber(timing.stagger_delay) ? timing.stagger_delay : 0,
  };
}

function formatKeyframeDeclarations(kf: TextEffectKeyframe): string[] {
  const normalized = normalizeTextEffectKeyframe(kf);
  const decls: string[] = [];
  if (normalized.translate !== undefined) {
    decls.push(`translate: ${normalized.translate};`);
  }
  if (normalized.rotate !== undefined) {
    decls.push(`rotate: ${normalized.rotate};`);
  }
  if (normalized.scale !== undefined) {
    decls.push(`scale: ${normalized.scale};`);
  }
  if (normalized.opacity !== undefined) {
    decls.push(`opacity: ${normalized.opacity};`);
  }
  if (normalized.color !== undefined) {
    decls.push(`color: ${normalized.color};`);
  }
  if (normalized.easing !== undefined) {
    decls.push(`animation-timing-function: ${normalized.easing};`);
  }
  return decls;
}

export function isFiniteTextEffect(effect: TextEffect | undefined): boolean {
  if (!effect) return false;
  const iterations = effect.timing?.iterations;
  return (
    iterations !== "infinite" &&
    (iterations == null || isFiniteNumber(iterations))
  );
}

export function getTextEffectKeyframes(effect: TextEffect): Keyframe[] {
  const keyframes = effect?.keyframes;
  if (!keyframes || keyframes.length === 0) return [];
  const offsets = resolveOffsets(keyframes);
  return keyframes.map((kf, i) => {
    const normalized = normalizeTextEffectKeyframe(kf);
    const frame: Keyframe = { offset: offsets[i]! };
    if (normalized.translate !== undefined) {
      frame["translate"] = normalized.translate;
    }
    if (normalized.rotate !== undefined) {
      frame["rotate"] = normalized.rotate;
    }
    if (normalized.scale !== undefined) {
      frame["scale"] = normalized.scale;
    }
    if (normalized.opacity !== undefined) {
      frame["opacity"] = normalized.opacity;
    }
    if (normalized.color !== undefined) {
      frame["color"] = normalized.color;
    }
    if (normalized.easing !== undefined) {
      frame.easing = normalized.easing;
    }
    return frame;
  });
}

export function getTextEffectTiming(
  effect: TextEffect,
  after: number,
  letterIndex: number,
): AnimationTiming {
  const { duration, delay, easing, iterations, direction, fill, staggerDelay } =
    normalizeTextEffectTiming(effect);
  return {
    duration,
    delay: after + delay + letterIndex * staggerDelay,
    easing,
    iterations,
    direction,
    fill,
  };
}

export function getTextEffectStylesheet(
  effects: Iterable<[string, TextEffect]> | Record<string, TextEffect>,
  scope?: string,
): string {
  const entries = (
    Symbol.iterator in effects
      ? Array.from(effects as Iterable<[string, TextEffect]>)
      : Object.entries(effects)
  ).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const blocks: string[] = [];
  for (const [name, effect] of entries) {
    if (!SAFE_EFFECT_NAME.test(name)) continue;
    const keyframes = effect?.keyframes;
    if (!keyframes || keyframes.length === 0) continue;
    const { duration, delay, easing, iterations, direction, fill, staggerDelay } =
      normalizeTextEffectTiming(effect);
    if (iterations !== "infinite") {
      if (scope) {
        blocks.push(`${scope} .textletter .texteffect-${name} {\n  display: inline-block;\n}`);
      } else {
        blocks.push(`.texteffect-${name} {\n  display: inline-block;\n}`);
      }
      continue;
    }
    const offsets = resolveOffsets(keyframes);
    const stops: string[] = [];
    for (let i = 0; i < keyframes.length; i += 1) {
      const decls = formatKeyframeDeclarations(keyframes[i]!);
      stops.push(`  ${formatOffsetPercent(offsets[i]!)} { ${decls.join(" ")} }`);
    }
    blocks.push(`@keyframes texteffect-${name} {\n${stops.join("\n")}\n}`);
    if (scope) {
      blocks.push(`${scope} .textletter .texteffect-${name} {\n  display: inline-block;\n}`);
    }
    const effectSelector = scope ? `${scope} .texteffect-${name}` : `.texteffect-${name}`;
    blocks.push(
      [
        `${effectSelector} {`,
        ...(scope ? [] : [`  display: inline-block;`]),
        `  animation-name: texteffect-${name};`,
        `  animation-duration: ${duration}s;`,
        `  animation-timing-function: ${easing};`,
        `  animation-iteration-count: ${iterations};`,
        `  animation-direction: ${direction};`,
        `  animation-fill-mode: ${fill};`,
        `  animation-delay: calc(${delay}s - var(--letter-index, 0) * ${staggerDelay}s);`,
        `}`,
      ].join("\n"),
    );
  }
  return blocks.join("\n");
}
