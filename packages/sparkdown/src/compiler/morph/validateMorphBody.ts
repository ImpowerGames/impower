import type { SourceSpan } from "../lower/define/structSource";
import { isReference } from "../syntax/mergedBlock";
import { morphMotionProblem } from "../../morph/motion";
import {
  MORPH_CHANGE_KEYFRAME_POSITIONS,
  MORPH_CLIP_LIST_FIELDS,
  MORPH_CONDITION_FIELDS,
  MORPH_CONTAINER_FIELDS,
  MORPH_KEYFRAME_OFFSET_GROUP,
  MORPH_LAYER_PROPERTIES,
  MORPH_REPLAY_FIELDS,
  MORPH_SPREAD_PROBLEM,
  isChangeMorph,
  morphKey,
  parseMorphQualifiedState,
  parseMorphSpread,
} from "./morphSchema";
import {
  ALLOWED,
  HOME,
  KEYFRAME_OFFSET_FORM,
  PAINT_ENTRY,
  REPLAY_BLOCK,
  REPLAY_ITEM,
  REPLAY_MIXED,
  changeContainerProblem,
  checkTiming,
  conditionProblems,
  isRecord,
  isReplayRange,
  keyframeRangeProblem,
  paintFormProblems,
  paintStateProblem,
  paintWhenProblem,
  quoteList,
  replayFieldProblem,
  restUndrivenProblem,
  restValueProblems,
  type MorphValidationContext,
} from "./morphValidationRules";

export function validateOwnLayers(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  const layers = own["layers"];
  if (layers === undefined) return;
  if (!isRecord(layers)) {
    if (ctx.unreadIn(layers)) return;
    ctx.push(
      ctx.valueSpan(own, "layers"),
      `\`layers\` holds labels, each with its own ${quoteList(ALLOWED.layer)}: \`layers { creases { fallback = "scale" } }\`.`,
    );
    return;
  }
  for (const [label, policy] of Object.entries(layers)) {
    if (!isRecord(policy)) {
      if (ctx.unreadIn(policy)) continue;
      ctx.push(
        ctx.src(layers)?.lines.get(label),
        `\`${label}\` in \`layers { … }\` is a label: write \`${morphKey(label)} { … }\` with its ${quoteList(ALLOWED.layer)} inside.`,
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
    ctx.push(ctx.valueSpan(own, "timing"), "`timing` is a block of fields: `timing { duration = 0.25 }`.");
    return;
  }
  ctx.checkFields(timing, "timing");
  checkTiming(timing, (field, message) => ctx.push(ctx.valueSpan(timing, field), message));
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
      const problem = replayFieldProblem(field, range[field]);
      if (problem) ctx.push(ctx.valueSpan(range, field), problem);
    }
  };
  if (Array.isArray(replay)) {
    const written = ctx.src(replay);
    const fields = [...(written?.keys.keys() ?? [])];
    if (fields.some((key) => written!.values.has(key))) ctx.push(replaySpan, REPLAY_MIXED);
    for (const key of fields) if (!written!.values.has(key)) ctx.push(written!.lines.get(key) ?? written!.keys.get(key), REPLAY_ITEM);
    replay.forEach((entry, index) => {
      if (isReplayRange(entry)) checkRange(entry);
      else if (!ctx.unreadIn(entry)) ctx.push(written?.items[index] ?? replaySpan, REPLAY_ITEM);
    });
  } else if (!isReplayRange(replay)) {
    ctx.push(ctx.valueSpan(own, "replay") ?? replaySpan, REPLAY_BLOCK);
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
    ctx.push(span, KEYFRAME_OFFSET_FORM);
    return previous;
  }
  if (offset < 0 || offset > 1) {
    const written = ctx.src(keyframe);
    if (!written || written.values.get("offset")) ctx.push(span, keyframeRangeProblem(offset));
    return previous;
  }
  if (previous && offset < previous.offset) {
    ctx.push(span, `Keyframe offsets must not decrease: ${offset} comes after ${previous.offset}.`);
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
        : `\`${morphKey(key)} { … }\` poses nothing: add \`state = …\` or a layer property such as \`translate = "0 8px"\`.`,
    );
  }
  if (hasState) {
    const state = container["state"];
    if (typeof state !== "string" || state.trim() === "") {
      ctx.push(ctx.valueSpan(container, "state") ?? containerLine, "`state` names an attribute state, such as `\"closed\"` or `\"eyes.closed\"`.");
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
      if (HOME[key] && !(MORPH_CONTAINER_FIELDS as readonly string[]).includes(key)) {
        ctx.push(ctx.keySpan(keyframe, key), `\`${key}\` belongs ${HOME[key]}.`);
      } else if ((MORPH_CONTAINER_FIELDS as readonly string[]).includes(key)) {
        ctx.push(ctx.keySpan(keyframe, key), `\`${key}\` belongs in a container naming the group or layer it poses: \`eyes { ${key} = … }\`.`);
      } else if (changeTrigger) {
        attempted += 1;
        ctx.push(line, changeContainerProblem(key, container));
      } else {
        ctx.push(line, `\`${morphKey(key)} = …\` is not a pose. Write \`${morphKey(key)} { … }\` with \`state = …\` or a layer property inside.`);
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
    for (const key of strays) ctx.push(ctx.keySpan(keyframes, key) ?? ctx.keySpan(own, "keyframes"), MORPH_CHANGE_KEYFRAME_POSITIONS);
    return;
  }
  if (!Array.isArray(keyframes)) {
    if (ctx.unreadIn(keyframes)) return;
    ctx.push(
      ctx.keySpan(own, "keyframes"),
      isRecord(keyframes)
        ? "Write each keyframe as a position (`(from) { … }`, `(50%) { … }`, `(to) { … }`) or as a `{ … }` entry with an `offset`."
        : "`keyframes` is a list of poses: `keyframes { … }` holding positions (`(from) { … }`, `(50%) { … }`, `(to) { … }`) or `{ … }` entries.",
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
      ctx.push(itemLine, "A keyframe is a pose, not a single value: write containers such as `eyes { state = \"closed\" }` inside the keyframe.");
      return;
    }
    const written = ctx.src(keyframe);
    const position = written?.position;
    const offsetGroups = changeTrigger || position !== undefined ? [] : (written?.offsets ?? []).filter((entry) => entry.group);
    for (const { span } of offsetGroups) ctx.push(span, MORPH_KEYFRAME_OFFSET_GROUP);
    if (offsetGroups.length === 0 || typeof keyframe["offset"] !== "object") previous = validateKeyframeOffset(ctx, keyframe, previous);
    const { poses, attempted } = validateKeyframeEntries(ctx, keyframe, changeTrigger);
    const explained = (changeTrigger && attempted > 0) || offsetGroups.length > 0 || (position !== undefined && losesPose.has(position));
    if (poses === 0 && !explained && !ctx.unreadIn(keyframe)) {
      ctx.push(itemLine ?? ctx.lineSpan(keyframe), "This keyframe poses nothing: add a container such as `eyes { state = … }`.");
    }
  });
}

export function validateOwnClips(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  const clips = own["clips"];
  if (clips === undefined) return;
  if (!Array.isArray(clips)) {
    if (ctx.unreadIn(clips)) return;
    ctx.push(ctx.keySpan(own, "clips"), "`clips` is a list: each `{ … }` entry has `between { … }` and `targets { … }` label lists.");
    return;
  }
  clips.forEach((clip, index) => {
    const itemLine = ctx.src(clips)?.items[index];
    if (!isRecord(clip)) {
      if (ctx.unreadIn(clip)) return;
      ctx.push(itemLine, "A clip entry is a `{ … }` entry with `between { … }` and `targets { … }` label lists.");
      return;
    }
    ctx.checkFields(clip, "clip");
    const lists: Record<string, string[]> = {};
    if ("spread" in clip && parseMorphSpread(clip["spread"]) === undefined) {
      ctx.push(ctx.valueSpan(clip, "spread"), MORPH_SPREAD_PROBLEM);
    }
    for (const field of MORPH_CLIP_LIST_FIELDS) {
      const list = clip[field];
      if (list === undefined) {
        if (ctx.unreadIn(clip, field)) continue;
        ctx.push(itemLine ?? ctx.lineSpan(clip), `This clip entry needs \`${field} { … }\` with at least one layer label.`);
        continue;
      }
      if (!Array.isArray(list) || list.length === 0) {
        if (ctx.unreadIn(list)) continue;
        ctx.push(ctx.keySpan(clip, field), `\`${field}\` is a list of layer labels: \`${field} { "eyelash-left" }\`.`);
        continue;
      }
      lists[field] = [];
      list.forEach((label, i) => {
        if (typeof label !== "string" || label.trim() === "") {
          ctx.push(ctx.src(list)?.items[i], "A clip list item is a layer label, such as `\"eyelash-left\"`.");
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
          `\`${label}\` forms this aperture, so the aperture cannot also clip it. Remove it from \`targets\` or from \`between\`.`,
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
    ctx.push(ctx.keySpan(own, "paints"), `\`paints\` is a list of \`{ … }\` entries. ${PAINT_ENTRY}`);
    return;
  }
  paints.forEach((entry, index) => {
    const itemLine = ctx.src(paints)?.items[index];
    if (!isRecord(entry)) {
      if (!ctx.unreadIn(entry)) ctx.push(itemLine, PAINT_ENTRY);
      return;
    }
    ctx.checkFields(entry, "paint");
    const entryLine = itemLine ?? ctx.lineSpan(entry);
    const targets = entry["targets"];
    if (targets === undefined) {
      if (!ctx.unreadIn(entry, "targets")) ctx.push(entryLine, "This `paints` entry needs `targets { … }` with at least one layer label.");
    } else if (!Array.isArray(targets) || targets.length === 0) {
      if (!ctx.unreadIn(targets)) ctx.push(ctx.keySpan(entry, "targets"), "`targets` is a list of layer labels: `targets { \"eyelash-left\" }`.");
    } else {
      targets.forEach((label, i) => {
        if (typeof label !== "string" || label.trim() === "") {
          ctx.push(ctx.src(targets)?.items[i], "A `targets` item is a layer label, such as `\"eyelash-left\"`.");
        }
      });
    }
    for (const { field, message } of paintFormProblems(entry, (key) => key in entry || ctx.unreadIn(entry, key))) {
      ctx.push(field ? ctx.valueSpan(entry, field) : entryLine, message);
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
      ctx.push(span, problem.message);
    }
  }
}

function reportUndrivenRest(ctx: MorphValidationContext, rest: Record<string, unknown>): void {
  for (const [group, container] of Object.entries(rest)) {
    const state = isRecord(container) && !isReference(container) ? container["state"] : undefined;
    if (typeof state !== "string" || state.trim() === "") continue;
    if (!ctx.driven.has(group)) ctx.push(ctx.keySpan(rest, group), restUndrivenProblem(group, ctx.driven));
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
    ctx.push(span, problem.message);
  }
  if (isRecord(rest) && !ctx.posesUnread) reportUndrivenRest(ctx, rest);
}
