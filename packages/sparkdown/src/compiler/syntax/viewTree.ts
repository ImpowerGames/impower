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

export type ViewTreeStep =
  | { kind: "branch"; node: IfNode | MatchNode; branch: number }
  | { kind: "loop"; node: ForNode; empty: boolean }
  | { kind: "call"; node: ElementNode; component: ComponentNode }
  | { kind: "slot" };

export type ViewTreePath = readonly ViewTreeStep[];

type Sparkle = SparkProgram["sparkle"];

export interface ViewTreeTemplate {
  owner: StreamNode;
  index: number;
  choice: ElementNode;
  components: Readonly<Record<string, ComponentNode | undefined>>;
  slots: TemplateCaller | undefined;
}

export interface ViewTreeElement {
  node: ElementNode;
  screen: boolean;
  cast: boolean;
  path: ViewTreePath;
  template?: ViewTreeTemplate;
  slots?: TemplateCaller;
}

export type ViewTreeRegions = "some" | "every";

export type ViewTreeBranch = (node: IfNode | MatchNode | ForNode) => number | undefined;

interface Caller {
  fills: ReadonlyMap<string, BodyNode[]>;
  slots: Caller | undefined;
  stack: readonly string[];
}

interface Where {
  screen: boolean;
  cast: boolean;
  template: ViewTreeTemplate | undefined;
  slots: Caller | undefined;
  stack: readonly string[];
  path: ViewTreePath;
}

const enter = (where: Where, step: ViewTreeStep): Where => ({ ...where, path: [...where.path, step] });

const enterBody = (where: Where, node: IfNode | MatchNode | ForNode, index: number, last: number): Where =>
  enter(
    where,
    node.kind === "for"
      ? { kind: "loop", node, empty: index === last }
      : { kind: "branch", node, branch: index === last ? -1 : index },
  );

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

export function foldViewTree(
  sparkle: Sparkle | undefined,
  viewName: string,
  test: (element: ViewTreeElement) => boolean,
  regions: ViewTreeRegions,
  branch?: ViewTreeBranch,
): boolean {
  const view = sparkle?.views?.[viewName];
  if (!sparkle || !view) {
    return false;
  }
  const components = sparkle.components ?? {};
  const seen = (node: ElementNode, where: Where): boolean =>
    test({
      node,
      screen: where.screen,
      cast: where.cast,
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
      ...enter(where, { kind: "call", node, component }),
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
    path: [],
  });
  if (list(view.children, top(false))) {
    return true;
  }
  const screen = view.screen ? sparkle.screens?.[view.screen] : undefined;
  return list(screen?.children, top(true));
}

export function walkViewTree(
  sparkle: Sparkle | undefined,
  viewName: string,
  visit: (element: ViewTreeElement) => void,
): void {
  foldViewTree(
    sparkle,
    viewName,
    (element) => {
      visit(element);
      return false;
    },
    "some",
  );
}
