import type {
  EditorChoiceMark,
  SetEditorRouteMarksParams,
} from "@impower/spark-editor-protocol/src/protocols/editor/SetEditorRouteMarksMessage";
import type { EditorChoiceMarkAction } from "@impower/spark-editor-protocol/src/protocols/editor/PressedEditorChoiceMarkMessage";
import type { PreviewRouteDecision } from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import { expandLineRanges } from "@impower/spark-engine/src/game/core/utils/executedLineRanges";
import {
  choiceSentence,
  forgetChange,
  isPinned,
  isPlayed,
  isTaken,
  ordinal,
  pinChange,
  routeDecisionsOf,
  stopIsPinned,
  unpinChange,
} from "@impower/spark-web-player/src/route/routeView";
import type {
  HostedRouteView,
  RouteViewAction,
} from "@impower/spark-web-player/src/route/routeViewMessages";

const NO_MARKS: SetEditorRouteMarksParams = { choices: [], forced: [] };

const choicesOf = (view: HostedRouteView): PreviewRouteDecision[] => {
  const seen = new Set<string>();
  return routeDecisionsOf(view).filter((decision) => {
    if (!decision.options) {
      return false;
    }
    const at = `${decision.location.uri}:${decision.location.range.start.line}`;
    if (seen.has(at)) {
      return false;
    }
    seen.add(at);
    return true;
  });
};

const choiceTitle = (decision: PreviewRouteDecision) => {
  const line = `Choice · line ${decision.location.range.start.line + 1}`;
  return decision.meeting && decision.meeting > 1
    ? `${line} · ${ordinal(decision.meeting)} time`
    : line;
};

const markIcon = ({ kind }: PreviewRouteDecision): EditorChoiceMark["icon"] =>
  kind === "pinned" || kind === "played" ? kind : "auto";

export const routeMarks = (
  view: HostedRouteView | null,
): SetEditorRouteMarksParams => {
  const route = view?.route;
  if (!view || !route) {
    return NO_MARKS;
  }
  const choices: EditorChoiceMark[] = choicesOf(view).map((decision) => ({
    uri: decision.location.uri,
    line: decision.location.range.start.line,
    icon: markIcon(decision),
    title: choiceTitle(decision),
    text: choiceSentence(decision, route.target, view),
    options: (decision.options ?? []).map((option) => ({
      text: option.text,
      taken: isTaken(decision, option),
      pinned: isPinned(view.pins, option),
      played: isPlayed(view, option),
    })),
    unpin: stopIsPinned(view.pins, decision),
    ...(view.pinNote ? { note: view.pinNote } : {}),
  }));
  const forced = Object.entries(route.forcedLines ?? {}).map(
    ([uri, ranges]) => ({ uri, lines: expandLineRanges(ranges) }),
  );
  return { choices, forced };
};

export const choiceMarkAction = (
  view: HostedRouteView | null,
  uri: string,
  line: number,
  action: EditorChoiceMarkAction,
): RouteViewAction | "route" | null => {
  if (action.kind === "route") {
    return "route";
  }
  const decision = view
    ? choicesOf(view).find(
        (d) =>
          d.location.uri === uri && d.location.range.start.line === line,
      )
    : undefined;
  if (!view || !decision) {
    return null;
  }
  if (action.kind === "unpin") {
    return { kind: "changePins", change: unpinChange(view.pins, decision) };
  }
  if (action.kind === "forget") {
    const change = forgetChange(view, decision);
    return change && { kind: "changePins", change };
  }
  const option = decision.options?.[action.option];
  return option
    ? { kind: "changePins", change: pinChange(view.pins, decision, option) }
    : null;
};
