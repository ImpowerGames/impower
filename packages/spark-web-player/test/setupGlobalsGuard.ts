import { afterAll } from "vitest";
import {
  captureProperty,
  DOM_HARNESS_GLOBALS,
  restoreAllInstalledJSDOM,
  restoreProperty,
  type SavedProperty,
} from "./ui/domGlobalsRegistry";

export const GUARDED_GLOBALS = [
  ...DOM_HARNESS_GLOBALS,
  "Event",
  "CustomEvent",
  "BroadcastChannel",
  "Worker",
] as const;

export type GuardedGlobalName = (typeof GUARDED_GLOBALS)[number];

export interface GlobalsSnapshot {
  properties: Map<GuardedGlobalName, SavedProperty>;
}

export function captureGlobalsSnapshot(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): GlobalsSnapshot {
  const properties = new Map<GuardedGlobalName, SavedProperty>();
  for (const name of GUARDED_GLOBALS) {
    properties.set(name, captureProperty(target, name));
  }
  return { properties };
}

export function findLeakedGlobals(
  snapshot: GlobalsSnapshot,
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): GuardedGlobalName[] {
  const leaked: GuardedGlobalName[] = [];
  for (const name of GUARDED_GLOBALS) {
    const saved = snapshot.properties.get(name);
    if (!Object.is(target[name], saved?.value)) {
      leaked.push(name);
    }
  }
  return leaked;
}

export function restoreGlobalsSnapshot(
  snapshot: GlobalsSnapshot,
  names: readonly GuardedGlobalName[] = GUARDED_GLOBALS,
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): void {
  for (const name of names) {
    restoreProperty(target, name, snapshot.properties.get(name));
  }
}

const fileBaseline = captureGlobalsSnapshot();

afterAll(() => {
  restoreAllInstalledJSDOM();
  const leaked = findLeakedGlobals(fileBaseline);
  if (leaked.length > 0) {
    restoreGlobalsSnapshot(fileBaseline, leaked);
    throw new Error(
      `Test file left foreign globals on globalThis: ${leaked.join(", ")}`,
    );
  }
});
