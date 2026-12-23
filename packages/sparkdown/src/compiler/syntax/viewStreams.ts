import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode, StreamNode } from "../types/sparkleTypes";
import { hashText } from "../../morph/hash";
import { liveEntryProps, liveStreamProps, writtenStreamProp, type EntryPropName } from "./streamProps";
import { controlFlowBodies, fillsOf, isCast, isStream, isTemplated, walkViewTree, type ViewTreePath, type TemplateCaller } from "./viewTree";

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

export const droppedEntries = (node: object): readonly DroppedEntry[] =>
  (node as { [DROPPED_ENTRIES]?: DroppedEntry[] })[DROPPED_ENTRIES] ?? [];

export interface TemplateLine {
  variant?: string;
  speaker?: string;
}

export type TemplateLabelOf = (template: ElementNode, key: TemplateLabel) => string | undefined;

type Components = Readonly<Record<string, ComponentNode | undefined>>;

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

export const ADD_AFTER = "after";

export type EntryPropOf = (template: ElementNode, name: EntryPropName) => string | number | boolean | undefined;

export const addsAfter = (template: ElementNode | undefined, propOf: EntryPropOf = writtenStreamProp): boolean =>
  template !== undefined && propOf(template, "add") === ADD_AFTER;

export const fromWord = (
  template: ElementNode | undefined,
  propOf: EntryPropOf = writtenStreamProp,
): string | undefined => {
  const word = template && propOf(template, "from");
  return typeof word === "string" && /^[\w-]+$/.test(word) ? word : undefined;
};

export const readsLiveProps = (node: StreamNode): boolean =>
  liveStreamProps(node).length > 0 || node.templates.some((template) => liveEntryProps(template).length > 0);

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

const POSITIONAL_KEYS: ReadonlySet<string> = new Set(["exprId", "span"]);

const signatures = new WeakMap<ElementNode, string>();

export function templateSignature(template: ElementNode): string {
  const cached = signatures.get(template);
  if (cached !== undefined) {
    return cached;
  }
  const signature = hashText(
    JSON.stringify(template, (key, value) => (POSITIONAL_KEYS.has(key) ? undefined : value)),
  );
  signatures.set(template, signature);
  return signature;
}

export function findTemplate(
  templates: readonly ElementNode[],
  index: number | undefined,
  signature: string | undefined,
): ElementNode | undefined {
  const atIndex = index !== undefined ? templates[index] : undefined;
  if (signature === undefined) {
    return atIndex;
  }
  if (atIndex && templateSignature(atIndex) === signature) {
    return atIndex;
  }
  return templates.find((template) => templateSignature(template) === signature);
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

export function viewStreams(
  sparkle: SparkProgram["sparkle"] | undefined,
  viewName: string,
): StreamNode[] {
  return viewTemplated(sparkle, viewName, isStream);
}

export function templatesReadScope(
  sparkle: SparkProgram["sparkle"] | undefined,
  viewName: string,
): boolean {
  const streams = viewStreams(sparkle, viewName);
  return (
    streams.some(readsLiveProps) ||
    [...streams, ...viewCasts(sparkle, viewName)].some((node) =>
      node.templates.some((template) =>
        (["variant", "speaker"] as const).some(
          (key) => Object.hasOwn(template.props ?? {}, key) && template.props[key]!.kind !== "literal",
        ),
      ),
    )
  );
}

export function viewCasts(
  sparkle: SparkProgram["sparkle"] | undefined,
  viewName: string,
): StreamNode[] {
  return viewTemplated(sparkle, viewName, isCast);
}

const callersBySparkle = new WeakMap<object, Map<string, (TemplateCaller | undefined)[]>>();

export function viewStreamCallers(
  sparkle: SparkProgram["sparkle"] | undefined,
  viewName: string,
): (TemplateCaller | undefined)[] {
  if (!sparkle) {
    return [];
  }
  let byView = callersBySparkle.get(sparkle);
  if (!byView) {
    byView = new Map();
    callersBySparkle.set(sparkle, byView);
  }
  const cached = byView.get(viewName);
  if (cached) {
    return cached;
  }
  const callers: (TemplateCaller | undefined)[] = [];
  viewTemplated(sparkle, viewName, isStream, callers);
  byView.set(viewName, callers);
  return callers;
}

export interface TemplatedPaths {
  owners: ReadonlyMap<ElementNode, readonly ViewTreePath[]>;
  regions: ReadonlyMap<object, readonly ViewTreePath[]>;
}

const pathsBySparkle = new WeakMap<object, Map<string, TemplatedPaths>>();

const samePath = (a: ViewTreePath, b: ViewTreePath): boolean =>
  a.length === b.length && a.every((step, index) => step === b[index]);

function findTemplatedPaths(sparkle: SparkProgram["sparkle"] | undefined, viewName: string): TemplatedPaths {
  const owners = new Map<ElementNode, ViewTreePath[]>();
  const regions = new Map<object, ViewTreePath[]>();
  walkViewTree(sparkle, viewName, ({ node, template, screen, path }) => {
    if (template || screen || !isTemplated(node)) {
      return;
    }
    owners.set(node, [...(owners.get(node) ?? []), path]);
    path.forEach((step, index) => {
      if (step.kind !== "branch" && step.kind !== "loop") {
        return;
      }
      const before = path.slice(0, index);
      const known = regions.get(step.node) ?? [];
      if (!known.some((other) => samePath(other, before))) {
        regions.set(step.node, [...known, before]);
      }
    });
  });
  return { owners, regions };
}

export function templatedPaths(
  sparkle: SparkProgram["sparkle"] | undefined,
  viewName: string,
): TemplatedPaths {
  if (!sparkle) {
    return findTemplatedPaths(sparkle, viewName);
  }
  let byView = pathsBySparkle.get(sparkle);
  if (!byView) {
    byView = new Map();
    pathsBySparkle.set(sparkle, byView);
  }
  let paths = byView.get(viewName);
  if (!paths) {
    paths = findTemplatedPaths(sparkle, viewName);
    byView.set(viewName, paths);
  }
  return paths;
}

export const canHide = (
  sparkle: SparkProgram["sparkle"] | undefined,
  viewName: string,
  node: StreamNode,
): boolean =>
  (templatedPaths(sparkle, viewName).owners.get(node) ?? []).every((path) =>
    path.some((step) => step.kind === "branch" || step.kind === "loop"),
  );

type ViewWords = Map<string, Set<ElementNode | undefined>>;

const wordsBySparkle = new WeakMap<object, Map<string, ViewWords>>();

function findViewWords(sparkle: SparkProgram["sparkle"] | undefined, viewName: string): ViewWords {
  const words: ViewWords = new Map();
  walkViewTree(sparkle, viewName, ({ node, template, screen }) => {
    if (screen) {
      return;
    }
    const names = template?.choice === node ? (node.classes ?? []) : [node.tag, ...(node.classes ?? [])];
    for (const name of names) {
      words.set(name, (words.get(name) ?? new Set()).add(template?.choice));
    }
  });
  return words;
}

function viewWords(sparkle: SparkProgram["sparkle"] | undefined, viewName: string): ViewWords {
  if (!sparkle) {
    return new Map();
  }
  let byView = wordsBySparkle.get(sparkle);
  if (!byView) {
    byView = new Map();
    wordsBySparkle.set(sparkle, byView);
  }
  let words = byView.get(viewName);
  if (!words) {
    words = findViewWords(sparkle, viewName);
    byView.set(viewName, words);
  }
  return words;
}

export const viewNamesElement = (
  sparkle: SparkProgram["sparkle"] | undefined,
  viewName: string,
  word: string,
  template: ElementNode,
): boolean => [...(viewWords(sparkle, viewName).get(word) ?? [])].some((owner) => owner !== template);

function viewTemplated(
  sparkle: SparkProgram["sparkle"] | undefined,
  viewName: string,
  wanted: (node: ElementNode) => boolean,
  callers?: (TemplateCaller | undefined)[],
): StreamNode[] {
  const found: StreamNode[] = [];
  walkViewTree(sparkle, viewName, ({ node, template, screen, slots }) => {
    if (!template && !screen && isTemplated(node) && wanted(node) && !found.includes(node)) {
      found.push(node);
      callers?.push(slots);
    }
  });
  return found;
}
