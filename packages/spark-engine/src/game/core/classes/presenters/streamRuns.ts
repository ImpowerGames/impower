import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { layoutStreams } from "@impower/sparkdown/src/compiler/syntax";
import type { LayoutInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import { getTimeValue } from "../../utils/getTimeValue";
import type { Game } from "../Game";
import { writesWords } from "../../../modules/ui/utils/streamTemplate";
import { layoutEvents, routeLine } from "./textLayouts";

export interface StreamSettings {
  advance: "click" | "auto";
  pause: number;
  clear: "never" | "run";
  carry: number;
  stack: "top" | "bottom";
}

export interface StreamGathering {
  layout: string;
  opened: boolean;
  gathers: boolean;
  settings: StreamSettings;
}

export interface StreamLane {
  gathering: StreamGathering;
  ahead: Instructions[];
  follows: boolean;
  ends: boolean;
}

export interface StreamRun {
  lanes: Map<string, StreamLane>;
  open: boolean;
}

const BUILT_IN_PAUSE = 0.4;

const RUN_LINE_LIMIT = 100;

const streamLayouts = new WeakMap<object, boolean>();

function holdsStreams(game: Game): boolean {
  const sparkle = game.program?.sparkle;
  if (!sparkle) {
    return false;
  }
  let holds = streamLayouts.get(sparkle);
  if (holds === undefined) {
    holds = Object.keys(sparkle.layouts ?? {}).some(
      (layout) => layoutStreams(sparkle, layout).length > 0,
    );
    streamLayouts.set(sparkle, holds);
  }
  return holds;
}

export function streamSettings(game: Game, layout: string): StreamSettings {
  const streams = (game.context as Record<string, any> | undefined)?.["stream"];
  const own =
    streams && Object.hasOwn(streams, layout) ? streams[layout] : streams?.["$default"];
  const pause = getTimeValue(own?.pause);
  const carry = own?.carry;
  return {
    advance: own?.advance === "auto" ? "auto" : "click",
    pause: pause !== undefined && pause >= 0 ? pause : BUILT_IN_PAUSE,
    clear: own?.clear === "run" ? "run" : "never",
    carry: typeof carry === "number" && Number.isInteger(carry) && carry > 0 ? carry : 0,
    stack: own?.stack === "bottom" ? "bottom" : "top",
  };
}

function gatheringsOf(
  game: Game,
  routed: Instructions,
  events: LayoutInstruction[],
): StreamGathering[] {
  const ui = game.module.ui;
  const sparkle = game.program?.sparkle;
  const opened = ui.autoLayoutsAfter(events);
  const cueParenTarget = game.context?.config?.["interpreter"]?.fallbacks?.text_cue;
  return ui.openedLayoutsAfter(events).flatMap((layout) => {
    if (
      !writesWords(routed.text, cueParenTarget) ||
      !layoutStreams(sparkle, layout).some((node, index) => ui.streams.templateFor(node, routed, { layout, index }) >= 0)
    ) {
      return [];
    }
    const settings = streamSettings(game, layout);
    const own = opened.includes(layout);
    return [{ layout, opened: own, gathers: own || settings.advance === "auto", settings }];
  });
}

const pending = (beat: Instructions): boolean =>
  !beat.text && !beat.load && !beat.cutscene && !(beat.choices?.length ?? 0);

const endsRun = (beat: Instructions, gathering: StreamGathering): boolean =>
  Boolean(beat.hold) ||
  (beat.choices?.length ?? 0) > 0 ||
  (!beat.onward &&
    (!gathering.gathers ||
      (gathering.settings.clear === "run"
        ? gathering.settings.advance === "click" || Boolean(beat.waits)
        : !gathering.opened && Boolean(beat.waits))));

const restarts = (own: LayoutInstruction[], layout: string): boolean =>
  own.some(
    (event) =>
      event.name === layout &&
      (event.control === LayoutVerb.clear || event.control === LayoutVerb.close),
  );

export function streamRun(
  game: Game,
  beats: readonly Instructions[],
  firstCounted = false,
): StreamRun {
  const [first, ...rest] = beats;
  const lanes = new Map<string, StreamLane>();
  if (!first || !holdsStreams(game)) {
    return { lanes, open: false };
  }
  const routedFirst = routeLine(game, first);
  let events = layoutEvents(routedFirst);
  const positions = new Map<string, number>();
  for (const gathering of gatheringsOf(game, routedFirst, events)) {
    const position = restarts(events, gathering.layout)
      ? 1
      : Math.max(game.module.ui.streams.runLines(gathering.layout) + (firstCounted ? 0 : 1), 1);
    const ends =
      endsRun(first, gathering) ||
      (gathering.settings.advance === "click" && position % RUN_LINE_LIMIT === 0);
    lanes.set(gathering.layout, { gathering, ahead: [], follows: false, ends });
    if (!ends) {
      positions.set(gathering.layout, position);
    }
  }
  for (const [index, beat] of rest.entries()) {
    if (positions.size === 0) {
      return { lanes, open: false };
    }
    if (index === rest.length - 1 && pending(beat)) {
      return { lanes, open: true };
    }
    const routed = routeLine(game, beat, events);
    const own = layoutEvents(routed);
    const after = [...events, ...own];
    const receiving = new Set(
      gatheringsOf(game, routed, after)
        .map((gathering) => gathering.layout)
        .filter((layout) => !restarts(own, layout)),
    );
    for (const [layout, position] of [...positions]) {
      const lane = lanes.get(layout)!;
      if (!receiving.has(layout)) {
        positions.delete(layout);
        continue;
      }
      lane.follows = true;
      if (position % RUN_LINE_LIMIT === 0) {
        positions.delete(layout);
        continue;
      }
      lane.ahead.push(routed);
      if (endsRun(beat, lane.gathering) || (position + 1) % RUN_LINE_LIMIT === 0) {
        positions.delete(layout);
      } else {
        positions.set(layout, position + 1);
      }
    }
    events = after;
  }
  return { lanes, open: positions.size > 0 };
}

const advancesBy = (lanes: readonly StreamLane[], beat: Instructions): boolean =>
  lanes.length > 0 &&
  lanes.every(
    (lane) =>
      lane.gathering.settings.advance === "auto" && !lane.ends && lane.follows,
  ) &&
  !beat.waits &&
  !beat.hold &&
  !(beat.choices?.length ?? 0);

export function advancesInStream(
  game: Game,
  beat: Instructions,
  queued: readonly Instructions[],
): boolean {
  const { auto: _auto, pause: _pause, gatherEnds: _gatherEnds, ...plain } = beat;
  return advancesBy([...streamRun(game, [plain, ...queued], true).lanes.values()], plain);
}

export function markRun(
  game: Game,
  beat: Instructions,
  queued: readonly Instructions[],
  firstCounted = false,
): Instructions {
  const { auto: _auto, pause: _pause, gatherEnds: _gatherEnds, ...plain } = beat;
  const lanes = [...streamRun(game, [plain, ...queued], firstCounted).lanes.values()];
  if (advancesBy(lanes, plain)) {
    return {
      ...plain,
      auto: true,
      pause: plain.onward ? 0 : Math.max(...lanes.map((lane) => lane.gathering.settings.pause)),
      ...(lanes.some((lane) => lane.ahead.length === 0) ? { gatherEnds: true as const } : {}),
    };
  }
  if (
    plain.onward &&
    !plain.hold &&
    !(plain.choices?.length ?? 0) &&
    !lanes.some((lane) => lane.ends)
  ) {
    return { ...plain, auto: true, pause: 0 };
  }
  return beat.auto === undefined && beat.pause === undefined && beat.gatherEnds === undefined
    ? beat
    : plain;
}
