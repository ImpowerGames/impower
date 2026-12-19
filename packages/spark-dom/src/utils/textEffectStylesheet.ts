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

function formatKeyframeDeclarations(kf: TextEffectKeyframe): string[] {
  const decls: string[] = [];
  if (kf.translate && isLength(kf.translate.x) && isLength(kf.translate.y)) {
    decls.push(`translate: ${formatLength(kf.translate.x)} ${formatLength(kf.translate.y)};`);
  }
  if (isFiniteNumber(kf.rotate)) {
    decls.push(`rotate: ${kf.rotate}deg;`);
  }
  if (
    Array.isArray(kf.scale) &&
    kf.scale.length === 2 &&
    isFiniteNumber(kf.scale[0]) &&
    isFiniteNumber(kf.scale[1])
  ) {
    decls.push(`scale: ${kf.scale[0]} ${kf.scale[1]};`);
  }
  if (isFiniteNumber(kf.opacity)) {
    decls.push(`opacity: ${kf.opacity};`);
  }
  if (
    Array.isArray(kf.color) &&
    kf.color.length === 4 &&
    kf.color.every(isFiniteNumber)
  ) {
    decls.push(`color: ${formatColor(kf.color)};`);
  }
  if (typeof kf.easing === "string" && isSafeCssEasing(kf.easing)) {
    decls.push(`animation-timing-function: ${kf.easing.trim()};`);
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
    const frame: Keyframe = { offset: offsets[i]! };
    if (kf.translate && isLength(kf.translate.x) && isLength(kf.translate.y)) {
      frame["translate"] = `${formatLength(kf.translate.x)} ${formatLength(kf.translate.y)}`;
    }
    if (isFiniteNumber(kf.rotate)) {
      frame["rotate"] = `${kf.rotate}deg`;
    }
    if (
      Array.isArray(kf.scale) &&
      kf.scale.length === 2 &&
      isFiniteNumber(kf.scale[0]) &&
      isFiniteNumber(kf.scale[1])
    ) {
      frame["scale"] = `${kf.scale[0]} ${kf.scale[1]}`;
    }
    if (isFiniteNumber(kf.opacity)) {
      frame["opacity"] = kf.opacity;
    }
    if (
      Array.isArray(kf.color) &&
      kf.color.length === 4 &&
      kf.color.every(isFiniteNumber)
    ) {
      frame["color"] = formatColor(kf.color);
    }
    if (typeof kf.easing === "string" && isSafeCssEasing(kf.easing)) {
      frame.easing = kf.easing.trim();
    }
    return frame;
  });
}

export function getTextEffectTiming(
  effect: TextEffect,
  after: number,
  letterIndex: number,
): AnimationTiming {
  const timing = effect.timing ?? {};
  const duration = isFiniteNumber(timing.duration) ? timing.duration : 0;
  const delay = isFiniteNumber(timing.delay) ? timing.delay : 0;
  const easing =
    typeof timing.easing === "string" && isSafeCssEasing(timing.easing)
      ? timing.easing.trim()
      : "ease";
  const iterations =
    timing.iterations === "infinite"
      ? "infinite"
      : isFiniteNumber(timing.iterations)
        ? timing.iterations
        : 1;
  const direction =
    typeof timing.direction === "string" && VALID_DIRECTIONS.has(timing.direction)
      ? (timing.direction as AnimationTiming["direction"])
      : "normal";
  const fill =
    typeof timing.fill === "string" && VALID_FILLS.has(timing.fill)
      ? (timing.fill as AnimationTiming["fill"])
      : "both";
  const staggerDelay = isFiniteNumber(timing.stagger_delay)
    ? timing.stagger_delay
    : 0;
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
    const timing = effect.timing ?? {};
    const iterations =
      timing.iterations === "infinite"
        ? "infinite"
        : isFiniteNumber(timing.iterations)
          ? timing.iterations
          : 1;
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
    const duration = isFiniteNumber(timing.duration) ? timing.duration : 0;
    const delay = isFiniteNumber(timing.delay) ? timing.delay : 0;
    const easing =
      typeof timing.easing === "string" && isSafeCssEasing(timing.easing)
        ? timing.easing.trim()
        : "ease";
    const direction =
      typeof timing.direction === "string" && VALID_DIRECTIONS.has(timing.direction)
        ? timing.direction
        : "normal";
    const fill =
      typeof timing.fill === "string" && VALID_FILLS.has(timing.fill)
        ? timing.fill
        : "both";
    const staggerDelay = isFiniteNumber(timing.stagger_delay)
      ? timing.stagger_delay
      : 0;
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
