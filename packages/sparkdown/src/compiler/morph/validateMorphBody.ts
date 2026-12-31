import { report } from "../diagnostics/defineDiagnostics.ts";
import type { SourceSpan } from "../lower/define/structSource";
import { isReference } from "../types/mergedBlock";
import { morphMotionProblem } from "../../morph/motion";
import {
  MORPH_CLIP_LIST_FIELDS,
  MORPH_CONDITION_FIELDS,
  MORPH_CONTAINER_FIELDS,
  MORPH_LAYER_PROPERTIES,
  MORPH_REPLAY_FIELDS,
  changeKeyframePositionProblem,
  isChangeMorph,
  keyframeOffsetGroupProblem,
  morphKey,
  parseMorphQualifiedState,
} from "./morphSchema";
import {
  ALLOWED,
  changeContainerProblem,
  checkTiming,
  conditionProblems,
  isRecord,
  isReplayRange,
  keyframeRangeProblem,
  misplacedFieldProblem,
  paintFormProblems,
  paintStateProblem,
  paintWhenProblem,
  quoteList,
  replayFieldProblem,
  restUndrivenProblem,
  restValueProblems,
  spreadProblem,
  type MorphValidationContext,
} from "./morphValidationRules";
import rulesDiagnostics from "./morphValidationRules.diagnostics.ts";
import diagnostics from "./validateMorphBody.diagnostics.ts";

export function validateOwnLayers(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  const layers = own["layers"];
  if (layers === undefined) return;
  if (!isRecord(layers)) {
    if (ctx.unreadIn(layers)) return;
    ctx.push(
      ctx.valueSpan(own, "layers"),
      report(diagnostics["invalid-layers"], { fields: quoteList(ALLOWED.layer) }),
    );
    return;
  }
  for (const [label, policy] of Object.entries(layers)) {
    if (!isRecord(policy)) {
      if (ctx.unreadIn(policy)) continue;
      ctx.push(
        ctx.src(layers)?.lines.get(label),
        report(diagnostics["bare-value-in-layers"], { label, container: morphKey(label), fields: quoteList(ALLOWED.layer) }),
      );
      continue;
    }
    ctx.checkFields(policy, "layer");
    ctx.checkPolicy(policy);
    if ("partner" in policy) ctx.checkPartner(label, policy);
  }
}

export function validateOwnTiming(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  const timing = own["timing"];
  if (timing === undefined) return;
  if (!isRecord(timing)) {
    if (ctx.unreadIn(timing)) return;
    ctx.push(ctx.valueSpan(own, "timing"), report(diagnostics["invalid-timing"]));
    return;
  }
  ctx.checkFields(timing, "timing");
  checkTiming(timing, (field, problem) => ctx.push(ctx.valueSpan(timing, field), problem));
}

export function validateOwnReplay(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  const replay = own["replay"];
  if (replay === undefined) return;
  const replaySpan = ctx.keySpan(own, "replay");
  const checkRange = (range: Record<string, unknown>) => {
    ctx.checkFields(range, "replay");
    for (const field of MORPH_REPLAY_FIELDS) {
      if (!(field in range)) continue;
      const problem = replayFieldProblem(field, range[field], false);
      if (problem) ctx.push(ctx.valueSpan(range, field), problem);
    }
  };
  if (Array.isArray(replay)) {
    const written = ctx.src(replay);
    const fields = [...(written?.keys.keys() ?? [])];
    if (fields.some((key) => written!.values.has(key))) ctx.push(replaySpan, report(rulesDiagnostics["mixed-replay"]));
    for (const key of fields) if (!written!.values.has(key)) ctx.push(written!.lines.get(key) ?? written!.keys.get(key), report(rulesDiagnostics["invalid-replay-item"]));
    replay.forEach((entry, index) => {
      if (isReplayRange(entry)) checkRange(entry);
      else if (!ctx.unreadIn(entry)) ctx.push(written?.items[index] ?? replaySpan, report(rulesDiagnostics["invalid-replay-item"]));
    });
  } else if (!isReplayRange(replay)) {
    ctx.push(ctx.valueSpan(own, "replay") ?? replaySpan, report(rulesDiagnostics["invalid-replay"]));
  } else {
    checkRange(replay);
  }
}

function validateKeyframeOffset(
  ctx: MorphValidationContext,
  keyframe: Record<string, unknown>,
  previous: { offset: number; span?: SourceSpan } | null,
): { offset: number; span?: SourceSpan } | null {
  if (!("offset" in keyframe)) return previous;
  const offset = keyframe["offset"];
  const span = ctx.valueSpan(keyframe, "offset");
  if (typeof offset !== "number" || !Number.isFinite(offset)) {
    ctx.push(span, report(rulesDiagnostics["invalid-keyframe-offset"]));
    return previous;
  }
  if (offset < 0 || offset > 1) {
    const written = ctx.src(keyframe);
    if (!written || written.values.get("offset")) ctx.push(span, keyframeRangeProblem(offset));
    return previous;
  }
  if (previous && offset < previous.offset) {
    ctx.push(span, report(diagnostics["decreasing-keyframe-offset"], { offset, offset_before: previous.offset }));
  }
  return { offset, span };
}

function validateKeyframeContainer(
  ctx: MorphValidationContext,
  keyframe: Record<string, unknown>,
  key: string,
  container: Record<string, unknown>,
  changeTrigger: boolean,
): void {
  ctx.checkFields(container, "container");
  const containerLine = ctx.lineSpan(container) ?? ctx.keySpan(keyframe, key);
  const hasState = "state" in container;
  const hasProperty = MORPH_LAYER_PROPERTIES.some((p) => p in container);
  if (!hasState && !hasProperty && !ctx.unreadIn(container)) {
    ctx.push(
      containerLine,
      changeTrigger
        ? changeContainerProblem(key, undefined)
        : report(diagnostics["empty-pose-container"], { container: morphKey(key) }),
    );
  }
  if (hasState) {
    const state = container["state"];
    if (typeof state !== "string" || state.trim() === "") {
      ctx.push(ctx.valueSpan(container, "state") ?? containerLine, report(rulesDiagnostics["invalid-pose-state"]));
    }
  }
  for (const property of MORPH_LAYER_PROPERTIES) {
    if (!(property in container)) continue;
    const problem = morphMotionProblem(property, container[property]);
    if (problem) ctx.push(ctx.valueSpan(container, property), problem);
  }
}

function validateKeyframeEntries(
  ctx: MorphValidationContext,
  keyframe: Record<string, unknown>,
  changeTrigger: boolean,
): { poses: number; attempted: number } {
  let poses = 0;
  let attempted = 0;
  for (const [key, container] of Object.entries(keyframe)) {
    if (key === "offset") continue;
    if (!isRecord(container) || isReference(container)) {
      if (ctx.unreadIn(container)) {
        poses += 1;
        continue;
      }
      const line = ctx.src(keyframe)?.lines.get(key);
      const misplaced = misplacedFieldProblem(key);
      if ((MORPH_CONTAINER_FIELDS as readonly string[]).includes(key)) {
        ctx.push(ctx.keySpan(keyframe, key), report(diagnostics["pose-field-outside-container"], { field: key }));
      } else if (misplaced) {
        ctx.push(ctx.keySpan(keyframe, key), misplaced);
      } else if (changeTrigger) {
        attempted += 1;
        ctx.push(line, changeContainerProblem(key, container));
      } else {
        ctx.push(line, report(diagnostics["bare-value-in-keyframe"], { container: morphKey(key) }));
      }
      continue;
    }
    poses += 1;
    validateKeyframeContainer(ctx, keyframe, key, container, changeTrigger);
  }
  return { poses, attempted };
}

export function validateOwnKeyframes(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  const keyframes = own["keyframes"];
  if (keyframes === undefined) return;
  const changeTrigger = isChangeMorph(ctx.decl.effective) && !ctx.unread("timing", "trigger");
  const strays = changeTrigger && isRecord(keyframes) ? Object.keys(keyframes).filter((key) => key !== "from" && key !== "to") : [];
  if (strays.length > 0) {
    for (const key of strays) ctx.push(ctx.keySpan(keyframes, key) ?? ctx.keySpan(own, "keyframes"), changeKeyframePositionProblem(false));
    return;
  }
  if (!Array.isArray(keyframes)) {
    if (ctx.unreadIn(keyframes)) return;
    ctx.push(
      ctx.keySpan(own, "keyframes"),
      isRecord(keyframes)
        ? report(diagnostics["unpositioned-keyframe"])
        : report(diagnostics["invalid-keyframes"]),
    );
    return;
  }
  let previous: { offset: number; span?: SourceSpan } | null = null;
  const losesPose = new Set(
    (ctx.src(keyframes)?.dropped ?? []).flatMap((entry) => (entry.position && (changeTrigger || entry.group || entry.item) ? [entry.position] : [])),
  );
  keyframes.forEach((keyframe, index) => {
    const itemLine = ctx.src(keyframes)?.items[index];
    if (!isRecord(keyframe)) {
      if (ctx.unreadIn(keyframe)) return;
      ctx.push(itemLine, report(diagnostics["invalid-keyframe"]));
      return;
    }
    const written = ctx.src(keyframe);
    const position = written?.position;
    const offsetGroups = changeTrigger || position !== undefined ? [] : (written?.offsets ?? []).filter((entry) => entry.group);
    for (const { span } of offsetGroups) ctx.push(span, keyframeOffsetGroupProblem(false));
    if (offsetGroups.length === 0 || typeof keyframe["offset"] !== "object") previous = validateKeyframeOffset(ctx, keyframe, previous);
    const { poses, attempted } = validateKeyframeEntries(ctx, keyframe, changeTrigger);
    const explained = (changeTrigger && attempted > 0) || offsetGroups.length > 0 || (position !== undefined && losesPose.has(position));
    if (poses === 0 && !explained && !ctx.unreadIn(keyframe)) {
      ctx.push(itemLine ?? ctx.lineSpan(keyframe), report(diagnostics["empty-keyframe"]));
    }
  });
}

export function validateOwnClips(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  const clips = own["clips"];
  if (clips === undefined) return;
  if (!Array.isArray(clips)) {
    if (ctx.unreadIn(clips)) return;
    ctx.push(ctx.keySpan(own, "clips"), report(diagnostics["invalid-clips"]));
    return;
  }
  clips.forEach((clip, index) => {
    const itemLine = ctx.src(clips)?.items[index];
    if (!isRecord(clip)) {
      if (ctx.unreadIn(clip)) return;
      ctx.push(itemLine, report(diagnostics["invalid-clip"]));
      return;
    }
    ctx.checkFields(clip, "clip");
    const lists: Record<string, string[]> = {};
    const spread = "spread" in clip ? spreadProblem(clip["spread"]) : null;
    if (spread) ctx.push(ctx.valueSpan(clip, "spread"), spread);
    for (const field of MORPH_CLIP_LIST_FIELDS) {
      const list = clip[field];
      if (list === undefined) {
        if (ctx.unreadIn(clip, field)) continue;
        ctx.push(itemLine ?? ctx.lineSpan(clip), report(diagnostics["clip-without-labels"], { field }));
        continue;
      }
      if (!Array.isArray(list) || list.length === 0) {
        if (ctx.unreadIn(list)) continue;
        ctx.push(ctx.keySpan(clip, field), report(diagnostics["invalid-clip-labels"], { field }));
        continue;
      }
      lists[field] = [];
      list.forEach((label, i) => {
        if (typeof label !== "string" || label.trim() === "") {
          ctx.push(ctx.src(list)?.items[i], report(diagnostics["invalid-clip-label"]));
        } else {
          lists[field]!.push(label);
        }
      });
    }
    const between = new Set(lists["between"] ?? []);
    const targets = clip["targets"];
    (lists["targets"] ?? []).forEach((label, i) => {
      if (between.has(label)) {
        ctx.push(
          Array.isArray(targets) ? ctx.src(targets)?.items[i] : undefined,
          report(diagnostics["clip-of-own-edge"], { label }),
        );
      }
    });
  });
}

export function validateOwnPaints(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  const paints = own["paints"];
  if (paints === undefined) return;
  if (!Array.isArray(paints)) {
    if (ctx.unreadIn(paints)) return;
    ctx.push(ctx.keySpan(own, "paints"), report(diagnostics["invalid-paints"]));
    return;
  }
  paints.forEach((entry, index) => {
    const itemLine = ctx.src(paints)?.items[index];
    if (!isRecord(entry)) {
      if (!ctx.unreadIn(entry)) ctx.push(itemLine, report(diagnostics["invalid-paint"]));
      return;
    }
    ctx.checkFields(entry, "paint");
    const entryLine = itemLine ?? ctx.lineSpan(entry);
    const targets = entry["targets"];
    if (targets === undefined) {
      if (!ctx.unreadIn(entry, "targets")) ctx.push(entryLine, report(diagnostics["paint-without-targets"]));
    } else if (!Array.isArray(targets) || targets.length === 0) {
      if (!ctx.unreadIn(targets)) ctx.push(ctx.keySpan(entry, "targets"), report(diagnostics["invalid-clip-labels"], { field: "targets" }));
    } else {
      targets.forEach((label, i) => {
        if (typeof label !== "string" || label.trim() === "") {
          ctx.push(ctx.src(targets)?.items[i], report(diagnostics["invalid-paint-target"]));
        }
      });
    }
    for (const { field, report: problem } of paintFormProblems(entry, (key) => key in entry || ctx.unreadIn(entry, key))) {
      ctx.push(field ? ctx.valueSpan(entry, field) : entryLine, problem);
    }
    if ("state" in entry && !(ctx.startUnread && parseMorphQualifiedState(entry["state"]))) {
      const problem = paintStateProblem(entry["state"], ctx.driven, ctx.start);
      if (problem) ctx.push(ctx.valueSpan(entry, "state"), problem);
    }
    if ("when" in entry && !ctx.posesUnread && parseMorphQualifiedState(entry["when"])) {
      const problem = paintWhenProblem(entry["when"], ctx.driven);
      if (problem) ctx.push(ctx.valueSpan(entry, "when"), problem);
    }
  });
}

export function validateOwnConditions(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  for (const field of MORPH_CONDITION_FIELDS) {
    if (!(field in own)) continue;
    const value = own[field];
    const list = Array.isArray(value) ? value : undefined;
    if (!list && ctx.unreadIn(value)) continue;
    for (const problem of conditionProblems(field, value, ctx.driven)) {
      const span =
        problem.item !== undefined && list
          ? (ctx.src(list)?.itemValues[problem.item] ?? ctx.src(list)?.items[problem.item])
          : (ctx.valueSpan(own, field) ?? ctx.keySpan(own, field));
      ctx.push(span, problem.report);
    }
  }
}

function reportUndrivenRest(ctx: MorphValidationContext, rest: Record<string, unknown>): void {
  for (const [group, container] of Object.entries(rest)) {
    const state = isRecord(container) && !isReference(container) ? container["state"] : undefined;
    if (typeof state !== "string" || state.trim() === "") continue;
    if (!ctx.driven.has(group)) ctx.push(ctx.keySpan(rest, group), restUndrivenProblem(group, ctx.driven, false));
  }
}

export function validateOwnRest(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  const rest = own["rest"];
  if (rest === undefined || (!isRecord(rest) && ctx.unreadIn(rest))) return;
  for (const problem of restValueProblems(rest)) {
    const container = problem.group === undefined || !isRecord(rest) ? undefined : rest[problem.group];
    if ((problem.missingState || problem.key === undefined) && ctx.unreadIn(container, "state")) continue;
    const span =
      problem.group === undefined
        ? (ctx.valueSpan(own, "rest") ?? ctx.keySpan(own, "rest"))
        : problem.key === undefined
          ? (problem.missingState ? (ctx.lineSpan(container) ?? ctx.keySpan(rest, problem.group)) : (ctx.src(rest)?.lines.get(problem.group) ?? ctx.keySpan(rest, problem.group)))
          : problem.key === "state"
            ? ctx.valueSpan(container, "state")
            : ctx.keySpan(container, problem.key);
    ctx.push(span, problem.report);
  }
  if (isRecord(rest) && !ctx.posesUnread) reportUndrivenRest(ctx, rest);
}
