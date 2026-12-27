import { mayResizeBox, namesTransition, resizesBox, timesTransition } from "./boxSizeStyles";
import { ownEntry } from "./ownEntry";
import { walkLayoutTree } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";

export type PresenceStyleMotion = "show" | "hide";

export interface PresenceLooks extends Record<PresenceStyleMotion, boolean> {
  layout: boolean;
  resize: boolean;
  arrivalResize: boolean;
}

export interface PresenceScope {
  layout?: string;
  screen?: string;
}

type Sparkle = SparkProgram["sparkle"];

const PRESENCE_BLOCKS: Record<PresenceStyleMotion, RegExp> = {
  show: /@(?:initial|show)(?![\p{L}\p{N}_-])/u,
  hide: /@hide(?![\p{L}\p{N}_-])/u,
};

const NO_LOOKS: PresenceLooks = { show: false, hide: false, layout: false, resize: false, arrivalResize: false };

const NAMES_LAYOUT = /(^|[\s,])layout([\s,]|$)/;

const styleLooksCache = new WeakMap<object, Map<string, PresenceLooks>>();

const scopeLooksCache = new WeakMap<object, WeakMap<object, Map<string, PresenceLooks>>>();

const looksOfStyle = (style: unknown): PresenceLooks => {
  const looks: PresenceLooks = { ...NO_LOOKS };
  let timesPresence = false;
  let sizesPresence = false;
  const visit = (value: unknown, presence = false, within = false) => {
    if (value == null || typeof value !== "object") {
      return;
    }
    const named = within || namesTransition(value);
    for (const [key, inner] of Object.entries(value)) {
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
      visit(inner, presence || PRESENCE_BLOCKS.show.test(key) || PRESENCE_BLOCKS.hide.test(key), named);
    }
  };
  visit(style);
  looks.resize ||= timesPresence && sizesPresence;
  looks.arrivalResize ||= sizesPresence;
  return looks;
};

const styleLooks = (styles: Record<string, unknown>, name: string): PresenceLooks => {
  let cache = styleLooksCache.get(styles);
  if (!cache) {
    cache = new Map();
    styleLooksCache.set(styles, cache);
  }
  let looks = cache.get(name);
  if (!looks) {
    looks = name.startsWith("$") || !Object.hasOwn(styles, name) ? NO_LOOKS : looksOfStyle(styles[name]);
    cache.set(name, looks);
  }
  return looks;
};

const scopeNames = (sparkle: Sparkle, scope: PresenceScope): Set<string> => {
  const names = new Set<string>();
  const layout = scope.layout ? ownEntry(sparkle?.layouts, scope.layout) : undefined;
  const screen = scope.screen ?? layout?.screen;
  if (scope.layout) {
    names.add(scope.layout);
  }
  if (screen) {
    names.add(screen);
  }
  const add = (element: { node: { tag: string; classes?: string[] } }) => {
    if (element.node.tag !== "continuemark") {
      names.add(element.node.tag);
    }
    for (const name of element.node.classes ?? []) {
      if (name !== "continuemark") {
        names.add(name);
      }
    }
  };
  if (scope.layout) {
    walkLayoutTree(sparkle, scope.layout, add);
  } else if (screen) {
    const host = Object.entries(sparkle?.layouts ?? {}).find(([, node]) => node.screen === screen)?.[0];
    if (host) {
      walkLayoutTree(sparkle, host, (element) => {
        if (element.screen) {
          add(element);
        }
      });
    }
  }
  return names;
};

export const presenceLooks = (
  sparkle: Sparkle | undefined,
  styles: Record<string, unknown> | undefined,
  scope: PresenceScope,
): PresenceLooks => {
  if (!sparkle || !styles || (!scope.layout && !scope.screen)) {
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
  const key = `${scope.layout ?? ""}\n${scope.screen ?? ""}`;
  let looks = cache.get(key);
  if (!looks) {
    looks = { ...NO_LOOKS };
    for (const name of scopeNames(sparkle, scope)) {
      const own = styleLooks(styles, name);
      looks.show ||= own.show;
      looks.hide ||= own.hide;
      looks.layout ||= own.layout;
      looks.resize ||= own.resize;
      looks.arrivalResize ||= own.arrivalResize;
    }
    cache.set(key, looks);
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
  for (const [key, raw] of Object.entries(obj)) {
    const val = toPropText(raw);
    if (val === undefined) {
      continue;
    }
    if (key === "animation") {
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
        durationNonZero: prev.length > 0 ? prev[i % prev.length]!.durationNonZero : false,
        finite: prev.length > 0 ? prev[i % prev.length]!.finite : true,
      }));
    } else if (key === "animation_duration" || key === "animation-duration") {
      const durs = splitTopLevelCommas(val).map((p) => !ZERO_TIME.test(p));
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
      for (let i = 0; i < items.length; i += 1) {
        items[i]!.finite = counts.length > 0 ? counts[i % counts.length]! : true;
      }
    }
  }
  return items.some((item) => item.active && item.durationNonZero && item.finite);
};

const styleHasFiniteHideMotion = (style: Record<string, unknown>): boolean => {
  let foundHide = false;
  let hideMotion = false;
  const visit = (value: Record<string, unknown>, inherited: readonly TransitionItem[]) => {
    const effective = mergeTransitionSpec(value, inherited);
    for (const [key, inner] of Object.entries(value)) {
      if (!inner || typeof inner !== "object") {
        continue;
      }
      const block = inner as Record<string, unknown>;
      if (PRESENCE_BLOCKS.hide.test(key)) {
        foundHide = true;
        const hideTrans = mergeTransitionSpec(block, effective);
        if (
          hideTrans.some((item) => item.active && item.durationNonZero) ||
          hasFiniteAnimation(block)
        ) {
          hideMotion = true;
        }
      }
      visit(block, effective);
    }
  };
  visit(style, DEFAULT_TRANSITION_SPEC);
  return foundHide && hideMotion;
};

export const hasFiniteHideMotion = (
  styles: Record<string, unknown> | undefined,
  names: string | readonly string[],
): boolean => {
  if (!styles) {
    return false;
  }
  const list = typeof names === "string" ? [names] : names;
  for (const name of list) {
    if (!name || name.startsWith("$") || !Object.hasOwn(styles, name)) {
      continue;
    }
    const style = styles[name];
    if (style && typeof style === "object" && styleHasFiniteHideMotion(style as Record<string, unknown>)) {
      return true;
    }
  }
  return false;
};
