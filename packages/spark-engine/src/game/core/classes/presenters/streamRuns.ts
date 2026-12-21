import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import {
  layoutStreams,
  streamSettingOf,
  writtenStreamProp,
  type StreamPropName,
  type StreamSettings,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { LayoutInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import type { Game } from "../Game";
import { streamKey, writesWords, type StreamAt } from "../../../modules/ui/utils/streamTemplate";
import { layoutEvents, routeLine } from "./textLayouts";

export interface StreamGathering {
  node: StreamNode;
  at: StreamAt;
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

export function streamSettings(game: Game, node: ElementNode, { layout }: StreamAt): StreamSettings {
  const blocks = (game.context as Record<string, any> | undefined)?.["stream"];
  const block =
    blocks && Object.hasOwn(blocks, layout) ? blocks[layout] : blocks?.["$default"];
  const setting = <K extends StreamPropName>(name: K, blockValue: unknown) =>
    streamSettingOf(name, writtenStreamProp(node, name) ?? blockValue);
  return {
    advance: setting("advance", block?.advance),
    pause: setting("pause", block?.pause),
    replace: setting("replace", block?.clear),
    carry: setting("carry", block?.carry),
    stack: setting("stack", block?.stack),
  };
}

const showsWords = (game: Game, routed: Instructions): boolean =>
  writesWords(routed.text, game.context?.config?.["interpreter"]?.fallbacks?.text_cue);

const takesLine = (game: Game, node: StreamNode, at: StreamAt, routed: Instructions): boolean =>
  game.module.ui.streams.templateFor(node, routed, at) >= 0;

function gatheringsOf(
  game: Game,
  routed: Instructions,
  events: LayoutInstruction[],
): StreamGathering[] {
  if (!showsWords(game, routed)) {
    return [];
  }
  const ui = game.module.ui;
  const opened = ui.autoLayoutsAfter(events);
  return ui.openedLayoutsAfter(events).flatMap((layout) =>
    layoutStreams(game.program?.sparkle, layout).flatMap((node, index) => {
      const at = { layout, index };
      if (!takesLine(game, node, at, routed)) {
        return [];
      }
      const settings = streamSettings(game, node, at);
      const own = opened.includes(layout);
      return [{ node, at, opened: own, gathers: own || settings.advance === "auto", settings }];
    }),
  );
}

const pending = (beat: Instructions): boolean =>
  !beat.text && !beat.load && !beat.cutscene && !(beat.choices?.length ?? 0);

const endsRun = (beat: Instructions, gathering: StreamGathering): boolean =>
  Boolean(beat.hold) ||
  (beat.choices?.length ?? 0) > 0 ||
  (!beat.onward &&
    (!gathering.gathers ||
      (gathering.settings.replace === "run"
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
    const { layout, index } = gathering.at;
    const key = streamKey(layout, index);
    const position = restarts(events, layout)
      ? 1
      : Math.max(game.module.ui.streams.runLines(layout, index) + (firstCounted ? 0 : 1), 1);
    const ends =
      endsRun(first, gathering) ||
      (gathering.settings.advance === "click" && position % RUN_LINE_LIMIT === 0);
    lanes.set(key, { gathering, ahead: [], follows: false, ends });
    if (!ends) {
      positions.set(key, position);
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
    const open = showsWords(game, routed) ? game.module.ui.openedLayoutsAfter(after) : [];
    for (const [key, position] of [...positions]) {
      const lane = lanes.get(key)!;
      const { node, at } = lane.gathering;
      if (
        !open.includes(at.layout) ||
        restarts(own, at.layout) ||
        !takesLine(game, node, at, routed)
      ) {
        positions.delete(key);
        continue;
      }
      lane.follows = true;
      if (position % RUN_LINE_LIMIT === 0) {
        positions.delete(key);
        continue;
      }
      lane.ahead.push(routed);
      if (endsRun(beat, lane.gathering) || (position + 1) % RUN_LINE_LIMIT === 0) {
        positions.delete(key);
      } else {
        positions.set(key, position + 1);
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
