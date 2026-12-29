import type { BodyNode, ComponentNode, ElementNode, PropValue } from "../types/sparkleTypes";
import { KIND_PROP, takesKindProp, writtenKind } from "./contentKinds";
import { controlFlowBodies, outerElements } from "./outerElements";

type Components = Readonly<Record<string, ComponentNode | undefined>>;

export interface KindPropProblem {
  at: PropValue;
  problem: "place" | "value";
}

const problemsOf = (node: ElementNode, components: Components): KindPropProblem[] => {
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
  return writtenKind(node) === undefined ? [{ at: prop, problem: "value" }] : [];
};

export function kindPropProblems(nodes: readonly BodyNode[] | undefined, components: Components): KindPropProblem[] {
  return (nodes ?? []).flatMap((node) => {
    switch (node.kind) {
      case "element":
        return [
          ...problemsOf(node, components),
          ...kindPropProblems(node.children, components),
          ...kindPropProblems(node.templates, components),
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
