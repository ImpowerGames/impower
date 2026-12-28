import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode, PropValue } from "../types/sparkleTypes";
import { isTemplated } from "./layoutTree";
import { controlFlowBodies, outerElements } from "./outerElements";
import { clearMarkOf, STREAM_CHECKED_PROPS } from "./streamProps";

export const SWAP = "swap";

export const VALUE_CHECKED_PROPS: ReadonlySet<string> = new Set([...STREAM_CHECKED_PROPS, SWAP]);

export const SWAP_VALUES = {
  together: "What arrives starts while the old one leaves. This is what an element does without `#swap`.",
  wait: "What arrives starts once the old one is gone. The rest of the line does not wait.",
} as const;

export type SwapValue = keyof typeof SWAP_VALUES;

export const isSwapValue = (value: unknown): value is SwapValue =>
  typeof value === "string" && Object.hasOwn(SWAP_VALUES, value);

export const readsAsUnwritten = (value: unknown): boolean => value === undefined || value === null || value === "";

const SWAP_TAKES =
  "should be `together`, where what arrives starts while the old one leaves, or `wait`, where it starts once the old one is gone";

export const SWAP_VALUE = `\`#swap\` ${SWAP_TAKES}`;

export const SWAP_PLACE =
  "`#swap` only applies to an element whose contents trade places: a `cast`, a `stream`, or an element that directly holds a `slot`, an `if`, a `match`, a `for` or an element with `#clear`.";

export const refusedSwap = (got: string): string =>
  `\`#swap\` got \`${got}\`. It ${SWAP_TAKES}. What arrives here starts while the old one leaves.`;

export const UNREAD_SWAP =
  "`#swap` could not be read when something here left, because its value raised an error. What arrives here starts while the old one leaves.";

export interface SwapWarning {
  at: object;
  code: "swap-prop";
  message: string;
}

type Components = NonNullable<NonNullable<SparkProgram["sparkle"]>["components"]>;

const componentOf = (node: ElementNode, components: Components): ComponentNode | undefined =>
  Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;

const isBranching = (node: BodyNode) => node.kind === "if" || node.kind === "match" || node.kind === "for";

const holdsTurns = (nodes: readonly BodyNode[] | undefined, components: Components, within: readonly string[] = []): boolean =>
  (nodes ?? []).some((node) => {
    if (node.kind === "slot" || isBranching(node)) {
      return true;
    }
    if (node.kind !== "element") {
      return false;
    }
    if (clearMarkOf(node) !== false) {
      return true;
    }
    const component = within.includes(node.tag) ? undefined : componentOf(node, components);
    return component !== undefined && holdsTurns(component.children, components, [...within, node.tag]);
  });

const tradesPlaces = (node: ElementNode, components: Components): boolean =>
  isTemplated(node) || holdsTurns(node.children, components);

export const swapPropOf = (node: ElementNode): PropValue | undefined =>
  Object.hasOwn(node.props ?? {}, SWAP) ? node.props[SWAP] : undefined;

export const writesSwapWait = (node: ElementNode): boolean => {
  const prop = swapPropOf(node);
  return prop?.kind === "literal" && prop.value === "wait";
};

const listedSlotWaits = (nodes: readonly BodyNode[] | undefined, waits: boolean): boolean | undefined => {
  for (const node of nodes ?? []) {
    if (node.kind === "slot") {
      if (node.entries?.length) return waits;
      continue;
    }
    const bodies = node.kind === "element" || node.kind === "fill" ? [node.children] : controlFlowBodies(node);
    const around = node.kind === "element" ? writesSwapWait(node) : waits;
    const found = bodies.map((body) => listedSlotWaits(body, around)).find((known) => known !== undefined);
    if (found !== undefined) return found;
  }
  return undefined;
};

export const writesSlotWait = (nodes: readonly BodyNode[] | undefined): boolean => listedSlotWaits(nodes, false) ?? false;

const refusesValue = (prop: PropValue): boolean => prop.kind === "literal" && !isSwapValue(prop.value);

const isMisplaced = (node: ElementNode, components: Components): boolean => {
  const component = componentOf(node, components);
  if (!component) {
    return !tradesPlaces(node, components);
  }
  const { reached } = outerElements(component, components);
  return reached.length > 0 && !reached.some((outer) => tradesPlaces(outer, components));
};

const elementsIn = (nodes: readonly BodyNode[] | undefined): ElementNode[] =>
  (nodes ?? []).flatMap((node) => {
    switch (node.kind) {
      case "element":
        return [node, ...elementsIn(node.templates), ...elementsIn(node.children)];
      case "if":
      case "match":
      case "for":
        return controlFlowBodies(node).flatMap(elementsIn);
      case "fill":
        return elementsIn(node.children);
      default:
        return [];
    }
  });

const swapWarnings = (
  nodes: readonly BodyNode[] | undefined,
  message: string,
  refuses: (node: ElementNode, prop: PropValue) => boolean,
): SwapWarning[] =>
  elementsIn(nodes).flatMap((node) => {
    const prop = swapPropOf(node);
    return prop && refuses(node, prop) ? [{ at: prop, code: "swap-prop" as const, message }] : [];
  });

export const swapValueWarnings = (nodes: readonly BodyNode[] | undefined): SwapWarning[] =>
  swapWarnings(nodes, SWAP_VALUE, (_, prop) => refusesValue(prop));

export const swapPlaceWarnings = (nodes: readonly BodyNode[] | undefined, components: Components = {}): SwapWarning[] =>
  swapWarnings(nodes, SWAP_PLACE, (node, prop) => !refusesValue(prop) && isMisplaced(node, components));
