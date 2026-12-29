import type {
  ChangeRoutePinsParams,
  RoutePinsChange,
} from "@impower/spark-editor-protocol/src/protocols/preview/ChangeRoutePinsMessage";
import type {
  PreviewRoute,
  PreviewRouteDecision,
  PreviewRouteOption,
  RoutePin,
  RunMeeting,
} from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import type { DocumentLocation } from "@impower/spark-engine/src/game/core/types/DocumentLocation";
import type { RouteTab, StartingValuesViewState } from "./startingValuesView";

export type RouteKind = "pinned" | "played" | "auto" | "forced" | "clipped";

export const ROUTE_KINDS: readonly RouteKind[] = [
  "pinned",
  "played",
  "auto",
  "forced",
  "clipped",
];

export type RouteToggles = Record<RouteKind, boolean>;

export const DEFAULT_ROUTE_TOGGLES: RouteToggles = {
  pinned: true,
  played: true,
  auto: true,
  forced: true,
  clipped: true,
};

export const ROUTE_KIND_LABELS: Record<RouteKind, string> = {
  pinned: "Pinned",
  played: "Played",
  auto: "Auto",
  forced: "Forced",
  clipped: "Clipped",
};

export const ROUTE_KIND_MEANINGS: Record<RouteKind, string> = {
  pinned: "Choices you pinned",
  played: "Choices the preview takes because you last played them.",
  auto: "Choices the preview made where you have no pin",
  forced:
    "Conditions and arms the preview forced to reach the target line; the game would not go this way",
  clipped:
    "Loops the preview left before the game would; the game runs them to the end",
};

export interface RouteFailure {
  message: string;
  scene?: string;
  start?: DocumentLocation;
  target?: DocumentLocation;
}

export interface RouteViewState {
  route?: PreviewRoute;
  failure?: RouteFailure;
  open: boolean;
  toggles: RouteToggles;
  tab: RouteTab;
  values?: StartingValuesViewState;
  pins: RoutePin[];
  played?: RoutePin[];
  pinNote?: string;
  lastRun?: number;
}

export const PIN_NOT_SAVED = "The pin was not saved.";

export const LAST_RUN_CHANGED =
  "The script has changed where the last run chose, so its choices were not pinned.";

export const PLAYED_NOT_SAVED = "Played choices could not be saved.";

export const RUN_NOT_KEPT =
  "The script has changed where the last run chose, so its choices were not kept.";

export type RoutePinChange = ChangeRoutePinsParams;

const samePin = (a: RoutePin, b: RoutePin) =>
  a.uri === b.uri && a.line === b.line && a.offer === b.offer;

export const pinOf = (option: PreviewRouteOption): RoutePin => ({
  uri: option.location.uri,
  line: option.location.range.start.line,
  offer: option.offer,
});

export const isTaken = (
  decision: PreviewRouteDecision,
  option: PreviewRouteOption,
) =>
  option.location.uri === decision.location.uri &&
  option.location.range.start.line === decision.location.range.start.line;

export const isPinned = (pins: RoutePin[], option: PreviewRouteOption) =>
  pins.some((pin) => samePin(pin, pinOf(option)));

export const isPlayed = (
  state: Pick<RouteViewState, "played">,
  option: PreviewRouteOption,
) => isPinned(state.played ?? [], option);

const pinsAtStop = (pins: RoutePin[], decision: PreviewRouteDecision) =>
  [
    ...(decision.options ?? []).map(pinOf),
    ...(decision.unofferedPins ?? []),
  ].filter((at) => pins.some((pin) => samePin(pin, at)));

export const pinChange = (
  pins: RoutePin[],
  decision: PreviewRouteDecision,
  option: PreviewRouteOption,
): RoutePinChange => {
  const pin = pinOf(option);
  if (isPinned(pins, option)) {
    return { remove: [pin] };
  }
  return {
    add: [pin],
    remove: pinsAtStop(pins, decision).filter((at) => !samePin(at, pin)),
  };
};

export const unpinChange = (
  pins: RoutePin[],
  decision: PreviewRouteDecision,
): RoutePinChange => ({ remove: pinsAtStop(pins, decision) });

export const stopIsPinned = (
  pins: RoutePin[],
  decision: PreviewRouteDecision,
): boolean => pinsAtStop(pins, decision).length > 0;

export const forgetChange = (
  state: Pick<RouteViewState, "played">,
  decision: PreviewRouteDecision,
): RoutePinChange | null => {
  const remove = (decision.options ?? [])
    .filter((option) => isPlayed(state, option))
    .map(pinOf);
  return remove.length > 0 ? { played: { remove } } : null;
};

export const runChoices = (
  run: RunMeeting[],
): { add: RoutePin[]; remove: RoutePin[] } => ({
  add: run.map((meeting) => meeting.pin),
  remove: run
    .flatMap((meeting) => meeting.others)
    .filter((other) => !run.some((meeting) => samePin(meeting.pin, other))),
});

export const lastRunChange = (
  pins: RoutePin[],
  run: RunMeeting[],
): RoutePinsChange | null => {
  const chosen = runChoices(run);
  const isHeld = (pin: RoutePin) => pins.some((at) => samePin(at, pin));
  const add = chosen.add.filter((pin) => !isHeld(pin));
  const remove = chosen.remove.filter(isHeld);
  return add.length > 0 || remove.length > 0 ? { add, remove } : null;
};

export const lastRunText = (count: number): string =>
  `Pin the ${count} ${count === 1 ? "choice" : "choices"} from the last run`;

export const changedPins = (
  pins: RoutePin[],
  change: RoutePinsChange,
): RoutePin[] => {
  const kept = change.removeAll
    ? []
    : pins.filter(
        (pin) => !(change.remove ?? []).some((gone) => samePin(gone, pin)),
      );
  for (const pin of change.add ?? []) {
    if (!kept.some((at) => samePin(at, pin))) {
      kept.push(pin);
    }
  }
  return kept;
};

const withoutPlayed = (decision: PreviewRouteDecision): PreviewRouteDecision => {
  const { playedNotFollowed: _playedNotFollowed, options, ...rest } = decision;
  return {
    ...rest,
    kind: decision.kind === "played" ? "auto" : decision.kind,
    ...(options
      ? { options: options.map(({ played: _played, ...option }) => option) }
      : {}),
  };
};

export const routeDecisionsOf = (
  state: Pick<RouteViewState, "route" | "played">,
): PreviewRouteDecision[] => {
  const decisions = state.route?.decisions ?? [];
  return state.played ? decisions : decisions.map(withoutPlayed);
};

const oneOf = (reasons: string[]) =>
  reasons.length > 1
    ? `${reasons.slice(0, -1).join(", ")} or ${reasons.at(-1)}`
    : reasons.join("");

const playedSentence = (
  decision: PreviewRouteDecision,
  line: number,
  kept: Pick<RouteViewState, "pins" | "played">,
): string | undefined => {
  if (decision.kind === "played") {
    return "The preview takes the option you last played here. It is not pinned; pin it to make the preview take it every time.";
  }
  const option = decision.options?.find(
    (o) => o.played && !isTaken(decision, o),
  );
  if (!decision.playedNotFollowed || !option) {
    return undefined;
  }
  const played = `You last played "${option.text}" here.`;
  if (decision.playedNotFollowed === "pin") {
    return `${played} Your pin on "${decision.text}" takes priority.`;
  }
  if (decision.playedNotFollowed === "limit") {
    return `${played} The preview found no route through it to line ${line} within its search limit.`;
  }
  const others = (kept.played ?? []).some(
    (pin) => !samePin(pin, pinOf(option)),
  );
  const reasons = [
    "forcing a condition",
    ...(kept.pins.length > 0 ? ["dropping a pin"] : []),
    ...(others ? ["leaving another played choice"] : []),
  ];
  return `${played} The preview takes "${decision.text}" because "${option.text}" does not reach line ${line} without ${oneOf(reasons)}.`;
};

export const choiceSentence = (
  decision: PreviewRouteDecision,
  target: DocumentLocation,
  kept: Pick<RouteViewState, "pins" | "played"> = { pins: [] },
): string => {
  const line = lineOf(target);
  const played = playedSentence(decision, line, kept);
  if (decision.notFollowed) {
    const pinned = `Previewing line ${line}, which can't be reached through your pin, so the preview took another option here. The pin still holds for other lines.`;
    return played ? `${pinned} ${played}` : pinned;
  }
  if (played) {
    return played;
  }
  if (decision.kind === "pinned") {
    return "The preview takes your pinned option here.";
  }
  return `The preview chose this option to reach line ${line}. It is not pinned; pin it to make the preview take it every time.`;
};

export const unresolvedPinText = (pin: RoutePin, nameOf: ScriptName) =>
  `Pin at line ${pin.line + 1} of ${nameOf(pin.uri)}: no option on this line`;

export type ScriptName = (uri: string) => string;

export type RouteIcon =
  | "failure"
  | "forced"
  | "clipped"
  | "pinned"
  | "played"
  | null;

const ROUTE_ICON_ORDER = ["forced", "clipped", "pinned", "played"] as const;

const ROUTE_ICON_MEANINGS: Record<(typeof ROUTE_ICON_ORDER)[number], string> = {
  forced: "The preview forced a branch the game would not take.",
  clipped: "The preview left a loop before the game would.",
  pinned: "Your pins steered the route.",
  played: "Your last played choices steered the route.",
};

export const routeIcon = (state: RouteViewState): RouteIcon => {
  if (state.failure) {
    return "failure";
  }
  const decisions = routeDecisionsOf(state);
  return (
    ROUTE_ICON_ORDER.find((kind) => decisions.some((d) => d.kind === kind)) ??
    null
  );
};

const lineOf = (location: DocumentLocation) => location.range.start.line + 1;

const startAndEnd = (
  scene: string | undefined,
  start: DocumentLocation,
  target: DocumentLocation,
  nameOf: ScriptName,
): RouteLabel => {
  const end =
    target.uri === start.uri
      ? `${lineOf(target)}`
      : `${nameOf(target.uri)} : ${lineOf(target)}`;
  return {
    name: scene ?? nameOf(start.uri),
    lines: `(${lineOf(start)} → ${end})`,
  };
};

export interface RouteLabel {
  name: string;
  lines: string;
}

export const routeLabelParts = (
  state: RouteViewState,
  nameOf: ScriptName,
): RouteLabel | null => {
  if (state.failure) {
    const { scene, start, target } = state.failure;
    if (start && target) {
      return startAndEnd(scene, start, target, nameOf);
    }
    if (target) {
      return { name: nameOf(target.uri), lines: `: ${lineOf(target)}` };
    }
    return null;
  }
  const route = state.route;
  if (!route) {
    return null;
  }
  return startAndEnd(
    route.start.scene,
    route.start.location,
    route.target,
    nameOf,
  );
};

export const routeLabel = (
  state: RouteViewState,
  nameOf: ScriptName,
): string | null => {
  const parts = routeLabelParts(state, nameOf);
  return parts && `${parts.name} ${parts.lines}`;
};

export const routeTitle = (
  state: RouteViewState,
  nameOf: ScriptName,
): string => {
  if (state.failure) {
    return state.failure.message;
  }
  const route = state.route;
  if (!route) {
    return "";
  }
  const target = route.target;
  const to =
    target.uri === route.start.location.uri
      ? `line ${lineOf(target)}`
      : `line ${lineOf(target)} of ${nameOf(target.uri)}`;
  const from = route.start.scene
    ? `the top of scene ${route.start.scene}, line ${lineOf(route.start.location)}`
    : `the top of ${nameOf(route.start.location.uri)}, line ${lineOf(route.start.location)}`;
  const icon = routeIcon(state);
  const how =
    icon && icon !== "failure"
      ? ROUTE_ICON_MEANINGS[icon]
      : "The preview runs this line as the game does.";
  return `Route from ${from} to ${to}. ${how} Show the route.`;
};

export const ordinal = (n: number): string => {
  const tens = n % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? "th"
      : n % 10 === 1
        ? "st"
        : n % 10 === 2
          ? "nd"
          : n % 10 === 3
            ? "rd"
            : "th";
  return `${n}${suffix}`;
};

export const decisionText = (decision: PreviewRouteDecision): string => {
  switch (decision.kind) {
    case "pinned":
    case "played":
    case "auto": {
      const meeting =
        decision.meeting && decision.meeting > 1
          ? ` · ${ordinal(decision.meeting)} time`
          : "";
      return `Choice ${decision.text}${meeting}`;
    }
    case "forced":
      if (decision.arm !== undefined) {
        return decision.arm === "past"
          ? `${decision.text} forced past its last arm`
          : `${decision.text} forced to arm ${decision.arm}`;
      }
      return `Condition ${decision.text} forced ${decision.verdict ? "true" : "false"}`;
    case "clipped": {
      const passes = decision.passes ?? 0;
      return `Loop clipped after ${passes.toLocaleString("en-US")} ${passes === 1 ? "pass" : "passes"}`;
    }
  }
};

export const kindCounts = (
  decisions: readonly PreviewRouteDecision[],
): Record<RouteKind, number> => {
  const counts: Record<RouteKind, number> = {
    pinned: 0,
    played: 0,
    auto: 0,
    forced: 0,
    clipped: 0,
  };
  for (const decision of decisions) {
    counts[decision.kind] += 1;
  }
  return counts;
};

export const routeTogglesFrom = (stored: unknown): RouteToggles => {
  const toggles = { ...DEFAULT_ROUTE_TOGGLES };
  if (stored && typeof stored === "object") {
    for (const kind of ROUTE_KINDS) {
      const value = (stored as Record<string, unknown>)[kind];
      if (typeof value === "boolean") {
        toggles[kind] = value;
      }
    }
  }
  return toggles;
};
