import {
  controlFlowBodies,
  isTemplated,
  matchesSelector,
  walkLayoutTree,
  writtenName,
  type LayoutTreeElement,
  type LayoutTreePath,
  type LayoutTreeStep,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, ForNode, IfNode, MatchNode, SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { CONTENT_TAGS, placeName } from "../inspect/LayoutCatalog";

type Sparkle = SparkProgram["sparkle"];

export type CastContent = "image" | "text";

interface Condition {
  node: IfNode | MatchNode | ForNode;
  branch: number;
  calls: readonly ElementNode[];
}

export interface CastElement extends Pick<LayoutTreeElement, "node" | "path"> {
  name: string;
  written: string;
  outer: LayoutTreePath;
  conditions: readonly Condition[];
}

type ByTemplate = ReadonlyMap<ElementNode, readonly CastElement[]>;

const elementsBySparkle = new WeakMap<object, Map<string, ByTemplate>>();

const sameList = <T>(a: readonly T[], b: readonly T[], same: (one: T, other: T) => boolean = Object.is): boolean =>
  a.length === b.length && a.every((item, index) => same(item, b[index]!));

const branchOf = (step: LayoutTreeStep): number | undefined =>
  step.kind === "branch" ? step.branch : step.kind === "loop" ? (step.empty ? -1 : 0) : undefined;

const sameStep = (a: LayoutTreeStep, b: LayoutTreeStep): boolean =>
  a.kind === b.kind && (a.kind === "slot" || (b.kind !== "slot" && a.node === b.node)) && branchOf(a) === branchOf(b);

const sameCondition = (a: Condition, b: Condition): boolean => a.node === b.node && sameList(a.calls, b.calls);

const conditionsOf = (path: LayoutTreePath): Condition[] => {
  const conditions: Condition[] = [];
  let calls: readonly ElementNode[] = [];
  for (const step of path) {
    if (step.kind === "call") {
      calls = [...calls, step.node];
    } else if (step.kind === "slot") {
      calls = calls.slice(0, -1);
    } else {
      conditions.push({ node: step.node, branch: branchOf(step)!, calls });
    }
  }
  return conditions;
};

const findElements = (sparkle: Sparkle | undefined, layout: string): ByTemplate => {
  const found = new Map<ElementNode, CastElement[]>();
  let outer: LayoutTreePath = [];
  walkLayoutTree(sparkle, layout, ({ node, path, around, cast, template }) => {
    if (!template) {
      outer = path;
    } else if (cast && !isTemplated(node)) {
      const elements = found.get(template.choice) ?? [];
      found.set(template.choice, elements);
      elements.push({
        node,
        path,
        name: placeName(node, around),
        written: writtenName(node, around),
        outer,
        conditions: conditionsOf(path.slice(outer.length)),
      });
    }
  });
  return found;
};

const elementsOf = (sparkle: Sparkle | undefined, layout: string, template: ElementNode): readonly CastElement[] => {
  if (!sparkle) {
    return [];
  }
  let byLayout = elementsBySparkle.get(sparkle);
  if (!byLayout) {
    byLayout = new Map();
    elementsBySparkle.set(sparkle, byLayout);
  }
  let elements = byLayout.get(layout);
  if (!elements) {
    elements = findElements(sparkle, layout);
    byLayout.set(layout, elements);
  }
  return elements.get(template) ?? [];
};

const alwaysDrawn = (among: readonly (readonly Condition[])[], given: readonly Condition[]): boolean => {
  if (among.some((conditions) => conditions.length === 0)) {
    return true;
  }
  return among.some(([head]) => {
    const inside = (branch: number): boolean =>
      alwaysDrawn(
        among.flatMap(([first, ...rest]) => (sameCondition(first!, head!) && first!.branch === branch ? [rest] : [])),
        given,
      );
    const taken = given.find((condition) => sameCondition(condition, head!));
    if (taken) {
      return inside(taken.branch);
    }
    const bodies = controlFlowBodies(head!.node);
    return bodies.every((_body, index) => inside(index === bodies.length - 1 ? -1 : index));
  });
};

export function castTakers(
  sparkle: Sparkle | undefined,
  layout: string,
  template: ElementNode | undefined,
  target: string,
  content: CastContent,
): CastElement[] {
  const matches = (template ? elementsOf(sparkle, layout, template) : []).filter(
    ({ name, written }) => matchesSelector(written, target) || (content === "image" && matchesSelector(name, target)),
  );
  const isNamed = ({ name, written }: CastElement) => name === target || written === target;
  const named = matches.filter(isNamed);
  const others = matches.filter(
    (element) =>
      !isNamed(element) &&
      !element.name.split(" ").some((word) => CONTENT_TAGS.has(word)) &&
      !alwaysDrawn(
        named.filter(({ outer }) => sameList(outer, element.outer, sameStep)).map(({ conditions }) => conditions),
        element.conditions,
      ),
  );
  return [...named, ...others];
}
