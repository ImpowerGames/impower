export const DOM_HARNESS_GLOBALS = [
  "window",
  "document",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLSelectElement",
  "Element",
  "Node",
  "Animation",
  "KeyframeEffect",
  "FontFace",
  "CSS",
] as const;

export type DOMHarnessGlobalName = (typeof DOM_HARNESS_GLOBALS)[number];

export interface SavedProperty {
  value: unknown;
  descriptor: PropertyDescriptor | undefined;
}

interface InstalledFrame {
  values: Map<DOMHarnessGlobalName, unknown>;
  restored: boolean;
}

let baselineProperties: Map<DOMHarnessGlobalName, SavedProperty> | null = null;
const activeFrames: InstalledFrame[] = [];

export function captureProperty(
  target: Record<string, unknown>,
  name: string,
): SavedProperty {
  return {
    value: target[name],
    descriptor: Object.getOwnPropertyDescriptor(target, name),
  };
}

export function restoreProperty(
  target: Record<string, unknown>,
  name: string,
  saved: SavedProperty | undefined,
): void {
  const descriptor = saved?.descriptor;
  if (descriptor === undefined) {
    delete target[name];
    return;
  }
  if ("get" in descriptor || "set" in descriptor) {
    if (descriptor.configurable) {
      Object.defineProperty(target, name, descriptor);
    }
    if (descriptor.set) {
      target[name] = saved!.value;
    }
    return;
  }
  if (descriptor.configurable) {
    Object.defineProperty(target, name, descriptor);
    return;
  }
  target[name] = saved!.value;
}

function applyFrameValues(
  target: Record<string, unknown>,
  values: Map<DOMHarnessGlobalName, unknown>,
): void {
  for (const [name, value] of values) {
    target[name] = value;
  }
}

function retire(frame: InstalledFrame): void {
  frame.restored = true;
  frame.values = new Map();
}

function restoreBaseline(target: Record<string, unknown>): void {
  if (!baselineProperties) {
    return;
  }
  for (const [name, saved] of baselineProperties) {
    restoreProperty(target, name, saved);
  }
  baselineProperties = null;
}

export function pushDOMGlobals(
  values: Map<DOMHarnessGlobalName, unknown>,
): () => void {
  const g = globalThis as Record<string, unknown>;
  if (activeFrames.length === 0) {
    baselineProperties = new Map(
      DOM_HARNESS_GLOBALS.map((name) => [name, captureProperty(g, name)]),
    );
  }
  const frame: InstalledFrame = { values, restored: false };
  activeFrames.push(frame);
  applyFrameValues(g, values);
  return () => {
    if (frame.restored) {
      return;
    }
    retire(frame);
    const index = activeFrames.indexOf(frame);
    if (index === -1) {
      return;
    }
    const wasTop = index === activeFrames.length - 1;
    activeFrames.splice(index, 1);
    if (activeFrames.length === 0) {
      restoreBaseline(g);
    } else if (wasTop) {
      applyFrameValues(g, activeFrames[activeFrames.length - 1]!.values);
    }
  };
}

export function restoreAllInstalledJSDOM(): void {
  if (activeFrames.length === 0) {
    return;
  }
  for (const frame of activeFrames) {
    retire(frame);
  }
  activeFrames.length = 0;
  restoreBaseline(globalThis as Record<string, unknown>);
}
