import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import type { SourceSpan, StructSource } from "../lower/define/structSource";
import { parseMorphEasing } from "../../morph/easing";
import { morphReplayStretch } from "../../morph/timeline";
import { morphRequirements } from "./bindMorph";
import {
  MORPH_BEEP_EXCLUDED_TIMING,
  MORPH_CHANGE_EXCLUDED_TIMING,
  MORPH_LAYER_PROPERTIES,
  MORPH_METHODS,
  MORPH_MIN_DURATION,
  MORPH_REPLAY_FIELDS,
  MORPH_SPEECH_EXCLUDED_TIMING,
  MORPH_TIMING_DEFAULTS,
  changeKeyframeEnd,
  changeKeyframeEntryProblem,
  changeKeyframeMovementProblem,
  changeKeyframePositionProblem,
  changeKeyframeStates,
  isChangeMorph,
  keyframeItemProblem,
  keyframeOffsetGroupProblem,
  keyframeOffsetProblem,
  morphKey,
  parseMorphQualifiedState,
  readMorphReplayRange,
  type ExcludedTimingCode,
} from "./morphSchema";
import schemaDiagnostics from "./morphSchema.diagnostics.ts";
import { normalizeMorphKeyframes } from "./normalizeMorphKeyframes";
import {
  depthFormProblem,
  depthProblem,
  durationTooShort,
  edgeLabels,
  isRecord,
  isReplayRange,
  keyframeStates,
  paintStateProblem,
  paintWhenProblem,
  quoteValues,
  replayFieldProblem,
  replayPairProblems,
  restUndrivenProblem,
  valueText,
  type MorphValidationContext,
  type Span,
} from "./morphValidationRules";
import rulesDiagnostics from "./morphValidationRules.diagnostics.ts";
import diagnostics from "./validateMorphEffective.diagnostics.ts";

export function validateInheritedRest(ctx: MorphValidationContext): void {
  const { decl } = ctx;
  const effectiveRest = decl.effective["rest"];
  if (!decl.parent || !isRecord(effectiveRest) || ctx.posesUnread) return;
  const ownRest = decl.own.struct["rest"];
  const ownGroups = isRecord(ownRest) ? Object.keys(ownRest) : [];
  const parentDrives = decl.parentEffective ? keyframeStates(decl.parentEffective["keyframes"]) : undefined;
  for (const group of Object.keys(effectiveRest)) {
    if (group.startsWith("$") || ownGroups.includes(group) || ctx.driven.has(group) || ctx.unread("rest", group)) continue;
    if (parentDrives && !parentDrives.has(group)) continue;
    ctx.push(decl.parent, restUndrivenProblem(group, ctx.driven, true));
  }
}

function droppedEntryProblem({ key, position, group, item }: NonNullable<StructSource["dropped"]>[number], inherited: boolean): Reported {
  if (item) return keyframeItemProblem(key, inherited);
  if (group) return keyframeOffsetGroupProblem(inherited);
  return position ? keyframeOffsetProblem(position) : changeKeyframeEntryProblem(key, inherited);
}

function reportChangeKeyframeListIssues(
  listSource: ReturnType<MorphValidationContext["src"]>,
  inherited: boolean,
  tell: (span: Span | undefined | null, problem: Reported) => void,
): void {
  for (const header of listSource?.mixed?.headers ?? []) {
    if (header.key !== "from" && header.key !== "to") tell(header.span, changeKeyframePositionProblem(inherited));
  }
  for (const entry of listSource?.dropped ?? []) {
    if (!inherited || !entry.position) tell(entry.span, droppedEntryProblem(entry, inherited));
  }
}

function validateChangeMorphKeyframes(ctx: MorphValidationContext): void {
  const { decl } = ctx;
  const own = decl.own.struct;
  const effectiveKeyframes = decl.effective["keyframes"];
  const written = Array.isArray(own["keyframes"]) && !decl.keyframesFromUnwrittenParent;
  const inheritedFrom = !written && decl.parent && Array.isArray(effectiveKeyframes) && !isChangeMorph(decl.parentEffective) ? decl.parent : null;
  if ((!written && !inheritedFrom) || ctx.unread("keyframes")) return;
  const supplied = written ? undefined : decl.inheritedKeyframes;
  const frames = (written ? own["keyframes"] : (supplied?.frames ?? effectiveKeyframes)) as unknown[];
  const positionOf = (keyframe: object) => (written ? ctx.src(keyframe)?.position : supplied?.sources.get(keyframe)?.position);
  const inherited = inheritedFrom !== null;
  const tell = (span: Span | undefined | null, problem: Reported) => ctx.push(inheritedFrom ?? span ?? ctx.keySpan(own, "keyframes"), problem);
  reportChangeKeyframeListIssues(written ? ctx.src(frames) : supplied?.sources.get(frames), inherited, tell);
  const ends: Partial<Record<"from" | "to", Record<string, unknown>>> = {};
  frames.forEach((keyframe, index) => {
    if (!isRecord(keyframe)) return;
    const end = changeKeyframeEnd(keyframe, positionOf(keyframe), !written && !supplied);
    if (end) ends[end] = keyframe;
    else if (!ctx.unreadIn(keyframe, "offset")) tell(ctx.keySpan(keyframe, "offset") ?? ctx.src(frames)?.items[index], changeKeyframePositionProblem(inherited));
    for (const container of Object.values(keyframe)) {
      if (!isRecord(container)) continue;
      for (const property of MORPH_LAYER_PROPERTIES) {
        if (property in container) tell(ctx.keySpan(container, property), changeKeyframeMovementProblem(inherited));
      }
    }
  });
  const before = changeKeyframeStates(ends.from);
  for (const [group, state] of changeKeyframeStates(ends.to)) {
    if (before.get(group) !== state) continue;
    tell(
      ctx.valueSpan(ends.to![group], "state"),
      report(diagnostics[inherited ? "unchanged-state-in-change-morph-inherited" : "unchanged-state-in-change-morph"], { group, state }),
    );
  }
}

function reportMissingFirstStates(ctx: MorphValidationContext, keyframes: readonly unknown[]): void {
  const { decl } = ctx;
  if (decl.unread.some(([field, , key]) => field === "keyframes" && (key === undefined || key === "offset"))) return;
  const ordered = normalizeMorphKeyframes(keyframes)
    .map((frame, index) => ({ frame, index }))
    .sort((a, b) => (a.frame["offset"] as number) - (b.frame["offset"] as number) || a.index - b.index);
  const { frame: first, index: firstIndex } = ordered[0]!;
  const stateOf = (frame: unknown, group: string) => {
    const container = isRecord(frame) ? frame[group] : undefined;
    return isRecord(container) && typeof container["state"] === "string" && container["state"] !== "";
  };
  const own = decl.own.struct["keyframes"];
  const ownKeyframes = Array.isArray(own) ? own : [];
  for (const group of ctx.driven.keys()) {
    if (stateOf(first, group) || ctx.unread("keyframes", String(firstIndex), group, "state")) continue;
    const written = ownKeyframes.find((frame) => stateOf(frame, group)) as Record<string, unknown> | undefined;
    ctx.push(
      written ? ctx.valueSpan(written[group], "state") : (decl.parent ?? decl.name),
      report(diagnostics["missing-first-state"], { group, container: morphKey(group) }),
    );
  }
}

export function validateEffectiveKeyframes(ctx: MorphValidationContext): void {
  if (ctx.unread("timing", "trigger")) return;
  const { decl } = ctx;
  const own = decl.own.struct;
  const effective = decl.effective;
  const effectiveKeyframes = effective["keyframes"];
  const poseCount = Array.isArray(effectiveKeyframes) ? effectiveKeyframes.length : 0;
  const effectiveTrigger = isRecord(effective["timing"]) ? effective["timing"]["trigger"] : undefined;
  if (effectiveTrigger === "change") {
    validateChangeMorphKeyframes(ctx);
    if (effective["replay"] !== undefined) {
      const replaySpan = ctx.keySpan(own, "replay");
      ctx.push(replaySpan ?? decl.parent ?? decl.name, report(schemaDiagnostics["replay" in own ? "replay-in-change-morph" : "replay-in-change-morph-inherited"]));
    }
    return;
  }
  for (const entry of ctx.src(own["keyframes"])?.dropped ?? []) {
    if (entry.position) ctx.push(entry.span, droppedEntryProblem(entry, false));
  }
  const framesUnread = decl.unread.some(([field, , key]) => field === "keyframes" && key === undefined);
  if (poseCount < 2 && !framesUnread) {
    const fromParent = decl.parent && !("keyframes" in own) && poseCount > 0;
    ctx.push(ctx.keySpan(own, "keyframes") ?? (fromParent ? decl.parent : decl.name), report(diagnostics[fromParent ? "too-few-keyframes-inherited" : "too-few-keyframes"]));
  }
  if (Array.isArray(effectiveKeyframes) && effectiveKeyframes.length > 0) reportMissingFirstStates(ctx, effectiveKeyframes);
}

export function validateEffectiveBlendMethods(ctx: MorphValidationContext): void {
  const { decl } = ctx;
  const own = decl.own.struct;
  const effective = decl.effective;
  const rootBlend = effective["blend"] ?? "morph";
  const rootMethod = effective["method"];
  const methods = quoteValues(MORPH_METHODS);
  if (rootBlend === "morph" && rootMethod === undefined && !ctx.unread("blend") && !ctx.unread("method")) {
    ctx.push(decl.name, report(diagnostics["morph-without-method"], { methods }));
  }
  const effectiveLayers = effective["layers"];
  if (!isRecord(effectiveLayers) || rootMethod !== undefined || ctx.unread("blend") || ctx.unread("method")) return;
  for (const [label, policy] of Object.entries(effectiveLayers)) {
    if (!isRecord(policy)) continue;
    if (["blend", "method"].some((field) => ctx.unread("layers", label, field))) continue;
    const blend = policy["blend"] ?? rootBlend;
    if (blend === "morph" && policy["method"] === undefined && rootBlend !== "morph") {
      const ownLayers = own["layers"];
      ctx.push((isRecord(ownLayers) && ctx.keySpan(ownLayers, label)) || decl.name, report(diagnostics["layer-without-method"], { label, methods }));
    }
  }
}

function valueAt(morph: Record<string, unknown> | null, field: string): unknown {
  let current: unknown = morph;
  for (const key of field.split(".")) current = isRecord(current) ? current[key] : undefined;
  return current;
}

function collectInheritedDepthFields(own: Record<string, unknown>, effectiveLayers: unknown, ownLayers: Record<string, unknown>): string[] {
  const inherited: string[] = [];
  if (!("depth" in own)) inherited.push("depth");
  if (!isRecord(effectiveLayers)) return inherited;
  for (const [label, policy] of Object.entries(effectiveLayers)) {
    const written = ownLayers[label];
    if (isRecord(policy) && "depth" in policy && !(isRecord(written) && "depth" in written)) {
      inherited.push(`layers.${label}.depth`);
    }
  }
  return inherited;
}

export function validateInheritedPolicies(ctx: MorphValidationContext): void {
  const { decl } = ctx;
  const own = decl.own.struct;
  const effective = decl.effective;
  const effectiveLayers = effective["layers"];
  const parentDriven = decl.parentEffective && keyframeStates(decl.parentEffective["keyframes"]);
  const ownLayers = isRecord(own["layers"]) ? own["layers"] : {};
  const inherited = collectInheritedDepthFields(own, effectiveLayers, ownLayers);
  const parentEdges = edgeLabels(decl.parentEffective);
  if (isRecord(effectiveLayers) && !ctx.unread("clips")) {
    for (const [label, policy] of Object.entries(effectiveLayers)) {
      if (ctx.unread("layers", label, "partner")) continue;
      const written = ownLayers[label];
      if (!isRecord(policy) || !("partner" in policy) || !ctx.edges.has(label) || (isRecord(written) && "partner" in written)) continue;
      if (parentEdges.has(label) && valueAt(decl.parentEffective, `layers.${label}.partner`) !== undefined) continue;
      ctx.push(decl.parent, report(rulesDiagnostics["partner-of-aperture-edge-inherited"], { label }));
    }
  }
  if (ctx.posesUnread) return;
  for (const field of inherited) {
    if (ctx.unread(...field.split("."))) continue;
    const value = valueAt(effective, field);
    if (value === undefined || depthFormProblem(value)) continue;
    const problem = depthProblem(value, ctx.driven, field);
    if (!problem) continue;
    if (parentDriven && valueAt(decl.parentEffective, field) === value && depthProblem(value, parentDriven)) continue;
    ctx.push(decl.parent, problem);
  }
}

export function validateInheritedPaints(ctx: MorphValidationContext): void {
  const { decl } = ctx;
  const own = decl.own.struct;
  const effectivePaints = decl.effective["paints"];
  if ("paints" in own || !Array.isArray(effectivePaints) || ctx.startUnread || ctx.unread("paints")) return;
  const parentDriven = decl.parentEffective && keyframeStates(decl.parentEffective["keyframes"]);
  const parentStart = decl.parentEffective && morphRequirements(decl.parentEffective).start;
  const parentPaints = decl.parentEffective?.["paints"];
  effectivePaints.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    const problems = (keyframes: Map<string, string[]>, starts: Map<string, string>) => [
      parseMorphQualifiedState(entry["state"]) ? paintStateProblem(entry["state"], keyframes, starts, index + 1) : null,
      parseMorphQualifiedState(entry["when"]) ? paintWhenProblem(entry["when"], keyframes, index + 1) : null,
    ];
    const fromParent = Array.isArray(parentPaints) && JSON.stringify(parentPaints[index]) === JSON.stringify(entry);
    problems(ctx.driven, ctx.start).forEach((problem, i) => {
      if (!problem) return;
      if (fromParent && parentDriven && parentStart && problems(parentDriven, parentStart)[i]) return;
      ctx.push(decl.parent, problem);
    });
  });
}

function reportIterationDelayPair(
  ctx: MorphValidationContext,
  effectiveTiming: Record<string, unknown>,
  ownTiming: Record<string, unknown> | undefined,
  spanOf: (field: string) => Span,
): void {
  if (ctx.unread("timing", "iteration_delay_min") || ctx.unread("timing", "iteration_delay_max")) return;
  const min = effectiveTiming["iteration_delay_min"];
  const max = effectiveTiming["iteration_delay_max"];
  const minUnknown = min === undefined && !ctx.writtenAsVariable(ownTiming, "iteration_delay_min");
  const maxUnknown = max === undefined && !ctx.writtenAsVariable(ownTiming, "iteration_delay_max");
  if (minUnknown !== maxUnknown) {
    const missing = minUnknown ? "iteration_delay_min" : "iteration_delay_max";
    const present = minUnknown ? "iteration_delay_max" : "iteration_delay_min";
    ctx.push(spanOf(present), report(diagnostics["unpaired-iteration-delay"], { field: present, field_missing: missing }));
  } else if (typeof min === "number" && typeof max === "number" && Number.isFinite(min) && Number.isFinite(max) && max < min) {
    ctx.push(spanOf("iteration_delay_max"), report(diagnostics["reversed-iteration-delay"], { delay_max: max, delay_min: min }));
  }
}

export function validateEffectiveTiming(ctx: MorphValidationContext): void {
  const { decl } = ctx;
  const effectiveTiming = decl.effective["timing"];
  if (!isRecord(effectiveTiming)) return;
  const timing = decl.own.struct["timing"];
  const ownTiming = isRecord(timing) ? timing : undefined;
  const spanOf = (field: string) => (ownTiming && ctx.keySpan(ownTiming, field)) || decl.parent || decl.name;
  reportIterationDelayPair(ctx, effectiveTiming, ownTiming, spanOf);
  if (decl.parent && !(ownTiming && "duration" in ownTiming) && !ctx.unread("timing", "duration") && durationTooShort(effectiveTiming["duration"])) {
    ctx.push(decl.parent, report(schemaDiagnostics["too-short-duration-inherited"], { seconds: MORPH_MIN_DURATION }));
  }
  if (ctx.unread("timing", "trigger")) return;
  const exclude = (fields: Record<string, ExcludedTimingCode>) => {
    for (const [field, code] of Object.entries(fields)) {
      if (!decl.timingWritten.has(field) || ctx.unread("timing", field)) continue;
      const at = spanOf(field);
      ctx.push(at, report(schemaDiagnostics[at === decl.parent ? (`${code}-inherited` as const) : code], { field }));
    }
  };
  if (effectiveTiming["trigger"] === "speech") {
    exclude(MORPH_SPEECH_EXCLUDED_TIMING);
    if (effectiveTiming["sync"] === "beep" && !ctx.unread("timing", "sync")) exclude(MORPH_BEEP_EXCLUDED_TIMING);
  } else if (effectiveTiming["trigger"] === "change") {
    exclude(MORPH_CHANGE_EXCLUDED_TIMING);
  }
  if (effectiveTiming["trigger"] !== "speech" && decl.timingWritten.has("sync") && !ctx.unread("timing", "sync")) {
    const at = spanOf("sync");
    ctx.push(at, report(diagnostics[at === decl.parent ? "sync-outside-speech-morph-inherited" : "sync-outside-speech-morph"]));
  }
}

interface EffectiveReplayRange {
  range: Record<string, unknown>;
  mine?: Record<string, unknown>;
  at?: SourceSpan;
  kind: "block" | "entry";
  path: string[];
}

function effectiveReplayRanges(ctx: MorphValidationContext, replaySpan: SourceSpan | undefined): EffectiveReplayRange[] {
  const written = ctx.decl.own.struct["replay"];
  const effective = ctx.decl.effective["replay"];
  if (isReplayRange(effective)) {
    return [{ range: effective, mine: isReplayRange(written) ? written : undefined, at: replaySpan, kind: "block", path: ["replay"] }];
  }
  if (!Array.isArray(effective)) return [];
  const ownList = Array.isArray(written) ? written : undefined;
  return effective.flatMap((range, index): EffectiveReplayRange[] => {
    if (!isReplayRange(range)) return [];
    const mine = ownList?.[index];
    return [{ range, mine: isReplayRange(mine) ? mine : undefined, at: ownList ? ctx.src(ownList)?.items[index] : undefined, kind: "entry", path: ["replay", String(index)] }];
  });
}

export function validateEffectiveReplay(ctx: MorphValidationContext): void {
  const { decl } = ctx;
  const replaySpan = ctx.keySpan(decl.own.struct, "replay");
  const effectiveTiming = decl.effective["timing"];
  for (const { range: effectiveRange, mine, at, kind, path } of effectiveReplayRanges(ctx, replaySpan)) {
    const unread = (field: string) => ctx.unread(...path, field);
    const range = Object.fromEntries(Object.entries(effectiveRange).filter(([field]) => !unread(field)));
    const variable = (field: string) => ctx.writtenAsVariable(mine, field) || unread(field);
    const writes = (field: string) => !!mine && Object.hasOwn(mine, field);
    const inherited = !mine && !!decl.parent;
    const tell = (fields: readonly string[], problem: Reported) => {
      const written = fields.find(writes);
      if (written) ctx.push(ctx.valueSpan(mine, written) ?? at ?? replaySpan, problem);
      else ctx.push(inherited ? decl.parent : (at ?? replaySpan ?? decl.name), problem);
    };
    if (!("chance" in range) && !variable("chance")) {
      tell([], report(diagnostics[inherited ? (`replay-${kind}-without-chance-inherited` as const) : (`replay-${kind}-without-chance` as const)]));
    }
    if (decl.parent) {
      for (const field of MORPH_REPLAY_FIELDS) {
        if (!(field in range) || writes(field)) continue;
        const problem = replayFieldProblem(field, range[field], true);
        if (problem) ctx.push(decl.parent, problem);
      }
    }
    for (const { field, report: problem } of replayPairProblems(range, variable, inherited)) {
      tell(field === "to" ? ["to", "from"] : [field, field === "delay_min" ? "delay_max" : "delay_min"], problem);
    }
    const playable = readMorphReplayRange(range);
    if (playable && playable.chance > 0 && !variable("from") && !variable("to") && !ctx.unread("timing", "easing")) {
      const easingText =
        isRecord(effectiveTiming) && typeof effectiveTiming["easing"] === "string" ? effectiveTiming["easing"] : MORPH_TIMING_DEFAULTS.easing;
      if (parseMorphEasing(easingText) && !morphReplayStretch(easingText, playable.from, playable.to)) {
        tell([], report(diagnostics[inherited ? "replay-within-one-step-inherited" : "replay-within-one-step"], { easing: easingText }));
      }
    }
  }
}

export function validateDefaultFlag(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  if (!Object.hasOwn(own, "default")) return;
  const value = own["default"];
  const effectiveTiming = ctx.decl.effective["timing"];
  if (typeof value !== "boolean") {
    ctx.push(ctx.valueSpan(own, "default"), report(diagnostics["invalid-default-mark"], { value: valueText(value) }));
  } else if (!ctx.unread("timing", "trigger") && (!isRecord(effectiveTiming) || effectiveTiming["trigger"] !== "speech")) {
    ctx.push(
      ctx.keySpan(own, "default"),
      report(diagnostics["default-outside-speech-morph"]),
    );
  }
}
