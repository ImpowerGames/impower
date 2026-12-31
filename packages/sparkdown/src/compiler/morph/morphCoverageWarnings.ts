import { ownEntry } from "../../program/startingValueLiterals";
import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import type { SourceSpan, StructSource } from "../lower/define/structSource";
import { ambiguousSpeechMorphs } from "../../morph/channel";
import type { MorphProgramChannel } from "../../morph/types";
import {
  bindMorph,
  groupHasState,
  morphImageLabels,
  morphImages,
  undrawnFolders,
  undrawnStates,
  type MorphBinding,
  type MorphCandidate,
  type MorphVariantBinding,
} from "./bindMorph";
import { isChangeMorph, parseMorphQualifiedState } from "./morphSchema";
import diagnostics from "./morphCoverageWarnings.diagnostics.ts";
import { isRecord } from "./morphValidationRules";
import type { MorphBody } from "./readMorphBody";
import { inheritedFields, type LocatedMorphIssue, type MorphContext, type MorphLayer, type WrittenMorph } from "./morphInheritance";

interface Unmatched {
  kind: "group" | "state" | "condition" | "layer";
  name: string;
  state?: string;
}

interface Inherited {
  field: string;
  parent?: string;
}

type FieldWarn = (field: string, span: SourceSpan | undefined, unmatched: Unmatched) => void;
type SourceLookup = (obj: unknown) => StructSource | undefined;

const quoteGroups = (groups: readonly string[]): string => groups.map((group) => `\`${group}\``).join(" or ");

function unmatchedProblem({ kind, name, state = "" }: Unmatched, morph: string, inherited?: Inherited): Reported {
  const parent = inherited?.parent;
  const field = inherited?.field ?? "";
  const from = { field, parent: parent ?? "" };
  if (kind === "group") {
    if (!inherited) return report(diagnostics["group-in-no-image"], { group: name });
    return parent === undefined
      ? report(diagnostics["group-in-no-image-inherited"], { group: name, field })
      : report(diagnostics["group-in-no-image-inherited-from-morph"], { group: name, ...from });
  }
  if (kind === "state") {
    if (!inherited) return report(diagnostics["state-in-no-image"], { group: name, state });
    return parent === undefined
      ? report(diagnostics["state-in-no-image-inherited"], { group: name, state, field })
      : report(diagnostics["state-in-no-image-inherited-from-morph"], { group: name, state, ...from });
  }
  if (kind === "layer") {
    if (!inherited) return report(diagnostics["layer-in-no-image"], { label: name });
    return parent === undefined
      ? report(diagnostics["layer-in-no-image-inherited"], { label: name, field })
      : report(diagnostics["layer-in-no-image-inherited-from-morph"], { label: name, ...from });
  }
  if (!inherited) return report(diagnostics["condition-in-no-image"], { morph, group: name });
  return parent === undefined
    ? report(diagnostics["condition-in-no-image-inherited"], { morph, group: name, field })
    : report(diagnostics["condition-in-no-image-inherited-from-morph"], { morph, group: name, ...from });
}

function warnKeyframeFields(
  keyframes: unknown,
  binding: ReturnType<typeof bindMorph>,
  allGroups: ReadonlySet<string>,
  src: SourceLookup,
  warn: FieldWarn,
  checkLabel: (field: string, value: string, span: SourceSpan | undefined) => void,
): void {
  if (!Array.isArray(keyframes)) return;
  for (const keyframe of keyframes) {
    if (!isRecord(keyframe)) continue;
    for (const [key, container] of Object.entries(keyframe)) {
      if (key === "offset" || !isRecord(container)) continue;
      const state = container["state"];
      if (typeof state === "string" && state && !state.includes(".")) {
        if (!allGroups.has(key)) {
          warn("keyframes", src(keyframe)?.keys.get(key), { kind: "group", name: key });
        } else {
          const having = binding.candidates.filter((c) => ownEntry(c.vocabulary.groups, key));
          if (!having.some((c) => groupHasState(c.vocabulary, key, state))) {
            warn("keyframes", src(container)?.values.get("state"), { kind: "state", name: key, state });
          }
        }
      }
      if (Object.keys(container).some((k) => k !== "state")) {
        checkLabel("keyframes", key, src(keyframe)?.keys.get(key));
      }
    }
  }
}

function warnRestFields(
  rest: unknown,
  binding: ReturnType<typeof bindMorph>,
  src: SourceLookup,
  warn: FieldWarn,
): void {
  if (!isRecord(rest)) return;
  for (const [group, container] of Object.entries(rest)) {
    const state = isRecord(container) ? container["state"] : undefined;
    if (typeof state !== "string" || !state || state.includes(".")) continue;
    const having = binding.candidates.filter((c) => ownEntry(c.vocabulary.groups, group));
    if (having.length > 0 && !having.some((c) => groupHasState(c.vocabulary, group, state))) {
      warn(`rest.${group}`, src(container)?.values.get("state"), { kind: "state", name: group, state });
    }
  }
}

function warnConditionFields(
  struct: Record<string, unknown>,
  vocabularies: readonly ReturnType<typeof morphImages>[number]["vocabulary"][],
  src: SourceLookup,
  warn: FieldWarn,
): void {
  for (const field of ["when", "unless"]) {
    const value = struct[field];
    const list = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
    list.forEach((item, index) => {
      const condition = parseMorphQualifiedState(item);
      if (!condition) return;
      const span = Array.isArray(value)
        ? (src(value)?.itemValues[index] ?? src(value)?.items[index])
        : src(struct)?.values.get(field);
      const having = vocabularies.filter((vocabulary) => ownEntry(vocabulary.groups, condition.group));
      if (having.length === 0) {
        warn(field, span, { kind: "condition", name: condition.group });
      } else if (!having.some((vocabulary) => groupHasState(vocabulary, condition.group, condition.state))) {
        warn(field, span, { kind: "state", name: condition.group, state: condition.state });
      }
    });
  }
}

function warnLayerAndClipFields(
  struct: Record<string, unknown>,
  src: SourceLookup,
  checkLabel: (field: string, value: string, span: SourceSpan | undefined) => void,
): void {
  const layers = struct["layers"];
  if (isRecord(layers)) {
    for (const key of Object.keys(layers)) {
      if (key.startsWith("$")) continue;
      const field = `layers.${key}`;
      checkLabel(field, key, src(layers)?.keys.get(key));
      const policy = layers[key];
      const partner = isRecord(policy) ? policy["partner"] : undefined;
      if (typeof partner === "string" && partner) checkLabel(field, partner, src(policy)?.values.get("partner"));
      if (Array.isArray(partner)) {
        partner.forEach((value, i) => {
          if (typeof value === "string" && value) checkLabel(field, value, src(partner)?.itemValues[i] ?? src(partner)?.items[i]);
        });
      }
    }
  }
  const clips = struct["clips"];
  if (!Array.isArray(clips)) return;
  for (const clip of clips) {
    if (!isRecord(clip)) continue;
    for (const field of ["between", "targets"]) {
      const list = clip[field];
      if (!Array.isArray(list)) continue;
      list.forEach((value, i) => {
        if (typeof value === "string" && value) {
          checkLabel("clips", value, src(list)?.itemValues[i] ?? src(list)?.items[i]);
        }
      });
    }
  }
}

const imageGroups = (images: ReturnType<typeof morphImages>): Set<string> =>
  new Set(images.flatMap((image) => Object.keys(image.vocabulary.groups)));

const sourceLookup =
  ({ sources }: MorphBody): SourceLookup =>
  (obj) => (obj && typeof obj === "object" ? sources.get(obj) : undefined);

function fieldWarnings(
  struct: Record<string, unknown>,
  binding: ReturnType<typeof bindMorph>,
  images: ReturnType<typeof morphImages>,
  src: SourceLookup,
  warn: FieldWarn,
): void {
  if (images.length === 0) return;
  const allGroups = imageGroups(images);
  const vocabularies = binding.candidates.length > 0 ? binding.candidates.map((c) => c.vocabulary) : images.map((image) => image.vocabulary);
  const candidateLabels = new Set<string>();
  for (const vocabulary of vocabularies) {
    for (const l of morphImageLabels(vocabulary)) candidateLabels.add(l);
  }
  const checkLabel = (field: string, value: string, span: SourceSpan | undefined) => {
    if (!candidateLabels.has(value)) warn(field, span, { kind: "layer", name: value });
  };
  warnKeyframeFields(struct["keyframes"], binding, allGroups, src, warn, checkLabel);
  warnRestFields(struct["rest"], binding, src, warn);
  warnConditionFields(struct, vocabularies, src, warn);
  warnLayerAndClipFields(struct, src, checkLabel);
}

export function keyframeStateIssues(
  nameSpan: SourceSpan,
  own: MorphBody,
  images: ReturnType<typeof morphImages>,
  binding: MorphBinding,
): LocatedMorphIssue[] {
  const issues: LocatedMorphIssue[] = [];
  if (images.length === 0) return issues;
  const warn: FieldWarn = (_field, span, unmatched) => {
    const { from, to } = span ?? nameSpan;
    issues.push({ from, to, report: unmatchedProblem(unmatched, "") });
  };
  warnKeyframeFields(own.struct["keyframes"], binding, imageGroups(images), sourceLookup(own), warn, () => {});
  return issues;
}

function skippedLookProblem(morph: string, image: string, { name: look, problems }: MorphVariantBinding, change: boolean): Reported {
  const at = { morph, look, image };
  const [first, ...others] = problems;
  if (first && others.length === 0) {
    const undrawn = { ...at, folder: first.folder, states: undrawnStates(first) };
    return change
      ? report(diagnostics["look-without-change-morph-state"], { ...undrawn, group: first.group })
      : report(diagnostics["look-without-morph-state"], undrawn);
  }
  const undrawn = { ...at, folders: undrawnFolders(problems) };
  return change
    ? report(diagnostics["look-without-change-morph-states"], { ...undrawn, groups: quoteGroups([...new Set(problems.map(({ group }) => group))]) })
    : report(diagnostics["look-without-morph-states"], undrawn);
}

function candidateProblems(morph: string, { image, missingGroups, missingStates, variants }: MorphCandidate, change: boolean): Reported[] {
  const problems: Reported[] = [];
  if (missingGroups.length > 0 && !change) problems.push(report(diagnostics["image-without-morph-group"], { morph, image, groups: quoteGroups(missingGroups) }));
  for (const { group, state } of missingStates) {
    problems.push(report(diagnostics[change ? "image-without-change-morph-state" : "image-without-morph-state"], { morph, image, group, state }));
  }
  for (const variant of variants) if (variant.status === "skipped") problems.push(skippedLookProblem(morph, image, variant, change));
  return problems;
}

export function coverageIssues(
  name: string,
  nameSpan: { from: number; to: number },
  own: MorphBody,
  effective: Record<string, unknown>,
  images: ReturnType<typeof morphImages>,
  binding: MorphBinding,
  inheritance: {
    span: SourceSpan;
    ancestors: readonly MorphLayer[];
    parentEffective: Record<string, unknown> | null;
    parentBinding: MorphBinding | undefined;
  },
): LocatedMorphIssue[] {
  const issues: LocatedMorphIssue[] = [];
  const change = isChangeMorph(effective);
  const src = sourceLookup(own);
  const warn = (span: { from: number; to: number } | undefined, problem: Reported, related?: LocatedMorphIssue["related"]) => {
    const at = span ?? nameSpan;
    issues.push({ from: at.from, to: at.to, report: problem, related });
  };

  fieldWarnings(own.struct, binding, images, src, (_field, span, unmatched) => warn(span, unmatchedProblem(unmatched, name)));

  const inherited = inheritedFields(effective, own.struct, own.sources);
  if (Object.keys(inherited).length > 0) {
    const reported = new Set<string>();
    const { parentEffective, parentBinding } = inheritance;
    const keyOf = (field: string, { kind, name: unmatched, state }: Unmatched) => JSON.stringify([field, kind, unmatched, state]);
    if (parentEffective && parentBinding) {
      fieldWarnings(parentEffective, parentBinding, images, () => undefined, (field, _span, unmatched) => reported.add(keyOf(field, unmatched)));
    }
    fieldWarnings(inherited, binding, images, () => undefined, (field, _span, unmatched) => {
      const key = keyOf(field, unmatched);
      if (reported.has(key)) return;
      reported.add(key);
      const top = field.split(".")[0]!;
      const parent = inheritance.ancestors.find((layer) => Object.hasOwn(layer.struct, top))?.name;
      warn(inheritance.span, unmatchedProblem(unmatched, name, { field, parent }));
    });
  }

  for (const candidate of binding.candidates) {
    if (candidate.excluded) continue;
    const related = candidate.uri ? { uri: candidate.uri } : undefined;
    for (const problem of candidateProblems(name, candidate, change)) warn(nameSpan, problem, related);
  }
  return issues;
}

export function ambiguityIssues(
  morphs: readonly WrittenMorph[],
  context: MorphContext,
  channel: MorphProgramChannel | undefined,
  unchecked: ReadonlySet<string>,
): { uri: string; issue: LocatedMorphIssue }[] {
  const byMorph = new Map<string, { image: string; cluster: string[]; images: Set<string> }>();
  for (const variant of Object.keys(channel?.picks ?? {})) {
    for (const cluster of ambiguousSpeechMorphs(context, channel, { $name: variant })) {
      for (const name of cluster) {
        const entry = byMorph.get(name) ?? { image: variant, cluster, images: new Set<string>() };
        entry.images.add(variant);
        byMorph.set(name, entry);
      }
    }
  }
  const quote = (names: readonly string[]) =>
    names.length > 1 ? `${names.slice(0, -1).map((n) => `\`${n}\``).join(", ")} and \`${names.at(-1)}\`` : `\`${names[0]}\``;
  const found: { uri: string; issue: LocatedMorphIssue }[] = [];
  for (const morph of morphs) {
    const entry = morph.name ? byMorph.get(morph.name) : undefined;
    if (!entry || entry.cluster.some((name) => unchecked.has(name))) continue;
    const { image, cluster, images } = entry;
    const marked = cluster.filter((name) => channel?.speech?.[name]?.default);
    const playing = { morphs: quote(cluster), image };
    const more = { images_more: images.size - 1 };
    const unmarked = () =>
      images.size > 1
        ? report(diagnostics["competing-speech-morphs-on-images"], { ...playing, ...more })
        : report(diagnostics["competing-speech-morphs"], playing);
    const allMarked = () => {
      const competing = { ...playing, morphs_marked: quote(marked) };
      return images.size > 1
        ? report(diagnostics["competing-default-speech-morphs-on-images"], { ...competing, ...more })
        : report(diagnostics["competing-default-speech-morphs"], competing);
    };
    const problem = marked.length === 0 ? unmarked() : allMarked();
    const at = morph.nameNode ?? { from: morph.node.from, to: morph.node.from + "morph".length };
    found.push({ uri: morph.uri, issue: { from: at.from, to: at.to, report: problem } });
  }
  return found;
}
