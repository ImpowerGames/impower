import { setStructField } from "../../program/StructDefinition";
import { ownEntry } from "../../program/startingValueLiterals";
import {
  ATTRIBUTE_ROOT,
  evaluateAttributeVisibility,
  type AttributeFolder,
  type AttributeSelection,
  type AttributeVocabulary,
} from "../../attributes";
import { resolveImageAttributes } from "../syntax/imageResolution";
import { parseMorphConditions } from "./morphSchema";
import { normalizeMorphKeyframes } from "./normalizeMorphKeyframes";

type ImageContext = { [type: string]: { [name: string]: any } };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === "object" && !Array.isArray(value);

export interface MorphCondition {
  group: string;
  state: string;
}

export interface MorphRequirements {
  groups: Map<string, Set<string>>;
  start: Map<string, string>;
  rest: Map<string, string>;
  labels: Set<string>;
  when: MorphCondition[];
  unless: MorphCondition[];
}

const plainState = (container: unknown): string | undefined => {
  const state = isRecord(container) ? container["state"] : undefined;
  return typeof state === "string" && state && !state.includes(".") ? state : undefined;
};

export function morphRequirements(morph: Record<string, unknown>): MorphRequirements {
  const groups = new Map<string, Set<string>>();
  const start = new Map<string, string>();
  const rest = new Map<string, string>();
  const labels = new Set<string>();
  const keyframes = Array.isArray(morph["keyframes"])
    ? normalizeMorphKeyframes(morph["keyframes"])
        .map((frame, index) => ({ frame, index }))
        .sort((a, b) => a.frame["offset"] as number - (b.frame["offset"] as number) || a.index - b.index)
        .map(({ frame }) => frame)
    : [];
  keyframes.forEach((keyframe, index) => {
    for (const [key, container] of Object.entries(keyframe)) {
      if (key === "offset" || !isRecord(container)) continue;
      const state = plainState(container);
      if (state) {
        if (!groups.has(key)) groups.set(key, new Set());
        groups.get(key)!.add(state);
        if (index === 0) start.set(key, state);
        rest.set(key, state);
      }
      if (Object.keys(container).some((k) => k !== "state")) labels.add(key);
    }
  });
  if (isRecord(morph["rest"])) {
    for (const [group, container] of Object.entries(morph["rest"])) {
      const state = plainState(container);
      if (!state || !groups.has(group)) continue;
      groups.get(group)!.add(state);
      rest.set(group, state);
    }
  }
  if (isRecord(morph["layers"])) {
    for (const label of Object.keys(morph["layers"])) labels.add(label);
  }
  if (Array.isArray(morph["clips"])) {
    for (const clip of morph["clips"]) {
      if (!isRecord(clip)) continue;
      for (const field of ["between", "targets"]) {
        const list = clip[field];
        if (Array.isArray(list)) {
          for (const label of list) if (typeof label === "string") labels.add(label);
        }
      }
    }
  }
  return {
    groups,
    start,
    rest,
    labels,
    when: parseMorphConditions(morph["when"]) ?? [],
    unless: parseMorphConditions(morph["unless"]) ?? [],
  };
}

export interface MorphVariantProblem {
  group: string;
  folder: string;
  states: string[];
}

export const undrawnStates = ({ states }: MorphVariantProblem): string => states.map((state) => `\`${state}\``).join(" or ");

export const undrawnFolders = (problems: readonly MorphVariantProblem[]): string =>
  problems.map((problem) => `folder "${problem.folder}" draws no ${undrawnStates(problem)}`).join("; ");

export interface MorphVariantBinding {
  name: string;
  selection: AttributeSelection;
  status: "active" | "excluded" | "skipped";
  rest: Record<string, string>;
  problems: MorphVariantProblem[];
}

export interface MorphCandidate {
  image: string;
  type: "image" | "layeredimage";
  uri?: string;
  vocabulary: AttributeVocabulary;
  missingGroups: string[];
  missingStates: { group: string; state: string }[];
  compatible: boolean;
  excluded: boolean;
  variants: MorphVariantBinding[];
}

export interface MorphBinding {
  requirements: MorphRequirements;
  candidates: MorphCandidate[];
}

export function groupHasState(
  vocabulary: AttributeVocabulary,
  group: string,
  state: string,
): boolean {
  return (ownEntry(vocabulary.groups, group)?.options ?? []).includes(state);
}

export function morphImages(context: ImageContext): {
  name: string;
  type: "image" | "layeredimage";
  struct: any;
  vocabulary: AttributeVocabulary;
}[] {
  const images: ReturnType<typeof morphImages> = [];
  for (const type of ["image", "layeredimage"] as const) {
    for (const [name, struct] of Object.entries(context[type] ?? {})) {
      if (name.startsWith("$") || !struct || typeof struct !== "object") continue;
      const vocabulary = resolveImageAttributes(context, struct).vocabulary;
      if (!vocabulary || Object.keys(vocabulary.groups).length === 0) continue;
      images.push({ name, type, struct, vocabulary });
    }
  }
  return images;
}

function folderChoices(
  vocabulary: AttributeVocabulary,
  selection: AttributeSelection,
  group: string,
  folder: string,
): string[] {
  if (Object.hasOwn(selection, group)) return [selection[group]!];
  const seen = new Set<string>();
  let key: string | undefined = folder;
  while (key && !seen.has(key)) {
    seen.add(key);
    const scope: AttributeFolder | undefined = vocabulary.folders[key];
    if (scope && Object.hasOwn(scope.defaults, group) && scope.defaults[group]?.length) {
      return scope.defaults[group]!;
    }
    key = scope?.parent;
  }
  return vocabulary.groups[group]?.switch ? ["off"] : [];
}

const groupFolders = new WeakMap<AttributeVocabulary, Map<string, [string, AttributeFolder][]>>();

function drawingFolders(
  vocabulary: AttributeVocabulary,
  visible: Record<string, boolean>,
  group: string,
): [string, AttributeFolder][] {
  let byGroup = groupFolders.get(vocabulary);
  if (!byGroup) {
    byGroup = new Map();
    for (const entry of Object.entries(vocabulary.folders)) {
      for (const [drawn, options] of Object.entries(entry[1].options)) {
        if (!options.length) continue;
        const list = byGroup.get(drawn) ?? [];
        list.push(entry);
        byGroup.set(drawn, list);
      }
    }
    groupFolders.set(vocabulary, byGroup);
  }
  return (byGroup.get(group) ?? []).filter(([key]) => key === ATTRIBUTE_ROOT || visible[key]);
}

export function lookChoices(
  vocabulary: AttributeVocabulary,
  selection: AttributeSelection,
  group: string,
  visible: Record<string, boolean> = visibleIn(vocabulary, selection),
): string[] {
  const choices = new Set<string>();
  for (const [key] of drawingFolders(vocabulary, visible, group)) {
    for (const choice of folderChoices(vocabulary, selection, group, key)) choices.add(choice);
  }
  return [...choices];
}

export function stateIsActive(
  vocabulary: AttributeVocabulary,
  selection: AttributeSelection,
  condition: MorphCondition,
  visible?: Record<string, boolean>,
): boolean {
  return lookChoices(vocabulary, selection, condition.group, visible).includes(condition.state);
}

export const selectionKey = (selection: AttributeSelection): string =>
  JSON.stringify(Object.entries(selection).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const VISIBILITY_MEMO_LIMIT = 256;
const visibilityMemo = new WeakMap<AttributeVocabulary, Map<string, Record<string, boolean>>>();

function visibleIn(vocabulary: AttributeVocabulary, selection: AttributeSelection): Record<string, boolean> {
  const key = selectionKey(selection);
  let memo = visibilityMemo.get(vocabulary);
  if (!memo) visibilityMemo.set(vocabulary, (memo = new Map()));
  let visible = memo.get(key);
  if (!visible) {
    if (memo.size >= VISIBILITY_MEMO_LIMIT) memo.clear();
    visible = evaluateAttributeVisibility(vocabulary, selection).visible;
    memo.set(key, visible);
  }
  return visible;
}

export function poseSelection(
  vocabulary: AttributeVocabulary,
  selection: AttributeSelection,
  pose: Readonly<Record<string, string>>,
): AttributeSelection {
  const visible = visibleIn(vocabulary, selection);
  const posed: AttributeSelection = { ...selection };
  for (const [group, state] of Object.entries(pose)) {
    const choices = lookChoices(vocabulary, selection, group, visible);
    if (choices.length > 0 && choices.every((choice) => choice === state)) continue;
    setStructField(posed, group, state);
  }
  return posed;
}

export function conditionsExclude(
  vocabulary: AttributeVocabulary,
  selection: AttributeSelection,
  requirements: Pick<MorphRequirements, "when" | "unless">,
): boolean {
  const visible = visibleIn(vocabulary, selection);
  const active = (condition: MorphCondition) => stateIsActive(vocabulary, selection, condition, visible);
  return requirements.unless.some(active) || !requirements.when.every(active);
}

export function bindVariant(
  vocabulary: AttributeVocabulary,
  name: string,
  selection: AttributeSelection,
  requirements: MorphRequirements,
): MorphVariantBinding {
  const visible = visibleIn(vocabulary, selection);
  const rest = Object.fromEntries(requirements.rest);
  if (conditionsExclude(vocabulary, selection, requirements)) {
    return { name, selection, status: "excluded", rest, problems: [] };
  }
  const problems: MorphVariantProblem[] = [];
  for (const [group, states] of requirements.groups) {
    const isSwitch = !!ownEntry(vocabulary.groups, group)?.switch;
    for (const [, folder] of drawingFolders(vocabulary, visible, group)) {
      const options = folder.options[group]!;
      const missing = [...states].filter((state) => !options.includes(state) && !(isSwitch && state === "off"));
      if (missing.length > 0) {
        problems.push({
          group,
          folder: folder.name,
          states: missing.map((state) => `${group}.${state}`),
        });
      }
    }
  }
  return { name, selection, status: problems.length > 0 ? "skipped" : "active", rest, problems };
}

export interface KeyedLook {
  name: string;
  selection: AttributeSelection;
  key: string;
}

export type MorphLooks = (image: unknown) => readonly KeyedLook[];

export function morphLooks(context: ImageContext): MorphLooks {
  let byImage: Map<unknown, KeyedLook[]> | undefined;
  return (image) => {
    if (!byImage) {
      byImage = new Map();
      for (const [name, filtered] of Object.entries(context["filteredimage"] ?? {})) {
        if (name.startsWith("$")) continue;
        const resolved = resolveImageAttributes(context, filtered);
        const list = byImage.get(resolved.image) ?? [];
        list.push({ name, selection: resolved.selection, key: selectionKey(resolved.selection) });
        byImage.set(resolved.image, list);
      }
    }
    return byImage.get(image) ?? [];
  };
}

type VariantOutcome = Pick<MorphVariantBinding, "status" | "rest" | "problems">;

const BINDING_MEMO_LIMIT = 4096;
const bindingMemo = new WeakMap<AttributeVocabulary, Map<string, VariantOutcome | boolean>>();

export const requirementsKey = (requirements: Pick<MorphRequirements, "groups" | "rest" | "when" | "unless">): string =>
  JSON.stringify([
    [...requirements.groups].map(([group, states]) => [group, [...states]]),
    [...requirements.rest],
    requirements.when,
    requirements.unless,
  ]);

const conditionsKey = (requirements: Pick<MorphRequirements, "when" | "unless">): string =>
  JSON.stringify([requirements.when, requirements.unless]);

function memoOf(vocabulary: AttributeVocabulary): Map<string, VariantOutcome | boolean> {
  let memo = bindingMemo.get(vocabulary);
  if (!memo) bindingMemo.set(vocabulary, (memo = new Map()));
  return memo;
}

function remember(memo: Map<string, VariantOutcome | boolean>, at: string, outcome: VariantOutcome | boolean): void {
  if (memo.size >= BINDING_MEMO_LIMIT) memo.clear();
  memo.set(at, outcome);
}

export function bindLook(
  vocabulary: AttributeVocabulary,
  look: { selection: AttributeSelection; key: string },
  requirements: MorphRequirements,
  key: string,
): VariantOutcome {
  const memo = memoOf(vocabulary);
  const at = `v${look.key}\u0000${key}`;
  let outcome = memo.get(at) as VariantOutcome | undefined;
  if (!outcome) {
    const { status, rest, problems } = bindVariant(vocabulary, "", look.selection, requirements);
    outcome = { status, rest, problems };
    remember(memo, at, outcome);
  }
  return outcome;
}

function memoBindVariant(
  vocabulary: AttributeVocabulary,
  look: KeyedLook,
  requirements: MorphRequirements,
  key: string,
): MorphVariantBinding {
  const outcome = bindLook(vocabulary, look, requirements, key);
  return {
    name: look.name,
    selection: look.selection,
    status: outcome.status,
    rest: { ...outcome.rest },
    problems: outcome.problems.map((problem) => ({ ...problem })),
  };
}

function memoConditionsExclude(
  vocabulary: AttributeVocabulary,
  look: KeyedLook,
  requirements: Pick<MorphRequirements, "when" | "unless">,
  key: string,
): boolean {
  const memo = memoOf(vocabulary);
  const at = `x${look.key}\u0000${key}`;
  let excluded = memo.get(at) as boolean | undefined;
  if (excluded === undefined) {
    excluded = conditionsExclude(vocabulary, look.selection, requirements);
    remember(memo, at, excluded);
  }
  return excluded;
}

export const drawsEveryState = (
  vocabulary: AttributeVocabulary,
  { groups }: Pick<MorphRequirements, "groups">,
): boolean =>
  groups.size > 0 &&
  [...groups].every(([group, states]) => [...states].every((state) => groupHasState(vocabulary, group, state)));

const NO_SELECTION_KEY = selectionKey({});

export function bindMorph(
  looksOf: MorphLooks,
  morph: Record<string, unknown>,
  images: ReturnType<typeof morphImages>,
  options: { perGroup?: boolean } = {},
): MorphBinding {
  const requirements = morphRequirements(morph);
  const driven = [...requirements.groups.keys()];
  const candidates: MorphCandidate[] = [];
  const wholeKey = requirementsKey(requirements);
  const excludeKey = conditionsKey(requirements);
  for (const image of images) {
    const present = driven.filter((group) => ownEntry(image.vocabulary.groups, group));
    if (driven.length > 0 && present.length === 0) continue;
    const missingGroups = driven.filter((group) => !ownEntry(image.vocabulary.groups, group));
    const missingStates: { group: string; state: string }[] = [];
    for (const group of present) {
      for (const state of requirements.groups.get(group)!) {
        if (!groupHasState(image.vocabulary, group, state)) {
          missingStates.push({ group, state });
        }
      }
    }
    const compatible =
      driven.length > 0 && missingGroups.length === 0 && missingStates.length === 0;
    const looks: KeyedLook[] = [{ name: image.name, selection: {}, key: NO_SELECTION_KEY }];
    for (const look of looksOf(image.struct)) {
      if (look.name !== image.name) looks.push(look);
    }
    const variants: MorphVariantBinding[] = options.perGroup
      ? present
          .filter((group) => !missingStates.some((missing) => missing.group === group))
          .flatMap((group) => {
            const single = { ...requirements, groups: new Map([[group, requirements.groups.get(group)!]]) };
            const singleKey = requirementsKey(single);
            return looks.map((look) => memoBindVariant(image.vocabulary, look, single, singleKey));
          })
      : compatible
        ? looks.map((look) => memoBindVariant(image.vocabulary, look, requirements, wholeKey))
        : [];
    const excluded = looks.every((look) => memoConditionsExclude(image.vocabulary, look, requirements, excludeKey));
    candidates.push({
      image: image.name,
      type: image.type,
      uri: image.struct?.uri,
      vocabulary: image.vocabulary,
      missingGroups,
      missingStates,
      compatible,
      excluded,
      variants,
    });
  }
  return { requirements, candidates };
}

export function morphImageLabels(vocabulary: AttributeVocabulary): Set<string> {
  const labels = new Set<string>();
  for (const layer of vocabulary.layers) {
    if (layer.parsed.label) labels.add(layer.parsed.label);
  }
  return labels;
}
