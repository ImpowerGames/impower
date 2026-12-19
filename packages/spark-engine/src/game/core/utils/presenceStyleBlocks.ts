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

const transitionState = (obj: Record<string, unknown>): "active" | "none" | "unset" => {
  const shorthand = readProp(obj, "transition");
  const duration = readProp(obj, "transition_duration", "transition-duration");
  if (duration !== undefined) {
    return ZERO_TIME.test(duration) ? "none" : "active";
  }
  if (shorthand !== undefined) {
    if (!shorthand || shorthand.toLowerCase() === "none" || ZERO_TIME.test(shorthand)) {
      return "none";
    }
    const parts = shorthand.split(",").map((p) => p.trim()).filter(Boolean);
    const hasNonZero = parts.some((part) => {
      if (part.toLowerCase() === "none") return false;
      const times = part.match(/\b\d+(?:\.\d+)?m?s\b/gi);
      return !times || times.some((t) => !ZERO_TIME.test(t));
    });
    return hasNonZero ? "active" : "none";
  }
  return "unset";
};

const hasFiniteAnimation = (obj: Record<string, unknown>): boolean => {
  const shorthand = readProp(obj, "animation");
  if (shorthand && shorthand.toLowerCase() !== "none" && !INFINITE_WORD.test(shorthand)) {
    const times = shorthand.match(/\b\d+(?:\.\d+)?m?s\b/gi);
    if (!times || times.some((t) => !ZERO_TIME.test(t))) {
      return true;
    }
  }
  const name = readProp(obj, "animation_name", "animation-name");
  if (name && name.toLowerCase() !== "none") {
    const count = readProp(obj, "animation_iteration_count", "animation-iteration-count");
    const duration = readProp(obj, "animation_duration", "animation-duration");
    if ((!count || !INFINITE_WORD.test(count)) && (!duration || !ZERO_TIME.test(duration))) {
      return true;
    }
  }
  return false;
};

export const hasFiniteHideMotion = (
  styles: Record<string, unknown> | undefined,
  name: string,
): boolean => {
  if (!styles || !Object.hasOwn(styles, name)) {
    return false;
  }
  const style = styles[name];
  if (!style || typeof style !== "object") {
    return false;
  }
  const root = style as Record<string, unknown>;
  const baseTransition = transitionState(root);
  let foundHide = false;
  let hideMotion = false;
  const visit = (value: Record<string, unknown>) => {
    for (const [key, inner] of Object.entries(value)) {
      if (!inner || typeof inner !== "object") {
        continue;
      }
      const block = inner as Record<string, unknown>;
      if (PRESENCE_BLOCKS.hide.test(key)) {
        foundHide = true;
        const t = transitionState(block);
        if (t === "active" || hasFiniteAnimation(block) || (t === "unset" && baseTransition === "active")) {
          hideMotion = true;
        }
      }
      visit(block);
    }
  };
  visit(root);
  return foundHide && hideMotion;
};
