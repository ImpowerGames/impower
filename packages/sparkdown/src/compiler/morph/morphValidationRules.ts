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
import schemaDiagnostics from "./morphSchema.diagnostics.ts";
import diagnostics from "./morphValidationRules.diagnostics.ts";
import type { MorphBody } from "./readMorphBody";
import type { UnreadPath } from "./unreadFields";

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
  push(span: Span | undefined | null, problem: Reported): void;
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

const quoteForms = (forms: readonly string[]): string => forms.map((form) => `\`${form}\``).join(" or ");

export const valueText = (value: unknown): string => (typeof value === "string" ? `"${value}"` : String(JSON.stringify(value)));

type HomeCode = Extract<keyof typeof diagnostics, `misplaced-${string}`>;

const HOME: Record<string, HomeCode> = Object.create(null);
for (const f of MORPH_TIMING_FIELDS) HOME[f] = "misplaced-timing-field";
for (const f of MORPH_POLICY_FIELDS) HOME[f] = "misplaced-policy-field";
for (const f of MORPH_LAYER_FIELDS) HOME[f] = "misplaced-layer-field";
for (const f of MORPH_CONTAINER_FIELDS) HOME[f] = "misplaced-container-field";
for (const f of MORPH_CLIP_FIELDS) HOME[f] = "misplaced-clip-field";
for (const f of MORPH_PAINT_FIELDS) HOME[f] ??= "misplaced-paint-field";
HOME["targets"] = "misplaced-targets-field";
for (const f of ["keyframes", "layers", "clips", "paints", "unless", "rest"]) HOME[f] = "misplaced-root-field";
HOME["when"] = "misplaced-when-field";
HOME["timing"] = "misplaced-root-field";
for (const f of MORPH_REPLAY_FIELDS) HOME[f] = "misplaced-replay-field";
HOME["replay"] = "misplaced-root-field";
HOME["spread"] = "misplaced-spread-field";
HOME["offset"] = "misplaced-offset-field";

export function misplacedFieldProblem(field: string): Reported | undefined {
  const code = HOME[field];
  return code && report(diagnostics[code], { field });
}

export const strayFieldProblem = (field: string): Reported =>
  misplacedFieldProblem(field) ?? report(diagnostics["unknown-morph-field"], { field });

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

export const choiceProblem = (field: string, choices: readonly string[], value: unknown): Reported | null =>
  has(choices, value) ? null : report(diagnostics["unknown-morph-value"], { value: valueText(value), field, choices: quoteValues(choices) });

export const spreadProblem = (value: unknown): Reported | null =>
  parseMorphSpread(value) === undefined ? report(schemaDiagnostics["invalid-spread"]) : null;

export const depthFormProblem = (value: unknown): Reported | null =>
  parseMorphDepth(value) ? null : report(diagnostics["invalid-depth"], { value: valueText(value) });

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

export function depthProblem(value: unknown, driven: Map<string, string[]>, inheritedField?: string): Reported | null {
  const parsed = parseMorphDepth(value);
  const qualified = [...driven].flatMap(([group, states]) => states.map((s) => `${group}.${s}`));
  if (!parsed) {
    const having = typeof value === "string" ? qualified.filter((q) => q.endsWith(`.${value}`)) : [];
    if (having.length > 0) return report(diagnostics["depth-without-group"], { depths: quoteForms(having.map((q) => `depth = "${q}"`)) });
    return depthFormProblem(value);
  }
  if (parsed === "rest") return null;
  const { group, state } = parsed;
  const states = driven.get(group);
  const named = { value: `${group}.${state}`, group };
  if (qualified.length === 0) {
    return inheritedField === undefined
      ? report(diagnostics["depth-in-stateless-morph"], named)
      : report(diagnostics["depth-in-stateless-morph-inherited"], { ...named, field: inheritedField });
  }
  const undriven = { ...named, states: quoteValues(qualified) };
  if (!states) {
    return inheritedField === undefined
      ? report(diagnostics["depth-of-undriven-group"], undriven)
      : report(diagnostics["depth-of-undriven-group-inherited"], { ...undriven, field: inheritedField });
  }
  if (states.includes(state)) return null;
  const unshown = { ...undriven, state };
  return inheritedField === undefined
    ? report(diagnostics["depth-of-unshown-state"], unshown)
    : report(diagnostics["depth-of-unshown-state-inherited"], { ...unshown, field: inheritedField });
}

export function partnerFormProblem(value: unknown): { item?: number; report: Reported } | null {
  if (parseMorphPartner(value)) return null;
  const empty = (Array.isArray(value) && value.length === 0) || (isRecord(value) && Object.keys(value).length === 0) || value === "";
  if (empty) return { report: report(diagnostics["empty-partner"]) };
  const item = Array.isArray(value) ? value.findIndex((label) => typeof label !== "string" || label.trim() === "") : -1;
  return { ...(item >= 0 ? { item } : {}), report: report(diagnostics["invalid-partner"]) };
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

export function paintStateProblem(
  value: unknown,
  driven: Map<string, string[]>,
  start: Map<string, string>,
  inheritedEntry?: number,
): Reported | null {
  const poses = [...driven].flatMap(([group, states]) => states.filter((s) => s !== start.get(group)).map((s) => `${group}.${s}`));
  const parsed = parseMorphQualifiedState(value);
  if (!parsed) {
    const having = typeof value === "string" ? poses.filter((q) => q.endsWith(`.${value}`)) : [];
    if (having.length > 0) return report(diagnostics["paint-state-without-group"], { states: quoteForms(having.map((q) => `state = "${q}"`)) });
    return report(diagnostics["invalid-paint-state"], { value: valueText(value) });
  }
  const { group, state } = parsed;
  const states = driven.get(group);
  const named = { value: `${group}.${state}` };
  const choices = { states: quoteValues(poses) };
  const from = { entry: inheritedEntry ?? 0 };
  const inherited = inheritedEntry !== undefined;
  const still = poses.length === 0;
  if (!states) {
    const undriven = { ...named, group };
    if (still) {
      return inherited
        ? report(diagnostics["paint-of-undriven-group-in-still-morph-inherited"], { ...undriven, ...from })
        : report(diagnostics["paint-of-undriven-group-in-still-morph"], undriven);
    }
    return inherited
      ? report(diagnostics["paint-of-undriven-group-inherited"], { ...undriven, ...choices, ...from })
      : report(diagnostics["paint-of-undriven-group"], { ...undriven, ...choices });
  }
  if (!states.includes(state)) {
    const unshown = { ...named, group, state };
    if (still) {
      return inherited
        ? report(diagnostics["paint-of-unshown-state-in-still-morph-inherited"], { ...unshown, ...from })
        : report(diagnostics["paint-of-unshown-state-in-still-morph"], unshown);
    }
    return inherited
      ? report(diagnostics["paint-of-unshown-state-inherited"], { ...unshown, ...choices, ...from })
      : report(diagnostics["paint-of-unshown-state"], { ...unshown, ...choices });
  }
  if (start.get(group) !== state) return null;
  if (still) {
    return inherited
      ? report(diagnostics["paint-of-first-state-in-still-morph-inherited"], { ...named, ...from })
      : report(diagnostics["paint-of-first-state-in-still-morph"], named);
  }
  return inherited
    ? report(diagnostics["paint-of-first-state-inherited"], { ...named, ...choices, ...from })
    : report(diagnostics["paint-of-first-state"], { ...named, ...choices });
}

export function changeContainerProblem(group: string, written: unknown): Reported {
  const named =
    Array.isArray(written) && written.length === 1 && typeof written[0] === "string"
      ? written[0]
      : isRecord(written) && typeof written["$name"] === "string" && !("state" in written)
        ? written["$name"]
        : undefined;
  const container = morphKey(group);
  return named === undefined
    ? report(diagnostics["stateless-change-container"], { container, group })
    : report(diagnostics["bare-state-in-change-container"], { container, group, state: named });
}

export const keyframeRangeProblem = (offset: number): Reported =>
  report(keyframeDiagnostics["keyframe-position-out-of-range"], { position: `${Number((offset * 100).toFixed(4))}%` });

export function restUndrivenProblem(group: string, driven: Map<string, string[]>, inherited: boolean): Reported {
  const drives = [...driven.keys()];
  return drives.length === 0
    ? report(diagnostics[inherited ? "rest-in-stateless-morph-inherited" : "rest-in-stateless-morph"], { group })
    : report(diagnostics[inherited ? "rest-of-undriven-group-inherited" : "rest-of-undriven-group"], { group, groups: quoteList(drives) });
}

export interface RestProblem {
  group?: string;
  key?: string;
  missingState?: true;
  report: Reported;
}

export function restValueProblems(rest: unknown): RestProblem[] {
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
    return [{ report: fix ? report(diagnostics["bare-state-in-rest"], { rest: fix }) : report(diagnostics["invalid-rest"]) }];
  }
  const problems: RestProblem[] = [];
  for (const [group, container] of Object.entries(rest)) {
    if (group.startsWith("$")) continue;
    const written = morphKey(group);
    if (!isRecord(container) || isReference(container)) {
      const fix = writtenState(container, group);
      problems.push({
        group,
        report: fix
          ? report(diagnostics["bare-group-state-in-rest"], { container: written, rest: fix })
          : report(diagnostics["bare-value-in-rest"], { container: written }),
      });
      continue;
    }
    for (const key of Object.keys(container)) {
      if (key === "state" || key.startsWith("$")) continue;
      problems.push({
        group,
        key,
        report: (MORPH_LAYER_PROPERTIES as readonly string[]).includes(key)
          ? report(diagnostics["movement-in-rest"], { property: key })
          : strayFieldProblem(key),
      });
    }
    const state = container["state"];
    if (!("state" in container)) {
      problems.push({ group, missingState: true, report: report(diagnostics["stateless-rest-container"], { container: written }) });
    } else if (typeof state !== "string" || state.trim() === "") {
      problems.push({ group, key: "state", report: report(diagnostics["invalid-pose-state"]) });
    }
  }
  return problems;
}

export function conditionProblems(
  field: "when" | "unless",
  value: unknown,
  driven: Map<string, string[]>,
): { item?: number; report: Reported }[] {
  const example = field === "when" ? "mouth.teeth" : "eyes.closed";
  const list = typeof value === "string" ? [value] : Array.isArray(value) ? value : undefined;
  if (!list || list.length === 0) return [{ report: report(diagnostics["invalid-condition"], { field, example }) }];
  const problems: { item?: number; report: Reported }[] = [];
  list.forEach((item, index) => {
    if (parseMorphQualifiedState(item)) return;
    const at = Array.isArray(value) ? { item: index } : {};
    const having = typeof item === "string" ? [...driven].filter(([, states]) => states.includes(item)).map(([group]) => `${group}.${item}`) : [];
    problems.push({
      ...at,
      report: having.length
        ? report(diagnostics["condition-without-group"], { field, conditions: quoteForms(having.map((q) => `${field} = "${q}"`)) })
        : report(diagnostics["invalid-condition-state"], { value: valueText(item), field, example }),
    });
  });
  return problems;
}

export function paintWhenProblem(value: unknown, driven: Map<string, string[]>, inheritedEntry?: number): Reported | null {
  const parsed = parseMorphQualifiedState(value);
  if (!parsed) return report(diagnostics["invalid-paint-condition"]);
  const { group, state } = parsed;
  if (!driven.has(group)) return null;
  const named = { value: `${group}.${state}`, group };
  return inheritedEntry === undefined
    ? report(diagnostics["paint-condition-on-driven-group"], named)
    : report(diagnostics["paint-condition-on-driven-group-inherited"], { ...named, entry: inheritedEntry });
}

export function paintFormProblems(entry: Record<string, unknown>, written: (field: string) => boolean): { field: string; report: Reported }[] {
  const problems: { field: string; report: Reported }[] = [];
  if (!written("state")) problems.push({ field: "", report: report(diagnostics["paint-without-state"]) });
  if ("when" in entry && !parseMorphQualifiedState(entry["when"])) {
    problems.push({ field: "when", report: report(diagnostics["invalid-paint-condition"]) });
  }
  if (!["fill", "stroke", "opacity"].some(written)) problems.push({ field: "", report: report(diagnostics["paint-without-look"]) });
  if ("opacity" in entry && parseMorphSpan(entry["opacity"]) === undefined) {
    problems.push({ field: "opacity", report: report(diagnostics["invalid-paint-opacity"]) });
  }
  for (const field of ["fill", "stroke"]) {
    if (!(field in entry) || readEntryColor(entry[field])) continue;
    problems.push({ field, report: report(diagnostics["invalid-paint-colour"], { value: valueText(entry[field]), field }) });
  }
  if ("span" in entry && parseMorphSpan(entry["span"]) === undefined) problems.push({ field: "span", report: report(diagnostics["invalid-paint-span"]) });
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

function durationProblem(value: unknown): Reported | null {
  const seconds = typeof value === "string" ? secondsIn(value) : value;
  const asText = typeof value === "string";
  if (asText && seconds === undefined) return report(diagnostics["timing-value-in-other-unit"]);
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return report(diagnostics["invalid-time"], { field: "duration" });
  if (seconds <= 0) return report(diagnostics[asText ? "non-positive-time-as-text" : "non-positive-time"], { field: "duration" });
  if (durationTooShort(seconds)) return report(schemaDiagnostics[asText ? "too-short-duration-text" : "too-short-duration"], { seconds: MORPH_MIN_DURATION });
  return asText ? report(diagnostics["timing-value-as-text"], { field: "duration", seconds }) : null;
}

function delayProblem(field: string, value: unknown, inherited: boolean): Reported | null {
  if (typeof value === "string") {
    const seconds = secondsIn(value);
    if (seconds === undefined) {
      return inherited ? report(diagnostics["timing-value-in-other-unit-inherited"], { field }) : report(diagnostics["timing-value-in-other-unit"]);
    }
    return seconds < 0
      ? report(diagnostics[inherited ? "negative-time-as-text-inherited" : "negative-time-as-text"], { field })
      : report(diagnostics[inherited ? "timing-value-as-text-inherited" : "timing-value-as-text"], { field, seconds });
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return report(diagnostics[inherited ? "invalid-time-inherited" : "invalid-time"], { field });
  return value < 0 ? report(diagnostics[inherited ? "negative-time-inherited" : "negative-time"], { field }) : null;
}

const REPLAY_EXAMPLES: Record<string, string> = { from: "0%", to: "66.667%", chance: "50%" };

export function replayFieldProblem(field: string, value: unknown, inherited: boolean): Reported | null {
  switch (field) {
    case "from":
    case "to":
    case "chance":
      return parseMorphSpan(value) === undefined
        ? report(diagnostics[inherited ? "invalid-replay-position-inherited" : "invalid-replay-position"], { field, example: REPLAY_EXAMPLES[field]! })
        : null;
    case "count":
      return isMorphReplayCount(value)
        ? null
        : report(diagnostics[inherited ? "invalid-replay-count-inherited" : "invalid-replay-count"], { count_max: MORPH_REPLAY_COUNT_MAX });
    case "delay_min":
    case "delay_max":
      return delayProblem(field, value, inherited);
    default:
      return null;
  }
}

export function replayPairProblems(
  replay: Record<string, unknown>,
  variable: (field: string) => boolean,
  inherited: boolean,
): { field: string; report: Reported }[] {
  const problems: { field: string; report: Reported }[] = [];
  const fromVariable = variable("from");
  const toVariable = variable("to");
  const from = fromVariable || replay["from"] === undefined ? 0 : parseMorphSpan(replay["from"]);
  const to = toVariable || replay["to"] === undefined ? 1 : parseMorphSpan(replay["to"]);
  if (from !== undefined && to !== undefined && from >= to && !(fromVariable && toVariable)) {
    if (toVariable) {
      problems.push({ field: "from", report: report(diagnostics[inherited ? "replay-from-end-inherited" : "replay-from-end"], { from: valueText(replay["from"]) }) });
    } else if (fromVariable) {
      problems.push({ field: "to", report: report(diagnostics[inherited ? "replay-to-start-inherited" : "replay-to-start"], { to: valueText(replay["to"]) }) });
    } else {
      problems.push({
        field: "to",
        report: report(diagnostics[inherited ? "reversed-replay-inherited" : "reversed-replay"], {
          from: valueText(replay["from"] ?? "0%"),
          to: valueText(replay["to"] ?? "100%"),
        }),
      });
    }
  }
  problems.push(...replayDelayProblems(replay, variable, inherited));
  return problems;
}

function replayDelayProblems(
  replay: Record<string, unknown>,
  variable: (field: string) => boolean,
  inherited: boolean,
): { field: string; report: Reported }[] {
  const min = replay["delay_min"];
  const max = replay["delay_max"];
  const minUnknown = min === undefined && !variable("delay_min");
  const maxUnknown = max === undefined && !variable("delay_max");
  if (minUnknown !== maxUnknown) {
    const missing = minUnknown ? "delay_min" : "delay_max";
    const present = minUnknown ? "delay_max" : "delay_min";
    return [{ field: present, report: report(diagnostics[inherited ? "unpaired-replay-delay-inherited" : "unpaired-replay-delay"], { field: present, field_missing: missing }) }];
  }
  if (typeof min === "number" && typeof max === "number" && Number.isFinite(min) && Number.isFinite(max) && max < min) {
    return [{ field: "delay_max", report: report(diagnostics[inherited ? "reversed-replay-delay-inherited" : "reversed-replay-delay"], { delay_max: max, delay_min: min }) }];
  }
  return [];
}

export const durationTooShort = (value: unknown): boolean =>
  typeof value === "number" && value > 0 && value < MORPH_MIN_DURATION;

function timingProblem(field: string, value: unknown): Reported | null {
  switch (field) {
    case "trigger":
      return choiceProblem(field, MORPH_TRIGGERS, value);
    case "sync":
      return choiceProblem(field, MORPH_SYNCS, value);
    case "direction":
      return choiceProblem(field, MORPH_DIRECTIONS, value);
    case "duration":
      return durationProblem(value);
    case "delay":
    case "iteration_delay_min":
    case "iteration_delay_max":
      return delayProblem(field, value, false);
    case "frame_rate":
      return typeof value !== "number" || !Number.isFinite(value) || value <= 0
        ? report(diagnostics["invalid-frame-rate"], { frame_rate: MORPH_DEFAULT_FRAME_RATE })
        : null;
    case "iterations":
      return value !== "infinite" && (typeof value !== "number" || !Number.isInteger(value) || value < 0)
        ? report(diagnostics["invalid-iterations"])
        : null;
    case "easing":
      return typeof value === "string" ? easingProblem(value) : report(diagnostics["invalid-easing"]);
    default:
      return null;
  }
}

export function checkTiming(timing: Record<string, unknown>, tell: (field: string, problem: Reported) => void): void {
  for (const [field, value] of Object.entries(timing)) {
    const problem = timingProblem(field, value);
    if (problem) tell(field, problem);
  }
}
