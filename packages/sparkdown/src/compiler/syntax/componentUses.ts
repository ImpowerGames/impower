import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode } from "../types/sparkleTypes";
import diagnostics from "./componentUses.diagnostics.ts";
import { controlFlowBodies, outerElements, type OuterElements } from "./outerElements";

export interface ComponentUseProblem {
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

const textNotShown = ({ tag, params }: ElementNode, { params: taken }: ComponentNode): Reported | undefined => {
  if ((taken ?? []).length === 0) return report(diagnostics["quoted-text-without-parameter"], { component: tag });
  return params?.length ? report(diagnostics["quoted-text-beside-argument"], { component: tag }) : undefined;
};

const holdsSelect = (nodes: readonly BodyNode[] | undefined): boolean =>
  (nodes ?? []).some((node) => {
    switch (node.kind) {
      case "element":
        return node.tag === "select" || holdsSelect(node.children);
      case "if":
      case "match":
      case "for":
        return controlFlowBodies(node).some(holdsSelect);
      default:
        return false;
    }
  });

const optionsIn = (nodes: readonly BodyNode[] | undefined): ElementNode[] =>
  (nodes ?? []).flatMap((node) => {
    switch (node.kind) {
      case "element":
        return node.tag === "option" ? [node] : [];
      case "if":
      case "match":
      case "for":
        return controlFlowBodies(node).flatMap(optionsIn);
      default:
        return [];
    }
  });

const useProblems = (
  use: ElementNode,
  component: ComponentNode,
  components: NonNullable<SparkProgram["sparkle"]>["components"],
): ComponentUseProblem[] => {
  const problems: ComponentUseProblem[] = [];
  const text = use.content?.[0];
  const unshown = text && textNotShown(use, component);
  if (unshown) {
    problems.push({ at: text, report: unshown });
  }
  if (use.tag === "dropdown" && !holdsSelect(component.children)) {
    problems.push(...optionsIn(use.children).map((option) => ({ at: option, report: report(diagnostics["option-in-dropdown"]) })));
  }
  const outer = outerElements(component, components ?? {});
  const unreached = (at: object, written: string) => {
    const refused = notApplied(written, use.tag, outer);
    if (refused) {
      problems.push({ at, report: refused });
    }
  };
  Object.entries(use.props).forEach(([prop, value]) => unreached(value, `#${prop}`));
  use.events.forEach((event) => unreached(event, `@${event.event}`));
  return problems;
};

export function componentUseProblems(
  nodes: readonly BodyNode[] | undefined,
  components: NonNullable<SparkProgram["sparkle"]>["components"],
): ComponentUseProblem[] {
  return (nodes ?? []).flatMap((node) => {
    switch (node.kind) {
      case "element": {
        const component = components && Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
        return [
          ...(component ? useProblems(node, component, components) : []),
          ...componentUseProblems(node.children, components),
          ...componentUseProblems(node.templates, components),
        ];
      }
      case "if":
      case "match":
      case "for":
        return controlFlowBodies(node).flatMap((body) => componentUseProblems(body, components));
      case "fill":
        return componentUseProblems(node.children, components);
      default:
        return [];
    }
  });
}
