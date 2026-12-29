import { ownEntry } from "../../program/startingValueLiterals";
import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode, ForNode, IfNode, MatchNode, StreamNode } from "../types/sparkleTypes";
import { kindAround } from "./contentKinds";
import { componentBody, controlFlowBodies } from "./outerElements";

export { controlFlowBodies };

export const TEMPLATED_TAGS: ReadonlySet<string> = new Set(["stream", "cast"]);

export const isTemplated = (node: ElementNode): node is StreamNode =>
  node.templates !== undefined;

export const isStream = (node: ElementNode): node is StreamNode =>
  isTemplated(node) && node.tag === "stream";

export const isCast = (node: ElementNode): node is StreamNode =>
  isTemplated(node) && node.tag === "cast";

export interface TemplateCaller {
  fills: ReadonlyMap<string, readonly BodyNode[]>;
  slots: TemplateCaller | undefined;
  stack: readonly string[];
}

export type LayoutTreeStep =
  | { kind: "branch"; node: IfNode | MatchNode; branch: number }
  | { kind: "loop"; node: ForNode; empty: boolean }
  | { kind: "call"; node: ElementNode; component: ComponentNode }
  | { kind: "slot" };

export type LayoutTreePath = readonly LayoutTreeStep[];

export const callsAlong = (path: LayoutTreePath): readonly ElementNode[] =>
  path.reduce<readonly ElementNode[]>(
    (calls, step) => (step.kind === "call" ? [...calls, step.node] : step.kind === "slot" ? calls.slice(0, -1) : calls),
    [],
  );

type Sparkle = SparkProgram["sparkle"];

export interface LayoutTreeTemplate {
  owner: StreamNode;
  index: number;
  choice: ElementNode;
  components: Readonly<Record<string, ComponentNode | undefined>>;
  slots: TemplateCaller | undefined;
  around: string;
}

export interface LayoutTreeElement {
  node: ElementNode;
  cast: boolean;
  around: string;
  path: LayoutTreePath;
  template?: LayoutTreeTemplate;
  slots?: TemplateCaller;
}

export type LayoutTreeRegions = "some" | "every";

export type LayoutTreeBranch = (node: IfNode | MatchNode | ForNode) => number | undefined;

interface Caller {
  fills: ReadonlyMap<string, BodyNode[]>;
  slots: Caller | undefined;
  stack: readonly string[];
}

interface Where {
  cast: boolean;
  around: string;
  template: LayoutTreeTemplate | undefined;
  slots: Caller | undefined;
  stack: readonly string[];
  path: LayoutTreePath;
}

const enter = (where: Where, step: LayoutTreeStep): Where => ({ ...where, path: [...where.path, step] });

const enterBody = (where: Where, node: IfNode | MatchNode | ForNode, index: number, last: number): Where =>
  enter(
    where,
    node.kind === "for"
      ? { kind: "loop", node, empty: index === last }
      : { kind: "branch", node, branch: index === last ? -1 : index },
  );

export function fillsOf(call: ElementNode): Map<string, BodyNode[]> {
  const fills = new Map<string, BodyNode[]>();
  const unnamed: BodyNode[] = [];
  for (const child of call.children) {
    if (child.kind === "fill") {
      fills.set(child.name ?? "", child.children);
    } else {
      unnamed.push(child);
    }
  }
  if (unnamed.length > 0) {
    fills.set("", unnamed);
  }
  return fills;
}

export function foldLayoutTree(
  sparkle: Sparkle | undefined,
  layoutName: string,
  test: (element: LayoutTreeElement) => boolean,
  regions: LayoutTreeRegions,
  branch?: LayoutTreeBranch,
): boolean {
  const layout = ownEntry(sparkle?.layouts, layoutName);
  if (!sparkle || !layout) {
    return false;
  }
  const components = sparkle.components ?? {};
  const seen = (node: ElementNode, where: Where): boolean =>
    test({
      node,
      cast: where.cast,
      around: where.around,
      path: where.path,
      ...(where.template ? { template: where.template } : {}),
      ...(where.slots ? { slots: where.slots } : {}),
    });
  const list = (nodes: readonly BodyNode[] | undefined, where: Where): boolean =>
    (nodes ?? []).some((node) => body(node, where));
  const alternatives = (
    node: IfNode | MatchNode | ForNode,
    lists: (readonly BodyNode[] | undefined)[],
    where: Where,
  ): boolean => {
    const last = lists.length - 1;
    const bodyAt = (index: number): boolean => list(lists[index], enterBody(where, node, index, last));
    const chosen = branch?.(node);
    if (chosen !== undefined) {
      return bodyAt(chosen < 0 ? last : chosen);
    }
    return regions === "every"
      ? lists.every((_nodes, index) => bodyAt(index))
      : lists.some((_nodes, index) => bodyAt(index));
  };
  const body = (node: BodyNode, where: Where): boolean => {
    switch (node.kind) {
      case "element":
        return element(node, where);
      case "if":
      case "match":
      case "for":
        return alternatives(node, controlFlowBodies(node), where);
      case "slot":
        return slot(node.name ?? "", where);
      default:
        return false;
    }
  };
  const slot = (name: string, where: Where): boolean => {
    const caller = where.slots;
    const placed = caller?.fills.get(name);
    if (!caller || !placed) {
      return false;
    }
    return list(placed, { ...enter(where, { kind: "slot" }), slots: caller.slots, stack: caller.stack });
  };
  const element = (node: ElementNode, where: Where): boolean => {
    if (isTemplated(node)) {
      if (seen(node, where)) {
        return true;
      }
      if (where.template) {
        return false;
      }
      const cast = isCast(node);
      return node.templates.some((template, index) =>
        element(template, {
          ...where,
          cast,
          around: kindAround(template, where.around),
          template: { owner: node, index, choice: template, components, slots: where.slots, around: where.around },
        }),
      );
    }
    const component = Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
    if (!component) {
      return seen(node, where) || list(node.children, where);
    }
    if (where.stack.includes(node.tag)) {
      return false;
    }
    return list(componentBody(component, node), {
      ...enter(where, { kind: "call", node, component }),
      slots: { fills: fillsOf(node), slots: where.slots, stack: where.stack },
      stack: [...where.stack, node.tag],
    });
  };
  return list(layout.children, {
    cast: false,
    around: layoutName,
    template: undefined,
    slots: undefined,
    stack: [],
    path: [],
  });
}

export function walkLayoutTree(
  sparkle: Sparkle | undefined,
  layoutName: string,
  visit: (element: LayoutTreeElement) => void,
): void {
  foldLayoutTree(
    sparkle,
    layoutName,
    (element) => {
      visit(element);
      return false;
    },
    "some",
  );
}
