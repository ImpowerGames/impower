import { ownEntry } from "../../program/startingValueLiterals";
import type { SourceSpan, StructSource } from "../lower/define/structSource";
import { ambiguousSpeechMorphs } from "../../morph/channel";
import type { MorphProgramChannel } from "../../morph/types";
import {
  bindMorph,
  groupHasState,
  morphImageLabels,
  morphImages,
  type MorphBinding,
} from "./bindMorph";
import { isChangeMorph, parseMorphQualifiedState } from "./morphSchema";
import { isRecord } from "./morphValidationRules";
import type { MorphBody } from "./readMorphBody";
import { inheritedFields, type LocatedMorphIssue, type MorphContext, type MorphLayer, type WrittenMorph } from "./morphInheritance";

type FieldWarn = (field: string, span: SourceSpan | undefined, message: string) => void;
type SourceLookup = (obj: unknown) => StructSource | undefined;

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
          warn("keyframes", src(keyframe)?.keys.get(key), `No image has a \`${key}\` attribute group.`);
        } else {
          const having = binding.candidates.filter((c) => ownEntry(c.vocabulary.groups, key));
          if (!having.some((c) => groupHasState(c.vocabulary, key, state))) {
            warn("keyframes", src(container)?.values.get("state"), `No image's \`${key}\` group has a \`${state}\` state.`);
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
      warn(`rest.${group}`, src(container)?.values.get("state"), `No image's \`${group}\` group has a \`${state}\` state.`);
    }
  }
}

function warnConditionFields(
  struct: Record<string, unknown>,
  vocabularies: readonly ReturnType<typeof morphImages>[number]["vocabulary"][],
  label: string,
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
        warn(field, span, `No image ${label} could play on has a \`${condition.group}\` attribute group.`);
      } else if (!having.some((vocabulary) => groupHasState(vocabulary, condition.group, condition.state))) {
        warn(field, span, `No image's \`${condition.group}\` group has a \`${condition.state}\` state.`);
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
  label: string,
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
    if (!candidateLabels.has(value)) warn(field, span, `No image the morph applies to has a layer labelled \`${value}\`.`);
  };
  warnKeyframeFields(struct["keyframes"], binding, allGroups, src, warn, checkLabel);
  warnRestFields(struct["rest"], binding, src, warn);
  warnConditionFields(struct, vocabularies, label, src, warn);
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
  const warn: FieldWarn = (_field, span, message) => {
    const { from, to } = span ?? nameSpan;
    issues.push({ from, to, message, severity: "warning" });
  };
  warnKeyframeFields(own.struct["keyframes"], binding, imageGroups(images), sourceLookup(own), warn, () => {});
  return issues;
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
  const warn = (span: { from: number; to: number } | undefined, message: string, related?: LocatedMorphIssue["related"]) => {
    const at = span ?? nameSpan;
    issues.push({ from: at.from, to: at.to, message, severity: "warning", related });
  };
  const label = name ? `\`${name}\`` : "This morph";

  fieldWarnings(own.struct, binding, images, label, src, (_field, span, message) => warn(span, message));

  const inherited = inheritedFields(effective, own.struct, own.sources);
  if (Object.keys(inherited).length > 0) {
    const reported = new Set<string>();
    const { parentEffective, parentBinding } = inheritance;
    if (parentEffective && parentBinding) {
      fieldWarnings(parentEffective, parentBinding, images, label, () => undefined, (field, _span, message) => reported.add(`${field}\n${message}`));
    }
    fieldWarnings(inherited, binding, images, label, () => undefined, (field, _span, message) => {
      const key = `${field}\n${message}`;
      if (reported.has(key)) return;
      reported.add(key);
      const top = field.split(".")[0]!;
      const supplier = inheritance.ancestors.find((layer) => Object.hasOwn(layer.struct, top))?.name;
      warn(inheritance.span, `\`${field}\`, inherited${supplier ? ` from \`${supplier}\`` : ""}: ${message}`);
    });
  }

  const groupList = (groups: readonly string[]) => [...new Set(groups)].map((g) => `\`${g}\``).join(" or ");
  for (const candidate of binding.candidates) {
    if (candidate.excluded) continue;
    const related = candidate.uri ? { uri: candidate.uri, message: `Artwork for \`${candidate.image}\`` } : undefined;
    if (candidate.missingGroups.length > 0 && !change) {
      warn(
        nameSpan,
        `${label} does not apply to image \`${candidate.image}\`: it has no ${candidate.missingGroups.map((g) => `\`${g}\``).join(" or ")} group. A morph applies only to images with every group it drives.`,
        related,
      );
    }
    for (const { group, state } of candidate.missingStates) {
      warn(
        nameSpan,
        change
          ? `${label} cannot move \`${group}\` on image \`${candidate.image}\`: its \`${group}\` group has no \`${state}\` state.`
          : `${label} does not apply to image \`${candidate.image}\`: its \`${group}\` group has no \`${state}\` state.`,
        related,
      );
    }
    for (const variant of candidate.variants) {
      if (variant.status !== "skipped") continue;
      warn(
        nameSpan,
        change
          ? `${label} cannot move ${groupList(variant.problems.map((p) => p.group))} on \`${variant.name}\`: ${variant.problems.map((p) => p.message).join("; ")}.`
          : `${label} does not apply to \`${variant.name}\`: ${variant.problems.map((p) => p.message).join("; ")}.`,
        related,
      );
    }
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
    const why = marked.length === 0 ? "none is marked `default = true`" : `${quote(marked)} are all marked \`default = true\``;
    const more = images.size > 1 ? ` (and ${images.size - 1} more)` : "";
    const message = `${quote(cluster)} play on \`${image}\`${more} and drive the same group, and ${why}: nothing plays there unless a directive picks one with a \`morph\` clause. Mark exactly one of them \`default = true\`.`;
    const at = morph.nameNode ?? { from: morph.node.from, to: morph.node.from + "morph".length };
    found.push({ uri: morph.uri, issue: { from: at.from, to: at.to, severity: "warning", message } });
  }
  return found;
}
