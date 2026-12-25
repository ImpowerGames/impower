import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode } from "../types/sparkleTypes";
import { controlFlowBodies, outerElements, type OuterElements, type OuterMiss } from "./outerElements";

export interface ComponentUseWarning {
  at: object;
  code: "component-use";
  message: string;
}

const wrapBody = (name: string): string => `Wrap the body of \`${name}\` in one element, such as \`box { … }\`.`;

const UNREACHED: Readonly<Record<OuterMiss["reach"], (name: string) => string>> = {
  several: (name) =>
    `\`${name}\` shows several elements or components side by side, and a prop or an event written on its use needs one to go to. ${wrapBody(name)}`,
  none: (name) => `\`${name}\` has no outer element of its own for it to go to. ${wrapBody(name)}`,
};

export const notApplied = (written: string, used: string, { reached, misses }: OuterElements): string | undefined => {
  const miss = misses.find(({ reach }) => reach === "several") ?? misses[0];
  if (!miss) {
    return undefined;
  }
  if (reached.length === 0) {
    return `\`${written}\` is not applied: ${UNREACHED[miss.reach](used)}`;
  }
  return miss.name === used
    ? `\`${written}\` is not applied while \`${used}\` shows only its slot. ${wrapBody(used)}`
    : `\`${written}\` is not applied while \`${miss.name}\` shows: ${UNREACHED[miss.reach](miss.name)}`;
};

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
  const outer = outerElements(component, components ?? {});
  const unreached = (at: object, written: string) => {
    const message = notApplied(written, use.tag, outer);
    if (message !== undefined) {
      warnings.push({ at, code: "component-use", message });
    }
  };
  Object.entries(use.props).forEach(([prop, value]) => unreached(value, `#${prop}`));
  use.events.forEach((event) => unreached(event, `@${event.event}`));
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
