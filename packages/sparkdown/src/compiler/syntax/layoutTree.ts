import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode, ForNode, IfNode, MatchNode, StreamNode } from "../types/sparkleTypes";

export const TEMPLATED_TAGS: ReadonlySet<string> = new Set(["stream", "cast"]);

export const TEMPLATE_TAG = "template";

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

type Sparkle = SparkProgram["sparkle"];

export interface LayoutTreeTemplate {
  owner: StreamNode;
  index: number;
  choice: ElementNode;
  components: Readonly<Record<string, ComponentNode | undefined>>;
  slots: TemplateCaller | undefined;
}

export interface LayoutTreeElement {
  node: ElementNode;
  screen: boolean;
  cast: boolean;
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
  screen: boolean;
  cast: boolean;
  template: LayoutTreeTemplate | undefined;
  slots: Caller | undefined;
  stack: readonly string[];
}

export function controlFlowBodies(node: IfNode | MatchNode | ForNode): (readonly BodyNode[] | undefined)[] {
  switch (node.kind) {
    case "if":
      return [...node.branches.map((b) => b.children), node.else];
    case "match":
      return [...node.cases.map((c) => c.children), node.else];
    case "for":
      return [node.children, node.else];
  }
}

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
  const layout = sparkle?.layouts?.[layoutName];
  if (!sparkle || !layout) {
    return false;
  }
  const components = sparkle.components ?? {};
  const seen = (node: ElementNode, where: Where): boolean =>
    test({
      node,
      screen: where.screen,
      cast: where.cast,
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
    const chosen = branch?.(node);
    if (chosen !== undefined) {
      return list(lists[chosen < 0 ? lists.length - 1 : chosen], where);
    }
    return regions === "every"
      ? lists.every((nodes) => list(nodes, where))
      : lists.some((nodes) => list(nodes, where));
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
    return list(placed, { ...where, slots: caller.slots, stack: caller.stack });
  };
  const element = (node: ElementNode, where: Where): boolean => {
    if (isTemplated(node)) {
      if (seen(node, where)) {
        return true;
      }
      if (where.screen || where.template) {
        return false;
      }
      const cast = isCast(node);
      return node.templates.some((template, index) =>
        element(template, { ...where, cast, template: { owner: node, index, choice: template, components, slots: where.slots } }),
      );
    }
    const component = Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
    if (!component) {
      return seen(node, where) || list(node.children, where);
    }
    if (where.stack.includes(node.tag)) {
      return false;
    }
    return list(component.children, {
      ...where,
      slots: { fills: fillsOf(node), slots: where.slots, stack: where.stack },
      stack: [...where.stack, node.tag],
    });
  };
  const top = (screen: boolean): Where => ({
    screen,
    cast: false,
    template: undefined,
    slots: undefined,
    stack: [],
  });
  if (list(layout.children, top(false))) {
    return true;
  }
  const screen = layout.screen ? sparkle.screens?.[layout.screen] : undefined;
  return list(screen?.children, top(true));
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
