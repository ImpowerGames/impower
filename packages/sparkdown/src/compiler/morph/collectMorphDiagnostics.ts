import type { SourceSpan } from "../lower/define/structSource";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import type { VariableLookup } from "../syntax/contextEntries";
import { report } from "../diagnostics/defineDiagnostics.ts";
import structDiagnostics from "../lower/define/structSource.diagnostics.ts";
import type { MorphProgramChannel } from "../../morph/types";
import { definedMorphs, type DefinedMorph, type DefinedMorphs } from "./morphAmendments";
import { bindMorph, morphImages, morphLooks, type MorphBinding } from "./bindMorph";
import diagnostics from "./collectMorphDiagnostics.diagnostics.ts";
import { isChangeMorph } from "./morphSchema";
import { validateMorphDefaults } from "./validateMorph";
import { ambiguityIssues, coverageIssues, keyframeStateIssues } from "./morphCoverageWarnings";
import { inheritUnread, isUnread, playsOnUnread, withoutMorphOwnUnread, type UnreadPath } from "./unreadFields";
import {
  contextMorphLookups,
  effectiveMorph,
  inheritedFields,
  morphAncestorsThrough,
  morphDefaults,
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
  morphDefaults,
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
  morphs: DefinedMorphs;
  writtenBodies: Map<Record<string, unknown>, DefinedMorph>;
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
  const defined = definedMorphs(morphs, inherit);
  const writtenBodies = new Map([...defined.byName.values(), ...defined.amended.values()].map((morph) => [morph.own, morph]));
  const base = morphDefaults(context["morph"]?.[KIND_DEFAULTS], defined.defaults, inherit);
  return {
    scriptOf,
    images,
    looksOf,
    imagesKey,
    morphs: defined,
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

function morphMemoKey(state: MorphRunState, morph: WrittenMorph, input: EvaluatedMorphInputs): string {
  const at = morph.node.from;
  const script = state.scriptOf.get(morph.uri)!;
  const supplier = input.keyframesSupplier;
  return JSON.stringify([
    morph.uri,
    script.read(morph.node.from, morph.node.to),
    morph.own.struct,
    morph.own.issues.map((issue) => shifted(issue, -at)),
    input.ancestors,
    input.effective,
    input.parentEffective,
    [...input.timingWritten],
    input.unread,
    supplier && supplier !== morph
      ? [supplier.uri, supplier.node.from, at, state.scriptOf.get(supplier.uri)!.read(supplier.node.from, supplier.node.to)]
      : null,
    input.parentName ?? null,
    state.imagesKey,
    bindingOutcome(input.binding),
    bindingOutcome(input.parentBinding),
  ]);
}

interface EvaluatedMorphInputs {
  unread: readonly UnreadPath[];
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
  const { unread, nameSpan, parentSpan, parentName, ancestors, effective, parentEffective, timingWritten, keyframesSupplier, suppliedFrames, binding, parentBinding } = input;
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
        unread,
        ...(keyframesSupplier && Array.isArray(suppliedFrames)
          ? { inheritedKeyframes: { frames: suppliedFrames, sources: keyframesSupplier.own.sources } }
          : {}),
      },
      ancestors,
      parentSpan ?? nameSpan,
      state.inherit,
    ),
    ...(playsOnUnread(unread)
      ? keyframeStateIssues(nameSpan, morph.own, state.images, binding)
      : coverageIssues(morph.name, nameSpan, morph.own, effective, state.images, binding, {
          span: parentSpan ?? nameSpan,
          ancestors,
          parentEffective,
          parentBinding,
        })),
  ];
  if (parentSpan && parentName && ancestors[0]?.name !== parentName) {
    issues.push({ from: parentSpan.from, to: parentSpan.to, report: report(diagnostics["unknown-morph-parent"], { name: parentName }) });
  }
  return issues;
}

function buildEvaluatedMorphInputs(
  state: MorphRunState,
  morph: WrittenMorph,
  ancestors: readonly MorphLayer[],
  effective: Record<string, unknown>,
  unread: readonly UnreadPath[],
): EvaluatedMorphInputs {
  const parentEffective = ancestors[0]?.written ? effectiveMorph(state.base, ancestors.slice(1), ancestors[0].struct, state.inherit) : null;
  const keyframesLayer = ancestors.find((layer) => Object.hasOwn(layer.struct, "keyframes"));
  const keyframesSupplier = keyframesLayer?.written ? state.writtenBodies.get(keyframesLayer.struct)?.keyframesFrom : undefined;
  return {
    unread,
    ancestors,
    effective,
    parentEffective,
    keyframesSupplier,
    suppliedFrames: keyframesSupplier?.own.struct["keyframes"],
    timingWritten: writtenTimingFields(ancestors, morph.own.struct, state.declared),
    parentName: morph.parent || undefined,
    parentSpan: morph.parentNode ?? undefined,
    nameSpan: morph.nameNode ?? { from: morph.node.from, to: morph.node.from + "morph".length },
    binding: isChangeMorph(effective)
      ? bindMorph(state.looksOf, withoutRest(effective), state.images, { perGroup: true })
      : bindMorph(state.looksOf, effective, state.images),
    parentBinding:
      parentEffective && Object.keys(inheritedFields(effective, morph.own.struct, morph.own.sources)).length > 0
        ? bindMorph(state.looksOf, parentEffective, state.images)
        : undefined,
  };
}

function withdrawnFromChangeMorph(morph: WrittenMorph): WithdrawnDiagnostic[] {
  const keyframes = morph.own.struct["keyframes"];
  const source = keyframes && typeof keyframes === "object" ? morph.own.sources.get(keyframes) : undefined;
  const at = ({ from, to }: SourceSpan, code: string) => ({ uri: morph.uri, from, to, code });
  return [
    ...(source?.mixed?.reported ? [at(source.mixed.span, structDiagnostics["keyframes-mixed"].code)] : []),
    ...(source?.ignored ?? []).map(({ span, code }) => at(span, code)),
  ];
}

const reportIssues = ({ result }: MorphRunState, { uri }: WrittenMorph, issues: readonly LocatedMorphIssue[]): void => {
  if (issues.length > 0) result.set(uri, [...(result.get(uri) ?? []), ...issues]);
};

function checkMorphDefaults(state: MorphRunState, morph: WrittenMorph): void {
  const { struct } = morph.own;
  const issues = validateMorphDefaults({
    name: morph.nameNode ?? morph.node,
    parent: null,
    block: morph.node,
    own: morph.own,
    effective: effectiveMorph(state.base, [], struct, state.inherit),
    parentEffective: null,
    timingWritten: writtenTimingFields([], struct, state.declared),
    unread: morph.unread,
  });
  reportIssues(state, morph, issues);
}

function effectiveUnread(state: MorphRunState, morph: WrittenMorph, inherited: readonly MorphLayer[], amended: DefinedMorph | undefined): UnreadPath[] {
  const written = (layer: MorphLayer) => (layer.written ? (state.writtenBodies.get(layer.struct)?.unread ?? []) : []);
  const parents = inherited.reduceRight<readonly UnreadPath[]>(
    (unread, layer) => inheritUnread(unread, layer.struct, written(layer)),
    state.morphs.defaultsUnread,
  );
  const own = withoutMorphOwnUnread(parents);
  return inheritUnread(amended ? inheritUnread(own, amended.own, amended.unread) : own, morph.own.struct, morph.unread);
}

function checkSingleMorph(state: MorphRunState, morph: WrittenMorph): void {
  const { withdrawn, memo, checked } = state.options;
  if (morph.name === KIND_DEFAULTS) return checkMorphDefaults(state, morph);
  const target = state.morphs.amended.get(morph);
  if (morph.amends && !target) return;
  const inherited = morph.name ? morphAncestorsThrough(contextMorphLookups(state.context, state.morphs.byName), morph.name) : [];
  const amended = morph.amends === "override" ? target : undefined;
  const ancestors = amended ? [{ name: morph.name, struct: amended.own, written: true }, ...inherited] : inherited;
  const own = amended ? state.inherit(amended.own, morph.own.struct) : morph.own.struct;
  const effective = effectiveMorph(state.base, inherited, own, state.inherit);
  const unread = effectiveUnread(state, morph, inherited, amended);
  if (isChangeMorph(effective) && !isUnread(unread, "timing", "trigger")) withdrawn?.push(...withdrawnFromChangeMorph(morph));
  if (playsOnUnread(unread) || isUnread(unread, "default")) state.unchecked.add(morph.name);
  const input = buildEvaluatedMorphInputs(state, morph, ancestors, effective, unread);
  const at = morph.node.from;
  const key = memo ? morphMemoKey(state, morph, input) : "";
  let found = memo?.previous?.get(key) ?? memo?.next.get(key);
  if (!found) {
    found = { issues: evaluateMorphIssues(state, morph, input).map((issue) => shifted(issue, -at)) };
    checked?.(morph.uri, true);
  } else {
    checked?.(morph.uri, false);
  }
  memo?.next.set(key, found);
  reportIssues(state, morph, found.issues.map((issue) => shifted(issue, at)));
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
