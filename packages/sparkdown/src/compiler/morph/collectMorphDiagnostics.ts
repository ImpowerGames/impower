import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SourceSpan } from "../lower/define/structSource";
import type { VariableLookup } from "../syntax/contextEntries";
import { IGNORED_LIST_FIELD_CODE, KEYFRAMES_MIXED_CODE } from "../types/diagnosticTypes";
import type { MorphProgramChannel } from "../../morph/types";
import { bindMorph, morphImages, morphLooks, type MorphBinding } from "./bindMorph";
import { isChangeMorph } from "./morphSchema";
import { ambiguityIssues, coverageIssues } from "./morphCoverageWarnings";
import {
  contextMorphLookups,
  effectiveMorph,
  inheritedFields,
  morphAncestorsThrough,
  readWrittenMorphs,
  validateWithUnwrittenParents,
  writtenTimingFields,
  type LocatedMorphIssue,
  type MorphContext,
  type MorphLayer,
  type MorphScript,
  type WrittenMorph,
} from "./morphInheritance";

export {
  MORPH_WORDS,
  compiledAncestorThrough,
  contextMorphLookups,
  contextTypeOrder,
  effectiveMorph,
  findMorphNodes,
  isMorphNode,
  morphAncestorsThrough,
  readWrittenMorphs,
  type LocatedMorphIssue,
  type MorphLayer,
  type MorphLookups,
  type MorphScript,
  type WrittenMorph,
} from "./morphInheritance";

interface CheckedMorph {
  issues: readonly LocatedMorphIssue[];
}

export type MorphCheckMemo = Map<string, CheckedMorph>;

export interface WithdrawnDiagnostic {
  uri: string;
  from: number;
  to: number;
  code: string;
}

export interface MorphCheckOptions {
  withdrawn?: WithdrawnDiagnostic[];
  lookup?: VariableLookup;
  memo?: { previous: MorphCheckMemo | undefined; next: MorphCheckMemo };
  checked?: (uri: string, evaluated: boolean) => void;
}

const vocabularyIds = new WeakMap<object, number>();
let nextVocabularyId = 0;

const vocabularyId = (vocabulary: object): number => {
  let id = vocabularyIds.get(vocabulary);
  if (id === undefined) {
    id = nextVocabularyId;
    nextVocabularyId += 1;
    vocabularyIds.set(vocabulary, id);
  }
  return id;
};

const bindingOutcome = (binding: MorphBinding | undefined): unknown =>
  binding?.candidates.map((candidate) => [
    candidate.image,
    candidate.uri ?? null,
    vocabularyId(candidate.vocabulary),
    candidate.missingGroups,
    candidate.missingStates,
    candidate.excluded,
    candidate.variants.filter((variant) => variant.status === "skipped").map((variant) => [variant.name, variant.problems]),
  ]) ?? null;

const withoutRest = ({ rest: _rest, ...played }: Record<string, unknown>): Record<string, unknown> => played;
const shifted = <T extends { from: number; to: number }>(span: T, by: number): T => ({ ...span, from: span.from + by, to: span.to + by });

interface MorphRunState {
  scriptOf: Map<string, MorphScript & { uri: string }>;
  images: ReturnType<typeof morphImages>;
  looksOf: ReturnType<typeof morphLooks>;
  imagesKey: string;
  written: Map<string, Record<string, unknown>>;
  parents: Map<string, string>;
  parentSpans: Map<WrittenMorph, SourceSpan>;
  writtenBodies: Map<Record<string, unknown>, WrittenMorph>;
  base: Record<string, unknown> | undefined;
  context: MorphContext;
  declared: MorphContext;
  inherit: (base: any, override: any) => any;
  options: MorphCheckOptions;
  result: Map<string, LocatedMorphIssue[]>;
  unchecked: Set<string>;
}

function buildMorphRunState(
  scripts: readonly (MorphScript & { uri: string })[],
  morphs: readonly WrittenMorph[],
  context: MorphContext,
  inherit: (base: any, override: any) => any,
  declared: MorphContext,
  options: MorphCheckOptions,
): MorphRunState {
  const scriptOf = new Map(scripts.map((script) => [script.uri, script]));
  const images = morphImages(context);
  const looksOf = morphLooks(context);
  const imagesKey = JSON.stringify(images.map((image) => [image.name, image.type, image.struct?.uri, vocabularyId(image.vocabulary)]));
  const written = new Map<string, Record<string, unknown>>();
  const parents = new Map<string, string>();
  const parentSpans = new Map<WrittenMorph, SourceSpan>();
  const writtenBodies = new Map(morphs.map((morph) => [morph.own.struct, morph]));
  for (const morph of morphs) {
    const parentNode = getDescendent("LuauDefineParentName", morph.node);
    if (parentNode) parentSpans.set(morph, parentNode);
    if (!morph.name) continue;
    written.set(morph.name, morph.own.struct);
    const script = scriptOf.get(morph.uri)!;
    const parent = parentNode ? script.read(parentNode.from, parentNode.to).trim() : "";
    if (parent) parents.set(morph.name, parent);
  }
  const base = (context["morph"] ?? {})["$default"] as Record<string, unknown> | undefined;
  return {
    scriptOf,
    images,
    looksOf,
    imagesKey,
    written,
    parents,
    parentSpans,
    writtenBodies,
    base,
    context,
    declared,
    inherit,
    options,
    result: new Map(),
    unchecked: new Set(),
  };
}

function morphMemoKey(
  state: MorphRunState,
  morph: WrittenMorph,
  ancestors: readonly MorphLayer[],
  effective: Record<string, unknown>,
  parentEffective: Record<string, unknown> | null,
  timingWritten: ReadonlySet<string>,
  resolved: {
    keyframesSupplier?: WrittenMorph;
    parentName?: string;
    binding: MorphBinding;
    parentBinding?: MorphBinding;
  },
): string {
  const at = morph.node.from;
  const script = state.scriptOf.get(morph.uri)!;
  const supplier = resolved.keyframesSupplier;
  return JSON.stringify([
    morph.uri,
    script.read(morph.node.from, morph.node.to),
    morph.own.struct,
    morph.own.issues.map((issue) => shifted(issue, -at)),
    ancestors,
    effective,
    parentEffective,
    [...timingWritten],
    supplier && supplier !== morph
      ? [supplier.uri, supplier.node.from, at, state.scriptOf.get(supplier.uri)!.read(supplier.node.from, supplier.node.to)]
      : null,
    resolved.parentName ?? null,
    state.imagesKey,
    bindingOutcome(resolved.binding),
    bindingOutcome(resolved.parentBinding),
  ]);
}

interface EvaluatedMorphInputs {
  ancestors: readonly MorphLayer[];
  effective: Record<string, unknown>;
  parentEffective: Record<string, unknown> | null;
  keyframesSupplier: WrittenMorph | undefined;
  suppliedFrames: unknown;
  timingWritten: ReadonlySet<string>;
  parentName: string | undefined;
  parentSpan: SourceSpan | undefined;
  nameSpan: { from: number; to: number };
  binding: MorphBinding;
  parentBinding: MorphBinding | undefined;
}

function evaluateMorphIssues(state: MorphRunState, morph: WrittenMorph, input: EvaluatedMorphInputs): LocatedMorphIssue[] {
  const { nameSpan, parentSpan, parentName, ancestors, effective, parentEffective, timingWritten, keyframesSupplier, suppliedFrames, binding, parentBinding } = input;
  const issues = [
    ...validateWithUnwrittenParents(
      {
        name: nameSpan,
        parent: parentSpan ?? null,
        block: morph.node,
        own: morph.own,
        effective,
        parentEffective,
        timingWritten,
        ...(keyframesSupplier && Array.isArray(suppliedFrames)
          ? { inheritedKeyframes: { frames: suppliedFrames, sources: keyframesSupplier.own.sources } }
          : {}),
      },
      ancestors,
      parentSpan ?? nameSpan,
      state.inherit,
    ),
    ...coverageIssues(morph.name, nameSpan, morph.own, effective, state.images, binding, {
      span: parentSpan ?? nameSpan,
      ancestors,
      parentEffective,
      parentBinding,
    }),
  ];
  if (parentSpan && parentName && ancestors[0]?.name !== parentName) {
    issues.push({
      from: parentSpan.from,
      to: parentSpan.to,
      severity: "warning",
      message: `No morph named \`${parentName}\` to inherit from; this morph inherits only the builtin defaults.`,
    });
  }
  return issues;
}

function buildEvaluatedMorphInputs(
  state: MorphRunState,
  morph: WrittenMorph,
  ancestors: readonly MorphLayer[],
  effective: Record<string, unknown>,
): EvaluatedMorphInputs {
  const parentEffective = ancestors[0]?.written ? effectiveMorph(state.base, ancestors.slice(1), ancestors[0].struct, state.inherit) : null;
  const keyframesLayer = ancestors.find((layer) => Object.hasOwn(layer.struct, "keyframes"));
  const keyframesSupplier = keyframesLayer?.written ? state.writtenBodies.get(keyframesLayer.struct) : undefined;
  return {
    ancestors,
    effective,
    parentEffective,
    keyframesSupplier,
    suppliedFrames: keyframesSupplier?.own.struct["keyframes"],
    timingWritten: writtenTimingFields(ancestors, morph.own.struct, state.declared),
    parentName: morph.name ? state.parents.get(morph.name) : undefined,
    parentSpan: state.parentSpans.get(morph),
    nameSpan: morph.nameNode ?? { from: morph.node.from, to: morph.node.from + "morph".length },
    binding: isChangeMorph(effective)
      ? bindMorph(state.looksOf, withoutRest(effective), state.images, { perGroup: true })
      : bindMorph(state.looksOf, effective, state.images),
    parentBinding:
      parentEffective && Object.keys(inheritedFields(effective, morph.own.struct)).length > 0
        ? bindMorph(state.looksOf, parentEffective, state.images)
        : undefined,
  };
}

function withdrawnFromChangeMorph(morph: WrittenMorph, unread: boolean): WithdrawnDiagnostic[] {
  const keyframes = morph.own.struct["keyframes"];
  const source = keyframes && typeof keyframes === "object" ? morph.own.sources.get(keyframes) : undefined;
  const at = ({ from, to }: SourceSpan, code: string) => ({ uri: morph.uri, from, to, code });
  return [
    ...(source?.mixed?.reported ? [at(source.mixed.span, KEYFRAMES_MIXED_CODE)] : []),
    ...(unread ? [] : (source?.ignored ?? []).map((span) => at(span, IGNORED_LIST_FIELD_CODE))),
  ];
}

function checkSingleMorph(state: MorphRunState, morph: WrittenMorph): void {
  const { withdrawn, memo, checked } = state.options;
  const ancestors = morph.name ? morphAncestorsThrough(contextMorphLookups(state.context, state.written, state.parents), morph.name) : [];
  const effective = effectiveMorph(state.base, ancestors, morph.own.struct, state.inherit);
  const unread = morph.unread || ancestors.some((layer) => layer.written && state.writtenBodies.get(layer.struct)?.unread);
  if (isChangeMorph(effective)) withdrawn?.push(...withdrawnFromChangeMorph(morph, unread));
  if (unread) {
    state.unchecked.add(morph.name);
    if (morph.own.issues.length > 0) state.result.set(morph.uri, [...(state.result.get(morph.uri) ?? []), ...morph.own.issues]);
    checked?.(morph.uri, false);
    return;
  }
  const input = buildEvaluatedMorphInputs(state, morph, ancestors, effective);
  const at = morph.node.from;
  const key = memo ? morphMemoKey(state, morph, ancestors, effective, input.parentEffective, input.timingWritten, input) : "";
  let found = memo?.previous?.get(key) ?? memo?.next.get(key);
  if (!found) {
    found = { issues: evaluateMorphIssues(state, morph, input).map((issue) => shifted(issue, -at)) };
    checked?.(morph.uri, true);
  } else {
    checked?.(morph.uri, false);
  }
  memo?.next.set(key, found);
  const issues = found.issues.map((issue) => shifted(issue, at));
  if (issues.length > 0) state.result.set(morph.uri, [...(state.result.get(morph.uri) ?? []), ...issues]);
}

export function collectMorphIssues(
  scripts: readonly (MorphScript & { uri: string })[],
  context: MorphContext,
  inherit: (base: any, override: any) => any,
  declared: MorphContext,
  channel?: MorphProgramChannel,
  options: MorphCheckOptions = {},
): Map<string, LocatedMorphIssue[]> {
  const morphs = readWrittenMorphs(scripts, options.lookup);
  if (morphs.length === 0) return new Map();
  const state = buildMorphRunState(scripts, morphs, context, inherit, declared, options);
  for (const morph of morphs) checkSingleMorph(state, morph);
  for (const issue of ambiguityIssues(morphs, context, channel, state.unchecked)) {
    state.result.set(issue.uri, [...(state.result.get(issue.uri) ?? []), issue.issue]);
  }
  return state.result;
}
