import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode } from "../types/sparkleTypes";
import { controlFlowBodies, outerElements, type OuterReach } from "./outerElements";

export interface ComponentUseWarning {
  at: object;
  code: "component-use";
  message: string;
}

const UNREACHED: Readonly<Record<Exclude<OuterReach, "one">, (name: string) => string>> = {
  several: (name) =>
    `\`${name}\` has several outer elements, and a prop or an event written on its use needs one to go to. Wrap the body of \`${name}\` in one element, such as \`box { … }\`.`,
  none: (name) =>
    `\`${name}\` has no outer element of its own for it to go to. Wrap the body of \`${name}\` in one element, such as \`box { … }\`.`,
};

export const notApplied = (written: string, name: string, reach: Exclude<OuterReach, "one">): string =>
  `\`${written}\` is not applied: ${UNREACHED[reach](name)}`;

export const textNotShown = ({ tag, classes }: ElementNode, takesParams: boolean): string => {
  const parameter = takesParams ? "" : `Give the component a parameter, as in \`component ${tag}(label)\`. `;
  const written = [`${tag}("…")`, ...classes].join(".");
  return `Quoted text written on \`${tag}\` is not shown. ${parameter}Pass it in parentheses straight after the name: \`${written}\`.`;
};

const useWarnings = (
  use: ElementNode,
  component: ComponentNode,
  components: NonNullable<SparkProgram["sparkle"]>["components"],
): ComponentUseWarning[] => {
  const warnings: ComponentUseWarning[] = [];
  const text = use.content?.[0];
  if (text) {
    warnings.push({ at: text, code: "component-use", message: textNotShown(use, (component.params ?? []).length > 0) });
  }
  const { reach } = outerElements(component, components ?? {});
  if (reach !== "one") {
    for (const [prop, value] of Object.entries(use.props)) {
      warnings.push({ at: value, code: "component-use", message: notApplied(`#${prop}`, use.tag, reach) });
    }
    for (const event of use.events) {
      warnings.push({ at: event, code: "component-use", message: notApplied(`@${event.event}`, use.tag, reach) });
    }
  }
  return warnings;
};

export function componentUseWarnings(
  nodes: readonly BodyNode[] | undefined,
  components: NonNullable<SparkProgram["sparkle"]>["components"],
): ComponentUseWarning[] {
  return (nodes ?? []).flatMap((node) => {
    switch (node.kind) {
      case "element": {
        const component = components && Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
        return [
          ...(component ? useWarnings(node, component, components) : []),
          ...componentUseWarnings(node.children, components),
          ...componentUseWarnings(node.templates, components),
        ];
      }
      case "if":
      case "match":
      case "for":
        return controlFlowBodies(node).flatMap((body) => componentUseWarnings(body, components));
      case "fill":
        return componentUseWarnings(node.children, components);
      default:
        return [];
    }
  });
}
