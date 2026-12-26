import type { SourceSpan, StructSource } from "../lower/define/structSource";
import { parseMorphEasing } from "../../morph/easing";
import { morphReplayStretch } from "../../morph/timeline";
import { morphRequirements } from "./bindMorph";
import {
  MORPH_BEEP_EXCLUDED_TIMING,
  MORPH_CHANGE_EXCLUDED_TIMING,
  MORPH_CHANGE_KEYFRAME_MOVEMENT,
  MORPH_CHANGE_KEYFRAME_POSITIONS,
  MORPH_CHANGE_UNUSED_REPLAY,
  MORPH_DURATION_MINIMUM_PROBLEM,
  MORPH_KEYFRAME_OFFSET_GROUP,
  MORPH_LAYER_PROPERTIES,
  MORPH_METHODS,
  MORPH_REPLAY_FIELDS,
  MORPH_SPEECH_EXCLUDED_TIMING,
  MORPH_TIMING_DEFAULTS,
  changeKeyframeEnd,
  changeKeyframeEntryProblem,
  changeKeyframeStates,
  isChangeMorph,
  keyframeItemProblem,
  keyframeOffsetProblem,
  morphKey,
  parseMorphQualifiedState,
  readMorphReplayRange,
} from "./morphSchema";
import { normalizeMorphKeyframes } from "./normalizeMorphKeyframes";
import type { MorphIssue } from "./readMorphBody";
import {
  depthFormProblem,
  depthProblem,
  describeValue,
  durationTooShort,
  edgeLabels,
  isRecord,
  isReplayRange,
  keyframeStates,
  paintStateProblem,
  paintWhenProblem,
  partnerEdgeProblem,
  quoteValues,
  replayFieldProblem,
  replayPairProblems,
  restUndrivenProblem,
  type MorphValidationContext,
  type Span,
} from "./morphValidationRules";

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
    ctx.push(decl.parent, `\`rest.${group}\`, inherited: ${restUndrivenProblem(group, ctx.driven)}`);
  }
}

function droppedEntryProblem({ key, position, group, item }: NonNullable<StructSource["dropped"]>[number]): string {
  if (item) return keyframeItemProblem(key);
  if (group) return MORPH_KEYFRAME_OFFSET_GROUP;
  return position ? keyframeOffsetProblem(position) : changeKeyframeEntryProblem(key);
}

function reportChangeKeyframeListIssues(
  listSource: ReturnType<MorphValidationContext["src"]>,
  inherited: boolean,
  report: (span: Span | undefined | null, message: string) => void,
): void {
  for (const header of listSource?.mixed?.headers ?? []) {
    if (header.key !== "from" && header.key !== "to") report(header.span, MORPH_CHANGE_KEYFRAME_POSITIONS);
  }
  for (const entry of listSource?.dropped ?? []) {
    if (!inherited || !entry.position) report(entry.span, droppedEntryProblem(entry));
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
  const report = (span: Span | undefined | null, message: string) =>
    inheritedFrom ? ctx.push(inheritedFrom, `\`keyframes\`, inherited: ${message}`) : ctx.push(span ?? ctx.keySpan(own, "keyframes"), message);
  reportChangeKeyframeListIssues(written ? ctx.src(frames) : supplied?.sources.get(frames), !written, report);
  const ends: Partial<Record<"from" | "to", Record<string, unknown>>> = {};
  frames.forEach((keyframe, index) => {
    if (!isRecord(keyframe)) return;
    const end = changeKeyframeEnd(keyframe, positionOf(keyframe), !written && !supplied);
    if (end) ends[end] = keyframe;
    else if (!ctx.unreadIn(keyframe, "offset")) report(ctx.keySpan(keyframe, "offset") ?? ctx.src(frames)?.items[index], MORPH_CHANGE_KEYFRAME_POSITIONS);
    for (const container of Object.values(keyframe)) {
      if (!isRecord(container)) continue;
      for (const property of MORPH_LAYER_PROPERTIES) {
        if (property in container) report(ctx.keySpan(container, property), MORPH_CHANGE_KEYFRAME_MOVEMENT);
      }
    }
  });
  const before = changeKeyframeStates(ends.from);
  for (const [group, state] of changeKeyframeStates(ends.to)) {
    if (before.get(group) !== state) continue;
    report(ctx.valueSpan(ends.to![group], "state"), `\`${group}\` is \`"${state}"\` in both \`(from)\` and \`(to)\`, so this names no change.`);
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
      `\`${group}\` takes a \`state\` in a later keyframe but not in the first one. Each group a morph drives starts from the state written in its first keyframe: add \`${morphKey(group)} { state = … }\` to the first keyframe.`,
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
      ctx.push(replaySpan ?? decl.parent ?? decl.name, "replay" in own ? MORPH_CHANGE_UNUSED_REPLAY : `\`replay\`, inherited: ${MORPH_CHANGE_UNUSED_REPLAY}`);
    }
    return;
  }
  for (const entry of ctx.src(own["keyframes"])?.dropped ?? []) {
    if (entry.position) ctx.push(entry.span, droppedEntryProblem(entry));
  }
  const framesUnread = decl.unread.some(([field, , key]) => field === "keyframes" && key === undefined);
  if (poseCount < 2 && !framesUnread) {
    const tooFew = "A morph needs at least two keyframes to move between.";
    const fromParent = decl.parent && !("keyframes" in own) && poseCount > 0;
    ctx.push(ctx.keySpan(own, "keyframes") ?? (fromParent ? decl.parent : decl.name), fromParent ? `\`keyframes\`, inherited: ${tooFew}` : tooFew);
  }
  if (Array.isArray(effectiveKeyframes) && effectiveKeyframes.length > 0) reportMissingFirstStates(ctx, effectiveKeyframes);
}

export function validateEffectiveBlendMethods(ctx: MorphValidationContext): void {
  const { decl } = ctx;
  const own = decl.own.struct;
  const effective = decl.effective;
  const rootBlend = effective["blend"] ?? "morph";
  const rootMethod = effective["method"];
  const methodHint = `Choose ${quoteValues(MORPH_METHODS)}.`;
  if (rootBlend === "morph" && rootMethod === undefined && !ctx.unread("blend") && !ctx.unread("method")) {
    ctx.push(decl.name, `\`method\` is required when \`blend = "morph"\`. ${methodHint}`);
  }
  const effectiveLayers = effective["layers"];
  if (!isRecord(effectiveLayers) || rootMethod !== undefined || ctx.unread("blend") || ctx.unread("method")) return;
  for (const [label, policy] of Object.entries(effectiveLayers)) {
    if (!isRecord(policy)) continue;
    if (["blend", "method"].some((field) => ctx.unread("layers", label, field))) continue;
    const blend = policy["blend"] ?? rootBlend;
    if (blend === "morph" && policy["method"] === undefined && rootBlend !== "morph") {
      const ownLayers = own["layers"];
      ctx.push((isRecord(ownLayers) && ctx.keySpan(ownLayers, label)) || decl.name, `\`${label}\` morphs, so it needs a \`method\`. ${methodHint}`);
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
      ctx.push(decl.parent, `\`layers.${label}.partner\`, inherited: ${partnerEdgeProblem(label)}`);
    }
  }
  if (ctx.posesUnread) return;
  for (const field of inherited) {
    if (ctx.unread(...field.split("."))) continue;
    const value = valueAt(effective, field);
    if (value === undefined || depthFormProblem(value)) continue;
    const problem = depthProblem(value, ctx.driven);
    if (!problem) continue;
    if (parentDriven && valueAt(decl.parentEffective, field) === value && depthProblem(value, parentDriven)) continue;
    ctx.push(decl.parent, `\`${field}\`, inherited: ${problem}`);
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
      parseMorphQualifiedState(entry["state"]) ? paintStateProblem(entry["state"], keyframes, starts) : null,
      parseMorphQualifiedState(entry["when"]) ? paintWhenProblem(entry["when"], keyframes) : null,
    ];
    const fromParent = Array.isArray(parentPaints) && JSON.stringify(parentPaints[index]) === JSON.stringify(entry);
    problems(ctx.driven, ctx.start).forEach((problem, i) => {
      if (!problem) return;
      if (fromParent && parentDriven && parentStart && problems(parentDriven, parentStart)[i]) return;
      ctx.push(decl.parent, `\`paints\` (entry ${index + 1}), inherited: ${problem}`);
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
    ctx.push(spanOf(present), `\`${present}\` needs \`${missing}\`: the quiet time between plays is drawn between the two.`);
  } else if (typeof min === "number" && typeof max === "number" && Number.isFinite(min) && Number.isFinite(max) && max < min) {
    ctx.push(spanOf("iteration_delay_max"), `\`iteration_delay_max\` (${max}) must be at least \`iteration_delay_min\` (${min}).`);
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
    ctx.push(decl.parent, `\`duration\`, inherited: ${MORPH_DURATION_MINIMUM_PROBLEM}`);
  }
  if (ctx.unread("timing", "trigger")) return;
  const named = (field: string, at: Span) => (at === decl.parent ? `\`${field}\`, inherited,` : `\`${field}\``);
  const exclude = (fields: Record<string, string>, kind: string, other: string) => {
    for (const [field, reason] of Object.entries(fields)) {
      if (!decl.timingWritten.has(field) || ctx.unread("timing", field)) continue;
      const at = spanOf(field);
      ctx.push(at, `${named(field, at)} does not apply to ${kind}: ${reason}. Remove it, or use \`${other}\`.`);
    }
  };
  if (effectiveTiming["trigger"] === "speech") {
    exclude(MORPH_SPEECH_EXCLUDED_TIMING, "a speech morph", 'trigger = "appear"');
    if (effectiveTiming["sync"] === "beep" && !ctx.unread("timing", "sync")) exclude(MORPH_BEEP_EXCLUDED_TIMING, 'a morph with `sync = "beep"`', 'sync = "none"');
  } else if (effectiveTiming["trigger"] === "change") {
    exclude(MORPH_CHANGE_EXCLUDED_TIMING, "a change morph", 'trigger = "appear"');
  }
  if (effectiveTiming["trigger"] !== "speech" && decl.timingWritten.has("sync") && !ctx.unread("timing", "sync")) {
    const at = spanOf("sync");
    ctx.push(at, `${named("sync", at)} applies only to a speech morph, and this morph is not one. Remove it, or use \`trigger = "speech"\`.`);
  }
}

export function validateEffectiveReplay(ctx: MorphValidationContext): void {
  const { decl } = ctx;
  const own = decl.own.struct;
  const replay = own["replay"];
  const replaySpan = ctx.keySpan(own, "replay");
  const ownReplay = isReplayRange(replay) ? replay : undefined;
  const effectiveReplay = decl.effective["replay"];
  const effectiveTiming = decl.effective["timing"];
  const effectiveRanges: { range: Record<string, unknown>; mine?: Record<string, unknown>; at?: SourceSpan; kind: string; path: string[] }[] = [];
  if (isReplayRange(effectiveReplay)) effectiveRanges.push({ range: effectiveReplay, mine: ownReplay, at: replaySpan, kind: "block", path: ["replay"] });
  else if (Array.isArray(effectiveReplay)) {
    const ownList = Array.isArray(replay) ? replay : undefined;
    effectiveReplay.forEach((range, index) => {
      if (!isReplayRange(range)) return;
      const mine = ownList?.[index];
      effectiveRanges.push({ range, mine: isReplayRange(mine) ? mine : undefined, at: ownList ? ctx.src(ownList)?.items[index] : undefined, kind: "entry", path: ["replay", String(index)] });
    });
  }
  for (const { range: effectiveRange, mine, at, kind, path } of effectiveRanges) {
    const unread = (field: string) => ctx.unread(...path, field);
    const range = Object.fromEntries(Object.entries(effectiveRange).filter(([field]) => !unread(field)));
    const variable = (field: string) => ctx.writtenAsVariable(mine, field) || unread(field);
    const writes = (field: string) => !!mine && Object.hasOwn(mine, field);
    const report = (fields: readonly string[], message: string, severity: MorphIssue["severity"] = "error") => {
      const written = fields.find(writes);
      if (written) ctx.push(ctx.valueSpan(mine, written) ?? at ?? replaySpan, message, severity);
      else if (mine || !decl.parent) ctx.push(at ?? replaySpan ?? decl.name, message, severity);
      else ctx.push(decl.parent, `\`replay\`, inherited: ${message}`, severity);
    };
    if (!("chance" in range) && !variable("chance")) {
      report([], `This \`replay\` ${kind} needs a \`chance\`: how likely each replay is, such as \`chance = "50%"\`.`);
    }
    if (decl.parent) {
      for (const field of MORPH_REPLAY_FIELDS) {
        if (!(field in range) || writes(field)) continue;
        const problem = replayFieldProblem(field, range[field]);
        if (problem) ctx.push(decl.parent, `\`replay.${field}\`, inherited: ${problem}`);
      }
    }
    for (const { field, message } of replayPairProblems(range, variable)) {
      report(field === "to" ? ["to", "from"] : [field, field === "delay_min" ? "delay_max" : "delay_min"], message);
    }
    const playable = readMorphReplayRange(range);
    if (playable && playable.chance > 0 && !variable("from") && !variable("to") && !ctx.unread("timing", "easing")) {
      const easingText =
        isRecord(effectiveTiming) && typeof effectiveTiming["easing"] === "string" ? effectiveTiming["easing"] : MORPH_TIMING_DEFAULTS.easing;
      if (parseMorphEasing(easingText) && !morphReplayStretch(easingText, playable.from, playable.to)) {
        report(
          [],
          `Under \`easing = "${easingText}"\` this play reaches \`to\` at the same moment as \`from\`, so the stretch between them takes no time and the play never replays. Move \`from\` and \`to\` onto different steps.`,
          "warning",
        );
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
    ctx.push(ctx.valueSpan(own, "default"), `${describeValue(value)} is not a \`default\`. Use \`true\` or \`false\`.`);
  } else if (!ctx.unread("timing", "trigger") && (!isRecord(effectiveTiming) || effectiveTiming["trigger"] !== "speech")) {
    ctx.push(
      ctx.keySpan(own, "default"),
      "`default` marks the speech morph a directive plays when its `morph` clause picks none, and this morph is not a speech morph. Remove it, or add `trigger = \"speech\"` to its `timing`.",
    );
  }
}
