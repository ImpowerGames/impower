import { walkLayoutTree } from "@impower/sparkdown/src/compiler/utils/layoutTree";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";

export type PresenceStyleMotion = "show" | "hide";

export interface PresenceLooks extends Record<PresenceStyleMotion, boolean> {
  layout: boolean;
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

const NO_LOOKS: PresenceLooks = { show: false, hide: false, layout: false };

const NAMES_LAYOUT = /(^|[\s,])layout([\s,]|$)/;

const styleLooksCache = new WeakMap<object, Map<string, PresenceLooks>>();

const scopeLooksCache = new WeakMap<object, WeakMap<object, Map<string, PresenceLooks>>>();

const looksOfStyle = (style: unknown): PresenceLooks => {
  const looks: PresenceLooks = { show: false, hide: false, layout: false };
  const visit = (value: unknown) => {
    if (value == null || typeof value !== "object") {
      return;
    }
    for (const [key, inner] of Object.entries(value)) {
      if (typeof inner === "string" && key.includes("transition") && NAMES_LAYOUT.test(inner)) {
        looks.layout = true;
      }
      if (inner == null || typeof inner !== "object") {
        continue;
      }
      for (const motion of ["show", "hide"] as const) {
        if (PRESENCE_BLOCKS[motion].test(key)) {
          looks[motion] = true;
        }
      }
      visit(inner);
    }
  };
  visit(style);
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
  const layout = scope.layout ? sparkle?.layouts?.[scope.layout] : undefined;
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
    looks = { show: false, hide: false, layout: false };
    for (const name of scopeNames(sparkle, scope)) {
      const own = styleLooks(styles, name);
      looks.show ||= own.show;
      looks.hide ||= own.hide;
      looks.layout ||= own.layout;
    }
    cache.set(key, looks);
  }
  return looks;
};

const ZERO_TIME = /^\s*0+(?:\.0+)?\s*(?:m?s)?\s*$/i;
const INFINITE_WORD = /(?:^|[\s,])infinite(?:[\s,]|$)/i;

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

const readProp = (obj: Record<string, unknown>, ...keys: string[]): string | undefined => {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string") {
      return val.trim();
    }
    if (typeof val === "number") {
      return String(val);
    }
  }
  return undefined;
};

const hasNonZeroTime = (part: string): boolean => {
  const times = part.match(/\b\d+(?:\.\d+)?m?s\b/gi);
  return Boolean(times && times.some((t) => !ZERO_TIME.test(t)));
};

interface TransitionSpec {
  propNone: boolean;
  durationNonZero: boolean;
}

const mergeTransitionSpec = (
  obj: Record<string, unknown>,
  inherited: TransitionSpec,
): TransitionSpec => {
  let { propNone, durationNonZero } = inherited;
  const shorthand = readProp(obj, "transition");
  if (shorthand !== undefined) {
    if (!shorthand || shorthand.toLowerCase() === "none" || ZERO_TIME.test(shorthand)) {
      propNone = true;
      durationNonZero = false;
    } else {
      const parts = splitTopLevelCommas(shorthand);
      propNone = parts.length === 0 || parts.every((p) => p.toLowerCase() === "none");
      durationNonZero = parts.some(
        (part) => part.toLowerCase() !== "none" && hasNonZeroTime(part),
      );
    }
  }
  const property = readProp(obj, "transition_property", "transition-property");
  if (property !== undefined) {
    const props = splitTopLevelCommas(property).map((p) => p.toLowerCase());
    propNone = props.length === 0 || props.every((p) => p === "none");
  }
  const duration = readProp(obj, "transition_duration", "transition-duration");
  if (duration !== undefined) {
    const parts = splitTopLevelCommas(duration);
    durationNonZero = parts.some((p) => !ZERO_TIME.test(p));
  }
  return { propNone, durationNonZero };
};

const hasFiniteAnimation = (obj: Record<string, unknown>): boolean => {
  interface AnimItem {
    active: boolean;
    durationNonZero: boolean;
    finite: boolean;
  }
  let items: AnimItem[] = [];
  const shorthand = readProp(obj, "animation");
  if (shorthand !== undefined) {
    if (shorthand && shorthand.toLowerCase() !== "none") {
      items = splitTopLevelCommas(shorthand).map((part) => {
        if (part.toLowerCase() === "none") {
          return { active: false, durationNonZero: false, finite: false };
        }
        return {
          active: true,
          durationNonZero: hasNonZeroTime(part),
          finite: !INFINITE_WORD.test(part),
        };
      });
    }
  }
  const name = readProp(obj, "animation_name", "animation-name");
  if (name !== undefined) {
    const names = splitTopLevelCommas(name).map((n) => n.toLowerCase());
    const prev = items;
    items = names.map((n, i) => ({
      active: n !== "none",
      durationNonZero: prev.length > 0 ? prev[i % prev.length]!.durationNonZero : false,
      finite: prev.length > 0 ? prev[i % prev.length]!.finite : true,
    }));
  }
  const duration = readProp(obj, "animation_duration", "animation-duration");
  if (duration !== undefined) {
    const durs = splitTopLevelCommas(duration).map((p) => !ZERO_TIME.test(p));
    for (let i = 0; i < items.length; i += 1) {
      items[i]!.durationNonZero = durs.length > 0 ? durs[i % durs.length]! : false;
    }
  }
  const count = readProp(obj, "animation_iteration_count", "animation-iteration-count");
  if (count !== undefined) {
    const counts = splitTopLevelCommas(count).map((c) => !INFINITE_WORD.test(c));
    for (let i = 0; i < items.length; i += 1) {
      items[i]!.finite = counts.length > 0 ? counts[i % counts.length]! : true;
    }
  }
  return items.some((item) => item.active && item.durationNonZero && item.finite);
};

const styleHasFiniteHideMotion = (style: Record<string, unknown>): boolean => {
  let foundHide = false;
  let hideMotion = false;
  const visit = (value: Record<string, unknown>, inherited: TransitionSpec) => {
    const effective = mergeTransitionSpec(value, inherited);
    for (const [key, inner] of Object.entries(value)) {
      if (!inner || typeof inner !== "object") {
        continue;
      }
      const block = inner as Record<string, unknown>;
      if (PRESENCE_BLOCKS.hide.test(key)) {
        foundHide = true;
        const hideTrans = mergeTransitionSpec(block, effective);
        if ((!hideTrans.propNone && hideTrans.durationNonZero) || hasFiniteAnimation(block)) {
          hideMotion = true;
        }
      }
      visit(block, effective);
    }
  };
  visit(style, { propNone: false, durationNonZero: false });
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
