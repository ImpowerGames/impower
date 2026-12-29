import type { BodyNode, ComponentNode, ElementNode } from "../types/sparkleTypes";
import { isBuiltInLineKind, TEMPLATE_TAG } from "./contentKinds";
import { controlFlowBodies } from "./outerElements";

type Components = Readonly<Record<string, ComponentNode | undefined>>;

export interface KindNamedElement {
  at: ElementNode | ElementNode["classes"];
  named: "element" | "template";
  kind: string;
}

const namedAfterKinds = (node: ElementNode, components: Components): KindNamedElement[] => {
  if (node.tag === TEMPLATE_TAG) {
    return [...new Set(node.classes)].filter(isBuiltInLineKind).map((kind) => ({ at: node.classes, named: "template", kind }));
  }
  return isBuiltInLineKind(node.tag) && !Object.hasOwn(components, node.tag) ? [{ at: node, named: "element", kind: node.tag }] : [];
};

export function kindNamedElements(nodes: readonly BodyNode[] | undefined, components: Components): KindNamedElement[] {
  return (nodes ?? []).flatMap((node) => {
    switch (node.kind) {
      case "element":
        return [
          ...namedAfterKinds(node, components),
          ...kindNamedElements(node.children, components),
          ...kindNamedElements(node.templates, components),
        ];
      case "if":
      case "match":
      case "for":
        return controlFlowBodies(node).flatMap((body) => kindNamedElements(body, components));
      case "fill":
        return kindNamedElements(node.children, components);
      default:
        return [];
    }
  });
}
