import type { SparkProgram } from "../types/SparkProgram";
import type { BodyNode, ComponentNode, ElementNode, StreamNode } from "../types/SparkleNode";
import { controlFlowBodies, fillsOf, walkLayoutTree } from "./layoutTree";

export const TEMPLATED_TAGS: ReadonlySet<string> = new Set(["stream", "cast"]);

export const TEMPLATE_TAG = "template";

export const isTemplated = (node: ElementNode): node is StreamNode =>
  node.templates !== undefined;

export const isStream = (node: ElementNode): node is StreamNode =>
  isTemplated(node) && node.tag === "stream";

export const isCast = (node: ElementNode): node is StreamNode =>
  isTemplated(node) && node.tag === "cast";

export type TemplateLabel = "variant" | "speaker";

export interface DroppedEntry {
  tag: string;
  head: string;
}

const DROPPED_ENTRIES = Symbol("droppedEntries");

export function recordDroppedEntries(node: StreamNode, dropped: DroppedEntry[]): StreamNode {
  if (dropped.length > 0) {
    Object.defineProperty(node, DROPPED_ENTRIES, { value: dropped, configurable: true });
  }
  return node;
}

export const droppedEntries = (node: StreamNode): readonly DroppedEntry[] =>
  (node as { [DROPPED_ENTRIES]?: DroppedEntry[] })[DROPPED_ENTRIES] ?? [];

export interface TemplateLine {
  variant?: string;
  speaker?: string;
}

export type TemplateLabelOf = (template: ElementNode, key: TemplateLabel) => string | undefined;

type Components = Readonly<Record<string, ComponentNode | undefined>>;

interface Caller {
  fills: ReadonlyMap<string, BodyNode[]>;
  outer: Caller | undefined;
}

const names = (node: ElementNode): string[] =>
  [node.tag, node.name, ...(node.classes ?? [])].filter(
    (name): name is string => typeof name === "string" && name !== "",
  );

const kindsByTemplate = new WeakMap<ElementNode, WeakMap<object, ReadonlySet<string>>>();

const NO_COMPONENTS: Components = {};

export function templateKinds(
  template: ElementNode,
  components: Components = NO_COMPONENTS,
): ReadonlySet<string> {
  let byComponents = kindsByTemplate.get(template);
  const cached = byComponents?.get(components);
  if (cached) {
    return cached;
  }
  const found = new Set<string>(template.classes ?? []);
  const visit = (nodes: readonly BodyNode[] | undefined, calls: readonly string[], caller?: Caller) => {
    for (const node of nodes ?? []) {
      if (node.kind === "element") {
        if (isTemplated(node)) {
          continue;
        }
        const component = Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
        if (!component) {
          names(node).forEach((name) => found.add(name));
          visit(node.children, calls, caller);
        } else if (!calls.includes(node.tag)) {
          visit(component.children, [...calls, node.tag], { fills: fillsOf(node), outer: caller });
        }
      } else if (node.kind === "if" || node.kind === "match" || node.kind === "for") {
        controlFlowBodies(node).forEach((body) => visit(body, calls, caller));
      } else if (node.kind === "slot" && caller) {
        visit(caller.fills.get(node.name ?? ""), calls, caller.outer);
      }
    }
  };
  visit(template.children, []);
  if (!byComponents) {
    byComponents = new WeakMap();
    kindsByTemplate.set(template, byComponents);
  }
  byComponents.set(components, found);
  return found;
}

export const writtenTemplateLabel: TemplateLabelOf = (template, key) => {
  const prop = Object.hasOwn(template.props ?? {}, key) ? template.props[key] : undefined;
  return prop?.kind === "literal" && prop.value !== "" ? String(prop.value) : undefined;
};

const limits = (template: ElementNode, key: TemplateLabel): boolean =>
  Object.hasOwn(template.props ?? {}, key);

export interface ChooseTemplateOptions {
  labelOf?: TemplateLabelOf;
  anySpeaker?: boolean;
  components?: Components;
}

export function chooseTemplate(
  node: StreamNode,
  kinds: readonly string[],
  line: TemplateLine,
  { labelOf = writtenTemplateLabel, anySpeaker = false, components }: ChooseTemplateOptions = {},
): number {
  let chosen = -1;
  let best = Infinity;
  node.templates.forEach((template, index) => {
    const taken = templateKinds(template, components);
    if (!kinds.some((kind) => taken.has(kind))) {
      return;
    }
    const matches = (key: TemplateLabel) => {
      const value = labelOf(template, key);
      return value !== undefined && value === line[key];
    };
    const variant = limits(template, "variant");
    const speaker = limits(template, "speaker") && !anySpeaker;
    if ((variant && !matches("variant")) || (speaker && !matches("speaker"))) {
      return;
    }
    const rank = variant ? (speaker ? 0 : 1) : speaker ? 2 : 3;
    if (rank < best) {
      best = rank;
      chosen = index;
    }
  });
  return chosen;
}

export function chooseCastTemplate(
  node: StreamNode,
  character: string,
  labelOf: TemplateLabelOf = writtenTemplateLabel,
): number {
  const own = node.templates.findIndex(
    (template) => limits(template, "speaker") && labelOf(template, "speaker") === character,
  );
  return own >= 0 ? own : node.templates.findIndex((template) => !limits(template, "speaker"));
}

export function layoutStreams(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
): StreamNode[] {
  return layoutTemplated(sparkle, layoutName, isStream);
}

export function layoutCasts(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
): StreamNode[] {
  return layoutTemplated(sparkle, layoutName, isCast);
}

function layoutTemplated(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
  wanted: (node: ElementNode) => boolean,
): StreamNode[] {
  const found: StreamNode[] = [];
  walkLayoutTree(sparkle, layoutName, ({ node, template, screen }) => {
    if (!template && !screen && isTemplated(node) && wanted(node) && !found.includes(node)) {
      found.push(node);
    }
  });
  return found;
}
