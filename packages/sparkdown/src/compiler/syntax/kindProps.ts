import type { BodyNode, ComponentNode, ElementNode, PropValue } from "../types/sparkleTypes";
import { isContent, KIND_PROP, takesKindProp, writtenKind } from "./contentKinds";
import { isCast } from "./layoutTree";
import { controlFlowBodies, outerElements } from "./outerElements";

type Components = Readonly<Record<string, ComponentNode | undefined>>;

export interface KindPropProblem {
  at: PropValue;
  problem: "place" | "value" | "cast";
}

const readsKindAround = (
  nodes: readonly BodyNode[] | undefined,
  components: Components,
  calls: readonly string[] = [],
): boolean =>
  (nodes ?? []).some((node) => {
    switch (node.kind) {
      case "element": {
        const component = Object.hasOwn(components, node.tag) && !calls.includes(node.tag) ? components[node.tag] : undefined;
        return (
          (isContent(node) && writtenKind(node) === undefined) ||
          readsKindAround(component?.children, components, [...calls, node.tag]) ||
          readsKindAround(node.children, components, calls)
        );
      }
      case "if":
      case "match":
      case "for":
        return controlFlowBodies(node).some((body) => readsKindAround(body, components, calls));
      case "fill":
        return readsKindAround(node.children, components, calls);
      case "slot":
        return calls.length === 0;
      default:
        return false;
    }
  });

const problemsOf = (node: ElementNode, components: Components, inCast = false): KindPropProblem[] => {
  const prop = Object.hasOwn(node.props ?? {}, KIND_PROP) ? node.props[KIND_PROP] : undefined;
  if (!prop) {
    return [];
  }
  const component = Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
  const reached = component ? outerElements(component, components).reached : [node];
  if (reached.length === 0) {
    return [];
  }
  if (!reached.some(takesKindProp)) {
    return [{ at: prop, problem: "place" }];
  }
  if (inCast && !readsKindAround(node.children, components)) {
    return [{ at: prop, problem: "cast" }];
  }
  return writtenKind(node) === undefined ? [{ at: prop, problem: "value" }] : [];
};

export function kindPropProblems(nodes: readonly BodyNode[] | undefined, components: Components): KindPropProblem[] {
  return (nodes ?? []).flatMap((node) => {
    switch (node.kind) {
      case "element":
        return [
          ...problemsOf(node, components),
          ...kindPropProblems(node.children, components),
          ...(node.templates ?? []).flatMap((template) => [
            ...problemsOf(template, components, isCast(node)),
            ...kindPropProblems(template.children, components),
          ]),
        ];
      case "if":
      case "match":
      case "for":
        return controlFlowBodies(node).flatMap((body) => kindPropProblems(body, components));
      case "fill":
        return kindPropProblems(node.children, components);
      default:
        return [];
    }
  });
}
