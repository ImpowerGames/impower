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
    names.add(element.node.tag);
    for (const name of element.node.classes ?? []) {
      names.add(name);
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
