import type { SparkProgram } from "../types/programTypes";
import type { BodyNode, ComponentNode, ElementNode, StreamNode } from "../types/sparkleTypes";
import { hashText } from "../../morph/hash";
import { liveEntryProps, liveStreamProps, writtenStreamProp, type EntryPropName } from "./streamProps";
import { controlFlowBodies, fillsOf, isCast, isStream, isTemplated, walkLayoutTree, type LayoutTreePath, type TemplateCaller } from "./layoutTree";
import { isBuiltInLineKind, isContent, kindAround, kindOf } from "./contentKinds";
import { componentBody, lineNames } from "./outerElements";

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

export interface TemplateKinds {
  kinds: ReadonlySet<string>;
  readsCaller: boolean;
}

const NO_COMPONENTS: Components = {};

const NO_CALLER = {};

const kindsByTemplate = new WeakMap<
  ElementNode,
  WeakMap<object, WeakMap<object, Map<string | undefined, TemplateKinds>>>
>();

export function templateKindsOf(
  template: ElementNode,
  components: Components = NO_COMPONENTS,
  caller?: TemplateCaller,
  around?: string,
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
  let byAround = byCaller.get(caller ?? NO_CALLER);
  if (!byAround) {
    byAround = new Map();
    byCaller.set(caller ?? NO_CALLER, byAround);
  }
  const cached = byAround.get(around);
  if (cached) {
    return cached;
  }
  const own = kindOf(template);
  const inside = kindAround(template, around);
  const kinds = new Set<string>([...(template.classes ?? []).filter((name) => !isBuiltInLineKind(name)), ...(own ? [own] : [])]);
  let readsCaller = false;
  const visit = (nodes: readonly BodyNode[] | undefined, stack: readonly string[], slots: TemplateCaller | undefined) => {
    for (const node of nodes ?? []) {
      if (node.kind === "element") {
        if (isTemplated(node)) {
          continue;
        }
        const component = Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
        if (!component) {
          lineNames(node, inside).forEach((name) => kinds.add(name));
          readsCaller ||= isContent(node) && kindOf(node, inside) === undefined;
          visit(node.children, stack, slots);
        } else if (!stack.includes(node.tag)) {
          visit(componentBody(component, node), [...stack, node.tag], { fills: fillsOf(node), slots, stack });
        }
      } else if (node.kind === "if" || node.kind === "match" || node.kind === "for") {
        controlFlowBodies(node).forEach((body) => visit(body, stack, slots));
      } else if (node.kind === "slot") {
        if (slots) {
          visit(slots.fills.get(node.name ?? ""), slots.stack, slots.slots);
        } else {
          readsCaller = true;
        }
      }
    }
  };
  visit(template.children, [], caller);
  const result: TemplateKinds = { kinds, readsCaller };
  byAround.set(around, result);
  return result;
}

export const templateKinds = (
  template: ElementNode,
  components?: Components,
  caller?: TemplateCaller,
  around?: string,
): ReadonlySet<string> => templateKindsOf(template, components, caller, around).kinds;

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
  around?: string;
}

export function chooseTemplate(
  node: StreamNode,
  kinds: readonly string[],
  line: TemplateLine,
  { labelOf = writtenTemplateLabel, anySpeaker = false, components, caller, around }: ChooseTemplateOptions = {},
): number {
  let chosen = -1;
  let best = Infinity;
  node.templates.forEach((template, index) => {
    const taken = templateKinds(template, components, caller, around);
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

export function layoutStreams(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
): StreamNode[] {
  return layoutTemplated(sparkle, layoutName, isStream);
}

export function templatesReadScope(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
): boolean {
  const streams = layoutStreams(sparkle, layoutName);
  return (
    streams.some(readsLiveProps) ||
    [...streams, ...layoutCasts(sparkle, layoutName)].some((node) =>
      node.templates.some((template) =>
        (["variant", "speaker"] as const).some(
          (key) => Object.hasOwn(template.props ?? {}, key) && template.props[key]!.kind !== "literal",
        ),
      ),
    )
  );
}

export function layoutCasts(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
): StreamNode[] {
  return layoutTemplated(sparkle, layoutName, isCast);
}

const callersBySparkle = new WeakMap<object, Map<string, (TemplateCaller | undefined)[]>>();

export function layoutStreamCallers(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
): (TemplateCaller | undefined)[] {
  if (!sparkle) {
    return [];
  }
  let byLayout = callersBySparkle.get(sparkle);
  if (!byLayout) {
    byLayout = new Map();
    callersBySparkle.set(sparkle, byLayout);
  }
  const cached = byLayout.get(layoutName);
  if (cached) {
    return cached;
  }
  const callers: (TemplateCaller | undefined)[] = [];
  layoutTemplated(sparkle, layoutName, isStream, callers);
  byLayout.set(layoutName, callers);
  return callers;
}

export interface LineRegion {
  path: LayoutTreePath;
  template?: { owner: StreamNode; index: number };
}

export interface TemplatedPaths {
  owners: ReadonlyMap<ElementNode, readonly LayoutTreePath[]>;
  regions: ReadonlyMap<object, readonly LayoutTreePath[]>;
  lineRegions: ReadonlyMap<object, readonly LineRegion[]>;
}

const pathsBySparkle = new WeakMap<object, Map<string, TemplatedPaths>>();

const samePath = (a: LayoutTreePath, b: LayoutTreePath): boolean =>
  a.length === b.length && a.every((step, index) => step === b[index]);

const noteRegions = <Region>(
  regions: Map<object, Region[]>,
  path: LayoutTreePath,
  region: (before: LayoutTreePath) => Region,
  same: (region: Region, other: Region) => boolean,
): void =>
  path.forEach((step, index) => {
    if (step.kind !== "branch" && step.kind !== "loop") {
      return;
    }
    const found = region(path.slice(0, index));
    const known = regions.get(step.node) ?? [];
    if (!known.some((other) => same(other, found))) {
      regions.set(step.node, [...known, found]);
    }
  });

const sameLineRegion = (a: LineRegion, b: LineRegion): boolean =>
  samePath(a.path, b.path) && a.template?.owner === b.template?.owner && a.template?.index === b.template?.index;

function findTemplatedPaths(sparkle: SparkProgram["sparkle"] | undefined, layoutName: string): TemplatedPaths {
  const owners = new Map<ElementNode, LayoutTreePath[]>();
  const regions = new Map<object, LayoutTreePath[]>();
  const lineRegions = new Map<object, LineRegion[]>();
  walkLayoutTree(sparkle, layoutName, ({ node, cast, template, around, path }) => {
    if (!isTemplated(node)) {
      if (!cast && lineNames(node, around).length > 0) {
        const at = template && { template: { owner: template.owner, index: template.index } };
        noteRegions(lineRegions, path, (before) => ({ path: before, ...at }), sameLineRegion);
      }
      return;
    }
    if (template) {
      return;
    }
    owners.set(node, [...(owners.get(node) ?? []), path]);
    noteRegions(regions, path, (before) => before, samePath);
  });
  regions.forEach((_paths, node) => lineRegions.delete(node));
  return { owners, regions, lineRegions };
}

export function templatedPaths(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
): TemplatedPaths {
  if (!sparkle) {
    return findTemplatedPaths(sparkle, layoutName);
  }
  let byLayout = pathsBySparkle.get(sparkle);
  if (!byLayout) {
    byLayout = new Map();
    pathsBySparkle.set(sparkle, byLayout);
  }
  let paths = byLayout.get(layoutName);
  if (!paths) {
    paths = findTemplatedPaths(sparkle, layoutName);
    byLayout.set(layoutName, paths);
  }
  return paths;
}

export const canHide = (
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
  node: StreamNode,
): boolean =>
  (templatedPaths(sparkle, layoutName).owners.get(node) ?? []).every((path) =>
    path.some((step) => step.kind === "branch" || step.kind === "loop"),
  );

type LayoutWords = Map<string, Set<ElementNode | undefined>>;

const wordsBySparkle = new WeakMap<object, Map<string, LayoutWords>>();

function findLayoutWords(sparkle: SparkProgram["sparkle"] | undefined, layoutName: string): LayoutWords {
  const words: LayoutWords = new Map();
  walkLayoutTree(sparkle, layoutName, ({ node, template }) => {
    const names = template?.choice === node ? (node.classes ?? []) : [node.tag, ...(node.classes ?? [])];
    for (const name of names) {
      words.set(name, (words.get(name) ?? new Set()).add(template?.choice));
    }
  });
  return words;
}

function layoutWords(sparkle: SparkProgram["sparkle"] | undefined, layoutName: string): LayoutWords {
  if (!sparkle) {
    return new Map();
  }
  let byLayout = wordsBySparkle.get(sparkle);
  if (!byLayout) {
    byLayout = new Map();
    wordsBySparkle.set(sparkle, byLayout);
  }
  let words = byLayout.get(layoutName);
  if (!words) {
    words = findLayoutWords(sparkle, layoutName);
    byLayout.set(layoutName, words);
  }
  return words;
}

export const layoutNamesElement = (
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
  word: string,
  template: ElementNode,
): boolean => [...(layoutWords(sparkle, layoutName).get(word) ?? [])].some((owner) => owner !== template);

function layoutTemplated(
  sparkle: SparkProgram["sparkle"] | undefined,
  layoutName: string,
  wanted: (node: ElementNode) => boolean,
  callers?: (TemplateCaller | undefined)[],
): StreamNode[] {
  const found: StreamNode[] = [];
  walkLayoutTree(sparkle, layoutName, ({ node, template, slots }) => {
    if (!template && isTemplated(node) && wanted(node) && !found.includes(node)) {
      found.push(node);
      callers?.push(slots);
    }
  });
  return found;
}
