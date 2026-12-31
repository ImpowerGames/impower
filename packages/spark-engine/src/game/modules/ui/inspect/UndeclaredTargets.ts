import { CONTENT_TAG, foldLayoutTree, layoutKinds, lineNames } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { CONTENT_TAGS } from "./LayoutCatalog";

export interface UndeclaredTargetPort {
  sparkle(): SparkProgram["sparkle"];
  warn(message: string): void;
}

const declares = (value: unknown, name: string): boolean => {
  if (Array.isArray(value)) {
    return value.some((entry) => declares(entry, name));
  }
  if (!value || typeof value !== "object") {
    return false;
  }
  const node = value as Record<string, unknown>;
  const named = node["tag"] === name || node["name"] === name;
  if (node["kind"] === "element" && named && name !== CONTENT_TAG && !CONTENT_TAGS.has(name)) {
    return true;
  }
  return Object.values(node).some((child) => declares(child, name));
};

const streamTakes = (sparkle: SparkProgram["sparkle"], layout: string, name: string): boolean =>
  foldLayoutTree(
    sparkle,
    layout,
    ({ node, template, cast, around }) =>
      template !== undefined && !cast && !CONTENT_TAGS.has(node.tag) && lineNames(node, around).includes(name),
    "some",
  );

export const undeclaredTargetMessage = (name: string): string => `No layout element is named \`${name}\`, so the line written to it draws nothing.`;

export class UndeclaredTargets {
  protected readonly _warned = new Set<string>();

  constructor(protected readonly _port: UndeclaredTargetPort) {}

  warnOnce(target: string): void {
    const name = target.split("#")[0];
    const sparkle = this._port.sparkle();
    if (!name || !sparkle?.layouts || this._warned.has(name)) {
      return;
    }
    const { layouts, components } = sparkle;
    if (
      [layouts, components].some((trees) => declares(Object.values(trees ?? {}), name)) ||
      Object.keys(layouts).some((layout) => layoutKinds(sparkle, layout).has(name) || streamTakes(sparkle, layout, name))
    ) {
      return;
    }
    this._warned.add(name);
    this._port.warn(undeclaredTargetMessage(name));
  }
}
