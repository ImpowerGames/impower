import type { SparkProgram } from "../types/SparkProgram";
import type { ElementNode, StreamNode } from "../types/SparkleNode";
import { walkLayoutTree } from "./layoutTree";
import { elementNames, elementVariant, limitsVariant } from "./variantLayouts";

export const TEMPLATED_TAGS: ReadonlySet<string> = new Set(["stream", "cast"]);

export const isTemplated = (node: ElementNode): node is StreamNode =>
  node.templates !== undefined;

export const isStream = (node: ElementNode): node is StreamNode =>
  isTemplated(node) && node.tag === "stream";

export const isCast = (node: ElementNode): node is StreamNode =>
  isTemplated(node) && node.tag === "cast";

export function chooseTemplate(
  node: StreamNode,
  kinds: readonly string[],
  variant: string | undefined,
  variantOf: (template: ElementNode) => string | undefined = elementVariant,
): number {
  const named = node.templates.flatMap((child, index) =>
    elementNames(child).some((name) => kinds.includes(name)) ? [{ child, index }] : [],
  );
  const limited = variant
    ? named.find(({ child }) => variantOf(child) === variant)
    : undefined;
  return (limited ?? named.find(({ child }) => !limitsVariant(child)))?.index ?? -1;
}

export function layoutStreams(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
): StreamNode[] {
  return layoutTemplated(sparkle, layoutName, isStream);
}

export function layoutCasts(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
): StreamNode[] {
  return layoutTemplated(sparkle, layoutName, isCast);
}

function layoutTemplated(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
  wanted: (node: ElementNode) => boolean,
): StreamNode[] {
  const found: StreamNode[] = [];
  walkLayoutTree(sparkle, layoutName, ({ node, template, screen }) => {
    if (!template && !screen && isTemplated(node) && wanted(node) && !found.includes(node)) {
      found.push(node);
    }
  });
  return found;
}
