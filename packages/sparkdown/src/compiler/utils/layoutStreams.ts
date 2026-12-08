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
  scalar?: true;
}

const DROPPED_ENTRIES = Symbol("droppedEntries");

export function recordDroppedEntries(node: StreamNode, dropped: DroppedEntry[]): StreamNode {
  if (dropped.length > 0) {
    Object.defineProperty(node, DROPPED_ENTRIES, { value: dropped, configurable: true });
  }
  return node;
}

export const droppedEntries = (node: object): readonly DroppedEntry[] =>
  (node as { [DROPPED_ENTRIES]?: DroppedEntry[] })[DROPPED_ENTRIES] ?? [];

export interface TemplateLine {
  variant?: string;
  speaker?: string;
}

export type TemplateLabelOf = (template: ElementNode, key: TemplateLabel) => string | undefined;

type Components = Readonly<Record<string, ComponentNode | undefined>>;

export interface TemplateCaller {
  fills: ReadonlyMap<string, readonly BodyNode[]>;
  slots: TemplateCaller | undefined;
  stack: readonly string[];
}

export const elementNames = (node: ElementNode): string[] =>
  [node.tag, node.name, ...(node.classes ?? [])].filter(
    (name): name is string => typeof name === "string" && name !== "",
  );

export interface TemplateKinds {
  kinds: ReadonlySet<string>;
  readsCallerSlot: boolean;
}

const NO_COMPONENTS: Components = {};

const NO_CALLER = {};

const kindsByTemplate = new WeakMap<ElementNode, WeakMap<object, WeakMap<object, TemplateKinds>>>();

export function templateKindsOf(
  template: ElementNode,
  components: Components = NO_COMPONENTS,
  caller?: TemplateCaller,
): TemplateKinds {
  let byComponents = kindsByTemplate.get(template);
  if (!byComponents) {
    byComponents = new WeakMap();
    kindsByTemplate.set(template, byComponents);
  }
  let byCaller = byComponents.get(components);
  if (!byCaller) {
    byCaller = new WeakMap();
    byComponents.set(components, byCaller);
  }
  const cached = byCaller.get(caller ?? NO_CALLER);
  if (cached) {
    return cached;
  }
  const kinds = new Set<string>(template.classes ?? []);
  let readsCallerSlot = false;
  const visit = (nodes: readonly BodyNode[] | undefined, stack: readonly string[], slots: TemplateCaller | undefined) => {
    for (const node of nodes ?? []) {
      if (node.kind === "element") {
        if (isTemplated(node)) {
          continue;
        }
        const component = Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
        if (!component) {
          elementNames(node).forEach((name) => kinds.add(name));
          visit(node.children, stack, slots);
        } else if (!stack.includes(node.tag)) {
          visit(component.children, [...stack, node.tag], { fills: fillsOf(node), slots, stack });
        }
      } else if (node.kind === "if" || node.kind === "match" || node.kind === "for") {
        controlFlowBodies(node).forEach((body) => visit(body, stack, slots));
      } else if (node.kind === "slot") {
        if (slots) {
          visit(slots.fills.get(node.name ?? ""), slots.stack, slots.slots);
        } else {
          readsCallerSlot = true;
        }
      }
    }
  };
  visit(template.children, [], caller);
  const result: TemplateKinds = { kinds, readsCallerSlot };
  byCaller.set(caller ?? NO_CALLER, result);
  return result;
}

export const templateKinds = (
  template: ElementNode,
  components?: Components,
  caller?: TemplateCaller,
): ReadonlySet<string> => templateKindsOf(template, components, caller).kinds;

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
  caller?: TemplateCaller;
}

export function chooseTemplate(
  node: StreamNode,
  kinds: readonly string[],
  line: TemplateLine,
  { labelOf = writtenTemplateLabel, anySpeaker = false, components, caller }: ChooseTemplateOptions = {},
): number {
  let chosen = -1;
  let best = Infinity;
  node.templates.forEach((template, index) => {
    const taken = templateKinds(template, components, caller);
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
