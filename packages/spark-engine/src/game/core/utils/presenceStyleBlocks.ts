import { mayResizeBox, namesTransition, resizesBox, timesTransition } from "./boxSizeStyles";
import { innerTargets, styleParts } from "./styleParts";
import { layoutsReached, listedLayouts, walkLayoutTree } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";

export type PresenceStyleMotion = "show" | "hide";

export interface PresenceLooks extends Record<PresenceStyleMotion, boolean> {
  layout: boolean;
  resize: boolean;
  arrivalResize: boolean;
}

export interface PresenceScope {
  layout?: string;
}

type Sparkle = SparkProgram["sparkle"];

const PRESENCE_BLOCKS: Record<PresenceStyleMotion, RegExp> = {
  show: /@(?:initial|show)(?![\p{L}\p{N}_-])/u,
  hide: /@hide(?![\p{L}\p{N}_-])/u,
};

const NO_LOOKS: PresenceLooks = { show: false, hide: false, layout: false, resize: false, arrivalResize: false };

const NAMES_LAYOUT = /(^|[\s,])layout([\s,]|$)/;

const scopeLooksCache = new WeakMap<object, WeakMap<object, Map<string, PresenceLooks>>>();

const WAITING_INDICATOR = "continuemark";

const reachesNone = (name: string, keys: readonly string[], held: ReadonlySet<string>): boolean =>
  innerTargets(name, keys)?.every((words) => words.some((word) => !held.has(word))) === true;

const looksOfStyle = (name: string, style: unknown, held: ReadonlySet<string>): PresenceLooks => {
  const looks: PresenceLooks = { ...NO_LOOKS };
  let timesPresence = false;
  let sizesPresence = false;
  const visit = (value: unknown, presence: boolean, within: boolean, keys: readonly string[]) => {
    if (value == null || typeof value !== "object") {
      return;
    }
    const named = within || namesTransition(value);
    for (const [key, inner] of Object.entries(value)) {
      const path = [...keys, key];
      if (inner != null && typeof inner === "object" && reachesNone(name, path, held)) {
        continue;
      }
      if (typeof inner === "string" && key.includes("transition") && NAMES_LAYOUT.test(inner)) {
        looks.layout = true;
      }
      const resizes = mayResizeBox(key, inner, named);
      if (presence && timesTransition(key)) {
        timesPresence ||= resizes;
      } else {
        looks.resize ||= resizes;
        looks.arrivalResize ||= presence && resizes;
      }
      sizesPresence ||= presence && resizesBox(key);
      if (inner == null || typeof inner !== "object") {
        continue;
      }
      for (const motion of ["show", "hide"] as const) {
        if (PRESENCE_BLOCKS[motion].test(key)) {
          looks[motion] = true;
        }
      }
      visit(inner, presence || PRESENCE_BLOCKS.show.test(key) || PRESENCE_BLOCKS.hide.test(key), named, path);
    }
  };
  visit(style, false, false, []);
  looks.resize ||= timesPresence && sizesPresence;
  looks.arrivalResize ||= sizesPresence;
  return looks;
};

const layoutNames = (sparkle: Sparkle, layout: string): Set<string> => {
  const names = new Set([layout]);
  walkLayoutTree(sparkle, layout, ({ node }) => {
    for (const name of [node.tag, ...node.classes]) {
      if (name !== WAITING_INDICATOR) {
        names.add(name);
      }
    }
  });
  return names;
};

const namesUnder = (sparkle: NonNullable<Sparkle>, layout: string): Set<string> => {
  const layouts = sparkle.layouts ?? {};
  const listOf = (name: string) => listedLayouts(name, layouts[name]?.children, (entry) => Object.hasOwn(layouts, entry));
  return new Set([layout, ...layoutsReached(listOf, layout)].flatMap((name) => [...layoutNames(sparkle, name)]));
};

export const presenceLooks = (
  sparkle: Sparkle | undefined,
  styles: Record<string, unknown> | undefined,
  { layout }: PresenceScope,
): PresenceLooks => {
  if (!sparkle || !styles || !layout) {
    return NO_LOOKS;
  }
  let bySparkle = scopeLooksCache.get(styles);
  if (!bySparkle) {
    bySparkle = new WeakMap();
    scopeLooksCache.set(styles, bySparkle);
  }
  let cache = bySparkle.get(sparkle);
  if (!cache) {
    cache = new Map();
    bySparkle.set(sparkle, cache);
  }
  let looks = cache.get(layout);
  if (!looks) {
    looks = { ...NO_LOOKS };
    const held = namesUnder(sparkle, layout);
    for (const name of layoutNames(sparkle, layout)) {
      if (name.startsWith("$") || !Object.hasOwn(styles, name)) {
        continue;
      }
      const own = looksOfStyle(name, styles[name], held);
      looks.show ||= own.show;
      looks.hide ||= own.hide;
      looks.layout ||= own.layout;
      looks.resize ||= own.resize;
      looks.arrivalResize ||= own.arrivalResize;
    }
    cache.set(layout, looks);
  }
  return looks;
};

const ZERO_TIME = /^\s*0+(?:\.0+)?\s*(?:m?s)?\s*$/i;
const ZERO_NUMBER = /^\s*0+(?:\.0+)?\s*$/;
const INFINITE_WORD = /(?:^|[\s,])infinite(?:[\s,]|$)/i;
const ZERO_ITERATION_TOKEN = /(?:^|\s)0+(?:\.0+)?(?:\s|$)/;

const splitTopLevelCommas = (value: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")" && depth > 0) {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      const part = value.slice(start, i).trim();
      if (part) {
        parts.push(part);
      }
      start = i + 1;
    }
  }
  const tail = value.slice(start).trim();
  if (tail) {
    parts.push(tail);
  }
  return parts;
};

const toPropText = (val: unknown): string | undefined => {
  if (typeof val === "string") {
    return val.trim();
  }
  if (typeof val === "number") {
    return String(val);
  }
  return undefined;
};

const hasNonZeroTime = (part: string): boolean => {
  const times = part.match(/\b\d+(?:\.\d+)?m?s\b/gi);
  return Boolean(times && times.some((t) => !ZERO_TIME.test(t)));
};

interface TransitionItem {
  active: boolean;
  durationNonZero: boolean;
}

const DEFAULT_TRANSITION_SPEC: readonly TransitionItem[] = [
  { active: true, durationNonZero: false },
];

const mergeTransitionSpec = (
  obj: Record<string, unknown>,
  inherited: readonly TransitionItem[],
): TransitionItem[] => {
  let items: TransitionItem[] = inherited.map((item) => ({ ...item }));
  for (const [key, raw] of Object.entries(obj)) {
    const val = toPropText(raw);
    if (val === undefined) {
      continue;
    }
    if (key === "transition") {
      if (!val || val.toLowerCase() === "none") {
        items = [{ active: false, durationNonZero: false }];
      } else {
        const parts = splitTopLevelCommas(val);
        items =
          parts.length === 0
            ? [{ active: false, durationNonZero: false }]
            : parts.map((part) => {
                if (part.toLowerCase() === "none") {
                  return { active: false, durationNonZero: false };
                }
                return {
                  active: true,
                  durationNonZero: hasNonZeroTime(part),
                };
              });
      }
    } else if (key === "transition_property" || key === "transition-property") {
      const props = splitTopLevelCommas(val).map((p) => p.toLowerCase());
      if (props.length === 0) {
        items = [{ active: false, durationNonZero: false }];
      } else {
        const prev = items;
        items = props.map((p, i) => ({
          active: p !== "none",
          durationNonZero: prev.length > 0 ? prev[i % prev.length]!.durationNonZero : false,
        }));
      }
    } else if (key === "transition_duration" || key === "transition-duration") {
      const durs = splitTopLevelCommas(val).map((p) => !ZERO_TIME.test(p));
      for (let i = 0; i < items.length; i += 1) {
        items[i]!.durationNonZero = durs.length > 0 ? durs[i % durs.length]! : false;
      }
    }
  }
  return items;
};

const isFinitePositiveCount = (token: string): boolean =>
  !INFINITE_WORD.test(token) && !ZERO_NUMBER.test(token);

const hasFiniteAnimation = (obj: Record<string, unknown>): boolean => {
  interface AnimItem {
    active: boolean;
    durationNonZero: boolean;
    finite: boolean;
  }
  let items: AnimItem[] = [];
  let written: { durs?: boolean[]; counts?: boolean[] } = {};
  for (const [key, raw] of Object.entries(obj)) {
    const val = toPropText(raw);
    if (val === undefined) {
      continue;
    }
    if (key === "animation") {
      written = {};
      if (!val || val.toLowerCase() === "none") {
        items = [];
      } else {
        items = splitTopLevelCommas(val).map((part) => {
          if (part.toLowerCase() === "none") {
            return { active: false, durationNonZero: false, finite: false };
          }
          return {
            active: true,
            durationNonZero: hasNonZeroTime(part),
            finite: !INFINITE_WORD.test(part) && !ZERO_ITERATION_TOKEN.test(part),
          };
        });
      }
    } else if (key === "animation_name" || key === "animation-name") {
      const names = splitTopLevelCommas(val).map((n) => n.toLowerCase());
      const prev = items;
      items = names.map((n, i) => ({
        active: n !== "none",
        durationNonZero: prev[i % prev.length]?.durationNonZero ?? written.durs?.[i % written.durs.length] ?? false,
        finite: prev[i % prev.length]?.finite ?? written.counts?.[i % written.counts.length] ?? true,
      }));
    } else if (key === "animation_duration" || key === "animation-duration") {
      const durs = splitTopLevelCommas(val).map((p) => !ZERO_TIME.test(p));
      written.durs = durs;
      for (let i = 0; i < items.length; i += 1) {
        items[i]!.durationNonZero = durs.length > 0 ? durs[i % durs.length]! : false;
      }
    } else if (
      key === "animation_iteration_count" ||
      key === "animation-iteration-count" ||
      key === "animation_iterations" ||
      key === "animation-iterations" ||
      key === "iterations"
    ) {
      const counts = splitTopLevelCommas(val).map(isFinitePositiveCount);
      written.counts = counts;
      for (let i = 0; i < items.length; i += 1) {
        items[i]!.finite = counts.length > 0 ? counts[i % counts.length]! : true;
      }
    }
  }
  return items.some((item) => item.active && item.durationNonZero && item.finite);
};

const ANIMATION_KEY = /^(animation|iterations$)/;

const animationOf = (style: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(style).filter(([key]) => ANIMATION_KEY.test(key)));

const leavingTransition = (style: Record<string, unknown>): TransitionItem[] =>
  Object.entries(style)
    .filter(([key, inner]) => inner && typeof inner === "object" && PRESENCE_BLOCKS.hide.test(key))
    .reduce(
      (spec, [, block]) => mergeTransitionSpec(block as Record<string, unknown>, spec),
      mergeTransitionSpec(style, DEFAULT_TRANSITION_SPEC),
    );

const styleHasFiniteHideMotion = (style: Record<string, unknown>, beside: readonly Record<string, unknown>[]): boolean => {
  let hideMotion = false;
  const visit = (value: Record<string, unknown>, inherited: readonly TransitionItem[]) => {
    const effective = mergeTransitionSpec(value, inherited);
    for (const [key, inner] of Object.entries(value)) {
      if (!inner || typeof inner !== "object") {
        continue;
      }
      const block = inner as Record<string, unknown>;
      if (PRESENCE_BLOCKS.hide.test(key)) {
        const animates = Object.keys(block).some((name) => ANIMATION_KEY.test(name));
        if (
          mergeTransitionSpec(block, effective).some((item) => item.active && item.durationNonZero) ||
          (animates && [{}, ...beside].some((other) => hasFiniteAnimation({ ...animationOf(other), ...block })))
        ) {
          hideMotion = true;
        }
      }
      visit(block, effective);
    }
  };
  visit(style, DEFAULT_TRANSITION_SPEC);
  for (const other of beside) {
    if (other !== style) {
      visit(style, leavingTransition(other));
    }
  }
  return hideMotion;
};

export const hasFiniteHideMotion = (
  styles: Record<string, unknown> | undefined,
  names: string | readonly string[],
  around: readonly string[] = [],
): boolean => {
  if (!styles) {
    return false;
  }
  const list = typeof names === "string" ? [names] : names;
  const named = [...new Set([...list, ...around])]
    .flatMap((name) => styleParts(styles, name))
    .filter(({ targets }) => targets.some((words) => words.every((word) => list.includes(word))))
    .map(({ block }) => block);
  return named.some((style) => styleHasFiniteHideMotion(style, named));
};
