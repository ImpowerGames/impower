import {
  callsAlong,
  controlFlowBodies,
  isCast,
  isTemplated,
  matchesSelector,
  walkLayoutTree,
  writtenName,
  type LayoutTreeElement,
  type LayoutTreePath,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, ForNode, IfNode, MatchNode, SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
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
  drawing: number;
  conditions: readonly Condition[];
}

type ByCast = ReadonlyMap<StreamNode, ReadonlyMap<ElementNode, readonly CastElement[]>>;

const elementsBySparkle = new WeakMap<object, Map<string, ByCast>>();

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index]);

const sameCondition = (a: Condition, b: Condition): boolean => a.node === b.node && sameList(a.calls, b.calls);

const conditionsOf = (path: LayoutTreePath): Condition[] =>
  path.flatMap((step, index) => {
    if (step.kind === "call" || step.kind === "slot") {
      return [];
    }
    const branch = step.kind === "branch" ? step.branch : step.empty ? -1 : 0;
    return [{ node: step.node, branch, calls: callsAlong(path.slice(0, index)) }];
  });

const findElements = (sparkle: Sparkle | undefined, layout: string): ByCast => {
  const found = new Map<StreamNode, Map<ElementNode, CastElement[]>>();
  const drawings = new Map<ElementNode, number>();
  let depth = 0;
  walkLayoutTree(sparkle, layout, ({ node, path, around, cast, template }) => {
    if (!template) {
      if (isCast(node)) {
        depth = path.length;
        drawings.set(node, (drawings.get(node) ?? 0) + 1);
      }
    } else if (cast && !isTemplated(node)) {
      const byTemplate = found.get(template.owner) ?? new Map<ElementNode, CastElement[]>();
      found.set(template.owner, byTemplate);
      const elements = byTemplate.get(template.choice) ?? [];
      byTemplate.set(template.choice, elements);
      elements.push({
        node,
        path,
        name: placeName(node, around),
        written: writtenName(node, around),
        drawing: drawings.get(template.owner)! - 1,
        conditions: conditionsOf(path.slice(depth)),
      });
    }
  });
  return found;
};

const elementsOf = (
  sparkle: Sparkle | undefined,
  layout: string,
  cast: StreamNode,
  template: ElementNode,
): readonly CastElement[] => {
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
  return elements.get(cast)?.get(template) ?? [];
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
  { cast, template }: { cast: StreamNode | undefined; template: ElementNode | undefined },
  target: string,
  content: CastContent,
  drawn: (cast: StreamNode) => ReadonlySet<number>,
): CastElement[] {
  const elements = cast && template ? elementsOf(sparkle, layout, cast, template) : [];
  const shown = cast && elements.some(({ drawing }) => drawing > 0) ? drawn(cast) : undefined;
  const matches = elements.filter(
    ({ name, written, drawing }) =>
      (!shown || shown.has(drawing)) &&
      (matchesSelector(written, target) || (content === "image" && matchesSelector(name, target))),
  );
  const isNamed = ({ name, written }: CastElement) => name === target || written === target;
  const named = matches.filter(isNamed);
  const others = matches.filter(
    (element) =>
      !isNamed(element) &&
      !element.name.split(" ").some((word) => CONTENT_TAGS.has(word)) &&
      !alwaysDrawn(
        named.filter(({ drawing }) => drawing === element.drawing).map(({ conditions }) => conditions),
        element.conditions,
      ),
  );
  return [...named, ...others];
}
