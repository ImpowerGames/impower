import { formatColor } from "@impower/sparkdown/src/compiler/syntax";
import type {
  TextEffect,
  TextEffectKeyframe,
  TextEffectLength,
} from "@impower/sparkdown/src/compiler/types";

function isLength(value: unknown): value is TextEffectLength {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as TextEffectLength).value === "number" &&
    Number.isFinite((value as TextEffectLength).value) &&
    typeof (value as TextEffectLength).unit === "string"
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
    return [typeof keyframes[0]!.offset === "number" ? keyframes[0]!.offset : 1];
  }
  const offsets: (number | null)[] = keyframes.map((kf) =>
    typeof kf.offset === "number" ? kf.offset : null,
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
  if (typeof kf.rotate === "number" && Number.isFinite(kf.rotate)) {
    decls.push(`rotate: ${kf.rotate}deg;`);
  }
  if (
    Array.isArray(kf.scale) &&
    kf.scale.length === 2 &&
    typeof kf.scale[0] === "number" &&
    typeof kf.scale[1] === "number"
  ) {
    decls.push(`scale: ${kf.scale[0]} ${kf.scale[1]};`);
  }
  if (typeof kf.opacity === "number" && Number.isFinite(kf.opacity)) {
    decls.push(`opacity: ${kf.opacity};`);
  }
  if (
    Array.isArray(kf.color) &&
    kf.color.length === 4 &&
    kf.color.every((c) => typeof c === "number" && Number.isFinite(c))
  ) {
    decls.push(`color: ${formatColor(kf.color)};`);
  }
  if (typeof kf.easing === "string" && kf.easing.trim()) {
    decls.push(`animation-timing-function: ${kf.easing};`);
  }
  return decls;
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
    const keyframes = effect?.keyframes;
    if (!keyframes || keyframes.length === 0) continue;
    const offsets = resolveOffsets(keyframes);
    const stops: string[] = [];
    for (let i = 0; i < keyframes.length; i += 1) {
      const decls = formatKeyframeDeclarations(keyframes[i]!);
      stops.push(`  ${formatOffsetPercent(offsets[i]!)} { ${decls.join(" ")} }`);
    }
    const timing = effect.timing ?? {};
    const duration = typeof timing.duration === "number" ? timing.duration : 0;
    const delay = typeof timing.delay === "number" ? timing.delay : 0;
    const easing = timing.easing ?? "ease";
    const iterations =
      timing.iterations === "infinite"
        ? "infinite"
        : typeof timing.iterations === "number"
          ? timing.iterations
          : 1;
    const direction = timing.direction ?? "normal";
    const fill = timing.fill ?? "both";
    const staggerDelay =
      typeof timing.stagger_delay === "number" ? timing.stagger_delay : 0;
    const staggerOp = iterations === "infinite" ? "-" : "+";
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
        `  animation-delay: calc(${delay}s ${staggerOp} var(--letter-index, 0) * ${staggerDelay}s);`,
        `}`,
      ].join("\n"),
    );
  }
  return blocks.join("\n");
}
