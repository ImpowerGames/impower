import type { ElementNode, PropValue } from "../types/SparkleNode";
import type { SparkRange } from "../types/SparkRange";

const PROP_SPAN = Symbol("propSpan");

export function locateProp<T extends PropValue | ElementNode | object>(prop: T, span: SparkRange): T {
  Object.defineProperty(prop, PROP_SPAN, { value: span, configurable: true });
  return prop;
}

export const propSpan = (prop: unknown): SparkRange | undefined =>
  prop !== null && typeof prop === "object"
    ? (prop as { [PROP_SPAN]?: SparkRange })[PROP_SPAN]
    : undefined;
