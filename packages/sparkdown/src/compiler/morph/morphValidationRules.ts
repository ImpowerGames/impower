import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import type { SourceSpan, StructSource } from "../lower/define/structSource";
import keyframeDiagnostics from "../lower/define/structSource.diagnostics.ts";
import { isReference } from "../types/mergedBlock";
import { readEntryColor } from "../../morph/color";
import { MORPH_DEFAULT_FRAME_RATE } from "../../morph/types";
import {
  MORPH_BLENDS,
  MORPH_CLIP_FIELDS,
  MORPH_CONTAINER_FIELDS,
  MORPH_DIRECTIONS,
  MORPH_DURATION_MINIMUM_PROBLEM,
  MORPH_FALLBACKS,
  MORPH_LAYER_FIELDS,
  MORPH_LAYER_PROPERTIES,
  MORPH_METHODS,
  MORPH_MIN_DURATION,
  MORPH_PAINT_FIELDS,
  MORPH_POLICY_FIELDS,
  MORPH_REPLAY_COUNT_MAX,
  MORPH_REPLAY_FIELDS,
  MORPH_ROOT_FIELDS,
  MORPH_SPREAD_PROBLEM,
  MORPH_SYNCS,
  MORPH_TIMING_FIELDS,
  MORPH_TRIGGERS,
  easingProblem,
  isMorphReplayCount,
  morphKey,
  parseMorphDepth,
  parseMorphPartner,
  parseMorphQualifiedState,
  parseMorphSpan,
  parseMorphSpread,
} from "./morphSchema";
import type { MorphBody } from "./readMorphBody";
import type { UnreadPath } from "./unreadFields";
import type { MorphProblem } from "../syntax/morphPoseStates";

export type Span = { from: number; to: number };
export type Where = "root" | "timing" | "replay" | "layer" | "keyframe" | "container" | "clip" | "paint";

export interface MorphDeclaration {
  name: Span;
  parent: Span | null;
  block: Span;
  own: MorphBody;
  effective: Record<string, unknown>;
  parentEffective: Record<string, unknown> | null;
  timingWritten: ReadonlySet<string>;
  unread: readonly UnreadPath[];
  inheritedKeyframes?: { frames: readonly unknown[]; sources: WeakMap<object, StructSource> };
  keyframesFromUnwrittenParent?: true;
}

export interface MorphValidationContext {
  readonly decl: MorphDeclaration;
  readonly driven: Map<string, string[]>;
  readonly edges: Set<string>;
  readonly start: Map<string, string>;
  push(span: Span | undefined | null, ...problem: MorphProblem): void;
  src(obj: unknown): StructSource | undefined;
  keySpan(obj: unknown, key: string): SourceSpan | undefined;
  valueSpan(obj: unknown, key: string): SourceSpan | undefined;
  lineSpan(obj: unknown): SourceSpan | undefined;
  writtenAsVariable(obj: unknown, key: string): boolean;
  readonly posesUnread: boolean;
  readonly startUnread: boolean;
  unread(...path: string[]): boolean;
  unreadIn(obj: unknown, ...keys: string[]): boolean;
  checkFields(obj: Record<string, unknown>, where: Where, ignore?: (key: string) => boolean): void;
  checkPolicy(obj: Record<string, unknown>): void;
  checkPartner(label: string, policy: Record<string, unknown>): void;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === "object" && !Array.isArray(value);

export const isReplayRange = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) && !("$type" in value) && !("$name" in value);

export const has = (list: readonly string[], value: unknown): boolean =>
  typeof value === "string" && list.includes(value);

export const quoteList = (list: readonly string[]): string =>
  list.length === 1
    ? `\`${list[0]}\``
    : `${list.slice(0, -1).map((v) => `\`${v}\``).join(", ")} or \`${list.at(-1)}\``;

export const quoteValues = (list: readonly string[]): string => quoteList(list.map((v) => `"${v}"`));

export const describeValue = (value: unknown): string =>
  typeof value === "string" ? `\`"${value}"\`` : `\`${JSON.stringify(value)}\``;

export const HOME: Record<string, string> = Object.create(null);
for (const f of MORPH_TIMING_FIELDS) HOME[f] = "in `timing { … }`";
for (const f of MORPH_POLICY_FIELDS) HOME[f] = "at the morph root or under a label in `layers { … }`";
for (const f of MORPH_LAYER_FIELDS) HOME[f] = "under a label in `layers { … }`";
for (const f of MORPH_CONTAINER_FIELDS) HOME[f] = "in a keyframe container such as `eyes { … }`";
for (const f of MORPH_CLIP_FIELDS) HOME[f] = "in a `clips { … }` entry";
for (const f of MORPH_PAINT_FIELDS) HOME[f] ??= "in a `paints { … }` entry";
HOME["targets"] = "in a `clips { … }` or `paints { … }` entry";
for (const f of ["keyframes", "layers", "clips", "paints", "unless", "rest"]) HOME[f] = "at the morph root";
HOME["when"] = "at the morph root or in a `paints { … }` entry";
HOME["timing"] = "at the morph root";
for (const f of MORPH_REPLAY_FIELDS) HOME[f] = "in `replay { … }`";
HOME["replay"] = "at the morph root";
HOME["spread"] = "at the morph root, under a label in `layers { … }` or in a `clips { … }` entry";
HOME["offset"] = "directly in a keyframe";

export const ALLOWED: Record<Where, readonly string[]> = {
  root: MORPH_ROOT_FIELDS,
  timing: MORPH_TIMING_FIELDS,
  replay: MORPH_REPLAY_FIELDS,
  layer: [...MORPH_POLICY_FIELDS, ...MORPH_LAYER_FIELDS],
  keyframe: ["offset"],
  container: MORPH_CONTAINER_FIELDS,
  clip: MORPH_CLIP_FIELDS,
  paint: MORPH_PAINT_FIELDS,
};

export const POLICY_VOCABULARY: Record<string, readonly string[]> = {
  blend: MORPH_BLENDS,
  method: MORPH_METHODS,
  fallback: MORPH_FALLBACKS,
};

export const spreadProblem = (value: unknown): string | null =>
  parseMorphSpread(value) === undefined ? MORPH_SPREAD_PROBLEM : null;

const DEPTH_FORMS =
  "Use `\"rest\"` or a state the keyframes name, written with its group, such as `\"eyes.closed\"`.";

export function depthFormProblem(value: unknown): string | null {
  return parseMorphDepth(value)
    ? null
    : `${describeValue(value)} is not a \`depth\`. ${DEPTH_FORMS}`;
}

export function keyframeStates(keyframes: unknown): Map<string, string[]> {
  const states = new Map<string, string[]>();
  if (!Array.isArray(keyframes)) return states;
  for (const keyframe of keyframes) {
    if (!isRecord(keyframe)) continue;
    for (const [group, container] of Object.entries(keyframe)) {
      if (group === "offset" || !isRecord(container) || typeof container["state"] !== "string") continue;
      const written = container["state"];
      const state = written.startsWith(`${group}.`) ? written.slice(group.length + 1) : written;
      const list = states.get(group) ?? [];
      if (!list.includes(state)) list.push(state);
      states.set(group, list);
    }
  }
  return states;
}

export function depthProblem(value: unknown, driven: Map<string, string[]>): string | null {
  const parsed = parseMorphDepth(value);
  const qualified = [...driven].flatMap(([group, states]) => states.map((s) => `${group}.${s}`));
  if (!parsed) {
    const having = typeof value === "string" ? qualified.filter((q) => q.endsWith(`.${value}`)) : [];
    if (having.length > 0) {
      return `\`depth\` names a state with its group. Write ${having.map((q) => `\`depth = "${q}"\``).join(" or ")}.`;
    }
    return depthFormProblem(value);
  }
  if (parsed === "rest") return null;
  const states = driven.get(parsed.group);
  const choices = qualified.length ? ` Use \`"rest"\` or ${quoteValues(qualified)}.` : "";
  if (!states) {
    return `\`depth = "${value}"\` names the \`${parsed.group}\` group, but this morph does not drive \`${parsed.group}\`.${choices}`;
  }
  if (!states.includes(parsed.state)) {
    return `This morph never shows \`"${value}"\`, so \`depth\` cannot name it: no keyframe sets \`${parsed.group}\` to \`"${parsed.state}"\`.${choices}`;
  }
  return null;
}

const PARTNER_FORMS = "such as `partner = \"eyelash_left\"` or `partner { \"eyeball_shadow_left\", \"eyelash_left\" }`";

export function partnerFormProblem(value: unknown): { item?: number; message: string } | null {
  if (parseMorphPartner(value)) return null;
  const empty = (Array.isArray(value) && value.length === 0) || (isRecord(value) && Object.keys(value).length === 0) || value === "";
  if (empty) return { message: `\`partner\` needs at least one label, ${PARTNER_FORMS}.` };
  const item = Array.isArray(value) ? value.findIndex((label) => typeof label !== "string" || label.trim() === "") : -1;
  return { ...(item >= 0 ? { item } : {}), message: `\`partner\` names a label or a list of labels, ${PARTNER_FORMS}.` };
}

export function edgeLabels(morph: Record<string, unknown> | null): Set<string> {
  const edges = new Set<string>();
  const clips = morph?.["clips"];
  for (const clip of Array.isArray(clips) ? clips : []) {
    const between = isRecord(clip) ? clip["between"] : undefined;
    for (const label of Array.isArray(between) ? between : []) if (typeof label === "string") edges.add(label);
  }
  return edges;
}

export const partnerEdgeProblem = (label: string) =>
  `\`${label}\` forms an aperture in \`clips\`, so it cannot take a partner: an aperture edge pairs by its own label.`;

export const PAINT_ENTRY =
  "A `paints` entry is a `{ … }` entry with `targets { … }`, a `state` and at least one of `fill`, `stroke` and `opacity`: `{ targets { \"eyelash_left\" }, state = \"eyes.closed\", fill = \"#c9c9c9\" }`.";

export function paintStateProblem(value: unknown, driven: Map<string, string[]>, start: Map<string, string>): string | null {
  const poses = [...driven].flatMap(([group, states]) => states.filter((s) => s !== start.get(group)).map((s) => `${group}.${s}`));
  const choices = poses.length ? ` Use ${quoteValues(poses)}.` : "";
  const parsed = parseMorphQualifiedState(value);
  if (!parsed) {
    const having = typeof value === "string" ? poses.filter((q) => q.endsWith(`.${value}`)) : [];
    if (having.length > 0) {
      return `A \`paints\` entry's \`state\` names a state with its group. Write ${having.map((q) => `\`state = "${q}"\``).join(" or ")}.`;
    }
    return `${describeValue(value)} is not a pose: write a state with its group, such as \`state = "eyes.closed"\`.`;
  }
  const states = driven.get(parsed.group);
  if (!states) {
    return `\`state = "${value}"\` names the \`${parsed.group}\` group, but this morph does not drive \`${parsed.group}\`.${choices}`;
  }
  if (!states.includes(parsed.state)) {
    return `This morph never shows \`"${value}"\`, so a \`paints\` entry cannot name it: no keyframe sets \`${parsed.group}\` to \`"${parsed.state}"\`.${choices}`;
  }
  if (start.get(parsed.group) === parsed.state) {
    return `\`"${value}"\` is the state this morph starts from, so a \`paints\` entry cannot name it.${choices}`;
  }
  return null;
}

export const KEYFRAME_OFFSET_FORM = "A keyframe `offset` is a number from 0 to 1.";

export function changeContainerProblem(group: string, written: unknown): string {
  const named =
    Array.isArray(written) && written.length === 1 && typeof written[0] === "string"
      ? written[0]
      : isRecord(written) && typeof written["$name"] === "string" && !("state" in written)
        ? written["$name"]
        : undefined;
  return `\`${morphKey(group)} { … }\` gives \`${group}\` no state. Write \`${morphKey(group)} { state = ${named === undefined ? "…" : `"${named}"`} }\`.`;
}

export const keyframeRangeProblem = (offset: number): Reported =>
  report(keyframeDiagnostics["keyframe-position-out-of-range"], { position: `${Number((offset * 100).toFixed(4))}%` });

export const restUndrivenProblem = (group: string, driven: Map<string, string[]>) => {
  const drives = [...driven.keys()];
  return `\`rest\` gives \`${group}\` a state, but no keyframe sets \`${group}\`'s \`state\`, so this morph does not drive it.${drives.length ? ` It drives ${quoteList(drives)}.` : ""}`;
};

const REST_FORM = "`rest` holds group containers with a `state` each, written like a keyframe's: `rest { mouth { state = \"teeth\" } }`.";

export function restValueProblems(rest: unknown): { group?: string; key?: string; missingState?: true; message: string }[] {
  const writtenState = (value: unknown, group?: string): string | undefined => {
    const text =
      isRecord(value) && typeof value["$type"] === "string" && typeof value["$name"] === "string"
        ? `${value["$type"]}.${value["$name"]}`
        : typeof value === "string"
          ? value
          : undefined;
    const parsed = text === undefined ? undefined : parseMorphQualifiedState(text);
    if (parsed && (group === undefined || parsed.group === group)) return `rest { ${morphKey(parsed.group)} { state = "${parsed.state}" } }`;
    if (text && group !== undefined && !text.includes(".")) return `rest { ${morphKey(group)} { state = "${text}" } }`;
    return undefined;
  };
  if (!isRecord(rest) || isReference(rest)) {
    const fix = writtenState(rest);
    return [{ message: fix ? `\`rest\` is a block, not a value: write \`${fix}\`.` : REST_FORM }];
  }
  const problems: { group?: string; key?: string; missingState?: true; message: string }[] = [];
  for (const [group, container] of Object.entries(rest)) {
    if (group.startsWith("$")) continue;
    if (!isRecord(container) || isReference(container)) {
      const fix = writtenState(container, group);
      problems.push({ group, message: `\`${morphKey(group)} = …\` is not a pose. ${fix ? `Write \`${fix}\`.` : REST_FORM}` });
      continue;
    }
    for (const key of Object.keys(container)) {
      if (key === "state" || key.startsWith("$")) continue;
      problems.push({
        group,
        key,
        message: (MORPH_LAYER_PROPERTIES as readonly string[]).includes(key)
          ? `\`${key}\` does not belong in \`rest\`: a moved layer rests where it is drawn. \`rest\` holds group states only, such as \`rest { mouth { state = "teeth" } }\`.`
          : HOME[key]
            ? `\`${key}\` belongs ${HOME[key]}.`
            : `Unknown morph field \`${key}\`.`,
      });
    }
    const state = container["state"];
    if (!("state" in container)) {
      problems.push({ group, missingState: true, message: `\`${morphKey(group)} { … }\` in \`rest\` needs a \`state\`, such as \`${morphKey(group)} { state = … }\`.` });
    } else if (typeof state !== "string" || state.trim() === "") {
      problems.push({ group, key: "state", message: "`state` names an attribute state, such as `\"closed\"` or `\"eyes.closed\"`." });
    }
  }
  return problems;
}

export function conditionProblems(
  field: "when" | "unless",
  value: unknown,
  driven: Map<string, string[]>,
): { item?: number; message: string }[] {
  const example = field === "when" ? "mouth.teeth" : "eyes.closed";
  const forms = `one state, such as \`${field} = "${example}"\`, or a block of several, such as \`${field} { "eyes.closed", "mask.on" }\``;
  const list = typeof value === "string" ? [value] : Array.isArray(value) ? value : undefined;
  if (!list || list.length === 0) return [{ message: `\`${field}\` names states with their groups: ${forms}.` }];
  const problems: { item?: number; message: string }[] = [];
  list.forEach((item, index) => {
    if (parseMorphQualifiedState(item)) return;
    const at = Array.isArray(value) ? { item: index } : {};
    const having = typeof item === "string" ? [...driven].filter(([, states]) => states.includes(item)).map(([group]) => `${group}.${item}`) : [];
    problems.push({
      ...at,
      message: having.length
        ? `\`${field}\` names a state with its group. Write ${having.map((q) => `\`${field} = "${q}"\``).join(" or ")}.`
        : `${describeValue(item)} is not a state with its group: ${forms}.`,
    });
  });
  return problems;
}

export function paintWhenProblem(value: unknown, driven: Map<string, string[]>): string | null {
  const parsed = parseMorphQualifiedState(value);
  if (!parsed) return `\`when\` names a state with its group, such as \`when = "mask.on"\`.`;
  if (driven.has(parsed.group)) {
    return `\`when = "${value}"\` names the \`${parsed.group}\` group, which this morph drives. \`when\` names a state of a group the morph does not drive, such as \`"mask.on"\`.`;
  }
  return null;
}

function paintColorProblem(field: string, value: unknown): string | null {
  return readEntryColor(value)
    ? null
    : `${describeValue(value)} is not a \`${field}\` colour. Write hex, \`rgb()\`, \`rgba()\`, \`hsl()\`, \`hsla()\` or a named colour, such as \`${field} = "#c9c9c9"\`.`;
}

const SPAN_PROBLEM = "`span` is a percentage from `\"0%\"` to `\"100%\"` or a number from 0 to 1, such as `span = \"40%\"`.";
const OPACITY_PROBLEM = "A `paints` entry's `opacity` is a number from 0 to 1 or a percentage from `\"0%\"` to `\"100%\"`, such as `opacity = 0`.";

export function paintFormProblems(entry: Record<string, unknown>, written: (field: string) => boolean): { field: string; message: string }[] {
  const problems: { field: string; message: string }[] = [];
  if (!written("state")) {
    problems.push({ field: "", message: "This `paints` entry needs a `state`: the pose its colour belongs to, written with its group, such as `state = \"eyes.closed\"`." });
  }
  if ("when" in entry && !parseMorphQualifiedState(entry["when"])) {
    problems.push({ field: "when", message: paintWhenProblem(entry["when"], new Map())! });
  }
  if (!["fill", "stroke", "opacity"].some(written)) {
    problems.push({ field: "", message: "This `paints` entry needs a `fill` or `stroke` colour or an `opacity`, such as `fill = \"#c9c9c9\"` or `opacity = 0`." });
  }
  if ("opacity" in entry && parseMorphSpan(entry["opacity"]) === undefined) problems.push({ field: "opacity", message: OPACITY_PROBLEM });
  for (const field of ["fill", "stroke"]) {
    const problem = field in entry ? paintColorProblem(field, entry[field]) : null;
    if (problem) problems.push({ field, message: problem });
  }
  if ("span" in entry && parseMorphSpan(entry["span"]) === undefined) problems.push({ field: "span", message: SPAN_PROBLEM });
  return problems;
}

const SECONDS_TEXT = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)\s*(ms|s)?$/i;

function secondsIn(text: string): number | undefined {
  const match = SECONDS_TEXT.exec(text.trim());
  if (!match) return undefined;
  const amount = Number(match[1]);
  const seconds = match[2]?.toLowerCase() === "ms" ? Number((amount / 1000).toPrecision(15)) : amount;
  return Number.isFinite(seconds) ? seconds : undefined;
}

function secondsProblem(field: string, value: unknown, positive: boolean): string | null {
  if (typeof value === "string") {
    const seconds = secondsIn(value);
    if (seconds === undefined) return "Timing values are numbers of seconds.";
    const problem = secondsProblem(field, seconds, positive);
    return problem ? `Timing values are numbers of seconds. ${problem}` : `Timing values are numbers of seconds: write \`${field} = ${seconds}\`.`;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return `\`${field}\` is a number of seconds.`;
  if (positive ? value <= 0 : value < 0) {
    return positive ? `\`${field}\` must be greater than 0.` : `\`${field}\` must not be negative.`;
  }
  return positive && durationTooShort(value) ? MORPH_DURATION_MINIMUM_PROBLEM : null;
}

const REPLAY_POSITION_PROBLEM = (field: string, example: string) =>
  `\`${field}\` is a percentage from \`"0%"\` to \`"100%"\` or a number from 0 to 1, such as \`${field} = "${example}"\`.`;

const REPLAY_EXAMPLES: Record<string, string> = { from: "0%", to: "66.667%", chance: "50%" };

export const REPLAY_BLOCK =
  "`replay` is a block of fields: `replay { from = \"0%\", to = \"66.667%\", chance = \"50%\" }`.";

export const REPLAY_MIXED =
  "`replay` holds one range's fields, such as `replay { from = \"0%\", to = \"66.667%\", chance = \"50%\" }`, or `{ … }` entries, one range each, not both.";

export const REPLAY_ITEM =
  "Each item in `replay` is a range's field, such as `chance = \"50%\"`, or a `{ … }` entry holding one range's fields.";

export function replayFieldProblem(field: string, value: unknown): string | null {
  switch (field) {
    case "from":
    case "to":
    case "chance":
      return parseMorphSpan(value) === undefined ? REPLAY_POSITION_PROBLEM(field, REPLAY_EXAMPLES[field]!) : null;
    case "count":
      return isMorphReplayCount(value)
        ? null
        : `\`count\` is the most replays this range makes in one play: a whole number from 1 to ${MORPH_REPLAY_COUNT_MAX}.`;
    case "delay_min":
    case "delay_max":
      return secondsProblem(field, value, false);
    default:
      return null;
  }
}

export function replayPairProblems(
  replay: Record<string, unknown>,
  variable: (field: string) => boolean,
): { field: string; message: string }[] {
  const problems: { field: string; message: string }[] = [];
  const fromVariable = variable("from");
  const toVariable = variable("to");
  const from = fromVariable || replay["from"] === undefined ? 0 : parseMorphSpan(replay["from"]);
  const to = toVariable || replay["to"] === undefined ? 1 : parseMorphSpan(replay["to"]);
  const turnsBack = "`replay` turns back at `to` and resumes from `from`, so `from` must be below `to`";
  if (from !== undefined && to !== undefined && from >= to && !(fromVariable && toVariable)) {
    if (toVariable) {
      problems.push({ field: "from", message: `${turnsBack}, and \`from\` is ${describeValue(replay["from"])}, the end of the play.` });
    } else if (fromVariable) {
      problems.push({ field: "to", message: `${turnsBack}, and \`to\` is ${describeValue(replay["to"])}, the start of the play.` });
    } else {
      problems.push({
        field: "to",
        message: `${turnsBack}: \`from\` is ${describeValue(replay["from"] ?? "0%")} and \`to\` is ${describeValue(replay["to"] ?? "100%")}.`,
      });
    }
  }
  problems.push(...replayDelayProblems(replay, variable));
  return problems;
}

function replayDelayProblems(
  replay: Record<string, unknown>,
  variable: (field: string) => boolean,
): { field: string; message: string }[] {
  const problems: { field: string; message: string }[] = [];
  const min = replay["delay_min"];
  const max = replay["delay_max"];
  const minUnknown = min === undefined && !variable("delay_min");
  const maxUnknown = max === undefined && !variable("delay_max");
  if (minUnknown !== maxUnknown) {
    const missing = minUnknown ? "delay_min" : "delay_max";
    const present = minUnknown ? "delay_max" : "delay_min";
    problems.push({ field: present, message: `\`${present}\` needs \`${missing}\`: the pause before a replay is drawn between the two.` });
  } else if (typeof min === "number" && typeof max === "number" && Number.isFinite(min) && Number.isFinite(max) && max < min) {
    problems.push({ field: "delay_max", message: `\`delay_max\` (${max}) must be at least \`delay_min\` (${min}).` });
  }
  return problems;
}

const FRAME_RATE_PROBLEM = `\`frame_rate\` is a number of frames a second greater than 0, such as \`frame_rate = ${MORPH_DEFAULT_FRAME_RATE}\`.`;

export const durationTooShort = (value: unknown): boolean =>
  typeof value === "number" && value > 0 && value < MORPH_MIN_DURATION;

export function checkTiming(timing: Record<string, unknown>, report: (field: string, message: string) => void): void {
  const seconds = (field: string, value: unknown, positive: boolean) => {
    const problem = secondsProblem(field, value, positive);
    if (problem) report(field, problem);
  };
  for (const [field, value] of Object.entries(timing)) {
    switch (field) {
      case "trigger":
        if (!has(MORPH_TRIGGERS, value)) report(field, `${describeValue(value)} is not a \`trigger\`. Use ${quoteValues(MORPH_TRIGGERS)}.`);
        break;
      case "sync":
        if (!has(MORPH_SYNCS, value)) report(field, `${describeValue(value)} is not a \`sync\`. Use ${quoteValues(MORPH_SYNCS)}.`);
        break;
      case "duration":
        seconds(field, value, true);
        break;
      case "delay":
      case "iteration_delay_min":
      case "iteration_delay_max":
        seconds(field, value, false);
        break;
      case "frame_rate":
        if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) report(field, FRAME_RATE_PROBLEM);
        break;
      case "iterations":
        if (value !== "infinite" && (typeof value !== "number" || !Number.isInteger(value) || value < 0)) {
          report(field, "`iterations` is a whole number of plays (0 or more), or `\"infinite\"`.");
        }
        break;
      case "direction":
        if (!has(MORPH_DIRECTIONS, value)) report(field, `${describeValue(value)} is not a \`direction\`. Use ${quoteValues(MORPH_DIRECTIONS)}.`);
        break;
      case "easing": {
        const problem =
          typeof value === "string"
            ? easingProblem(value)
            : "`easing` is a timing function, such as `\"ease-out\"` or `\"steps(3)\"`.";
        if (problem) report(field, problem);
        break;
      }
    }
  }
}
