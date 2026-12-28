import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode } from "../types/sparkleTypes";
import diagnostics from "./componentUses.diagnostics.ts";
import { controlFlowBodies, outerElements, type OuterElements } from "./outerElements";

export interface ComponentUseWarning {
  at: object;
  report: Reported;
}

const notApplied = (written: string, used: string, { reached, misses }: OuterElements): Reported | undefined => {
  const miss = misses.find(({ reach }) => reach === "several") ?? misses[0];
  if (!miss) {
    return undefined;
  }
  if (reached.length === 0) {
    return report(diagnostics[miss.reach === "several" ? "prop-on-several-elements" : "prop-without-outer-element"], { written, component: used });
  }
  if (miss.name === used) return report(diagnostics["prop-on-slot-only"], { written, component: used });
  return report(diagnostics[miss.reach === "several" ? "prop-while-several-elements" : "prop-while-no-outer-element"], {
    written,
    component: miss.name,
  });
};

const textNotShown = ({ tag, classes }: ElementNode, takesParams: boolean): Reported =>
  report(diagnostics[takesParams ? "quoted-component-text" : "quoted-text-without-parameter"], {
    component: tag,
    call: [`${tag}("…")`, ...classes].join("."),
  });

const useWarnings = (
  use: ElementNode,
  component: ComponentNode,
  components: NonNullable<SparkProgram["sparkle"]>["components"],
): ComponentUseWarning[] => {
  const warnings: ComponentUseWarning[] = [];
  const text = use.content?.[0];
  if (text) {
    warnings.push({ at: text, report: textNotShown(use, (component.params ?? []).length > 0) });
  }
  const outer = outerElements(component, components ?? {});
  const unreached = (at: object, written: string) => {
    const refused = notApplied(written, use.tag, outer);
    if (refused) {
      warnings.push({ at, report: refused });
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
