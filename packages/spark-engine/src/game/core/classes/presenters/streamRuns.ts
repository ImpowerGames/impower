import { ViewVerb } from "@impower/sparkdown/language/sparkdown.view-verbs";
import {
  viewStreams,
  marksClear,
  streamSettingOf,
  writtenStreamProp,
  type StreamPropName,
  type StreamSettings,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { LayoutInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import { streamKey, writesWords, type StreamAt } from "../../../modules/ui/utils/streamTemplate";
import { layoutEvents, routeLine, type GameStage } from "./textLayouts";

export interface StreamGathering {
  node: StreamNode;
  at: StreamAt;
  opened: boolean;
  settings: StreamSettings;
}

export interface StreamLane {
  gathering: StreamGathering;
  takes: boolean;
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

function holdsStreams(game: GameStage): boolean {
  const sparkle = game.program?.sparkle;
  if (!sparkle) {
    return false;
  }
  let holds = streamLayouts.get(sparkle);
  if (holds === undefined) {
    holds = Object.keys(sparkle.views ?? {}).some(
      (layout) => viewStreams(sparkle, layout).length > 0,
    );
    streamLayouts.set(sparkle, holds);
  }
  return holds;
}

export function streamSettings(game: GameStage, node: ElementNode, { layout }: StreamAt): StreamSettings {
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
    clear: marksClear(node),
  };
}

const showsWords = (game: GameStage, routed: Instructions): boolean =>
  writesWords(routed.text, game.context?.config?.["interpreter"]?.fallbacks?.text_cue);

const takesLine = (game: GameStage, { node, at }: Pick<StreamGathering, "node" | "at">, routed: Instructions): boolean =>
  game.module.ui.scopes.forLine(routed, () => game.module.ui.streams.templateFor(node, routed, at) >= 0);

function routeAhead(game: GameStage, beat: Instructions, prior?: readonly LayoutInstruction[]): Instructions {
  const { scopes } = game.module.ui;
  const routed = scopes.forLine(beat, () => routeLine(game, beat, prior));
  scopes.sameLine(routed, beat);
  return routed;
}

function gatheringsOf(
  game: GameStage,
  routed: Instructions,
  events: LayoutInstruction[],
): Map<string, StreamGathering[]> {
  const gatherings = new Map<string, StreamGathering[]>();
  if (!showsWords(game, routed)) {
    return gatherings;
  }
  const ui = game.module.ui;
  const opened = ui.autoLayoutsAfter(events);
  for (const layout of ui.openedLayoutsAfter(events)) {
    const streams = viewStreams(game.program?.sparkle, layout).map((node, index) => ({
      node,
      at: { layout, index },
    }));
    if (streams.some((stream) => takesLine(game, stream, routed))) {
      gatherings.set(
        layout,
        streams.map(({ node, at }) => ({
          node,
          at,
          opened: opened.includes(layout),
          settings: streamSettings(game, node, at),
        })),
      );
    }
  }
  return gatherings;
}

const anyWaits = (taking: readonly StreamGathering[]): boolean =>
  taking.some(({ settings }) => settings.advance === "click");

const pending = (beat: Instructions): boolean =>
  !beat.text && !beat.load && !beat.cutscene && !(beat.choices?.length ?? 0);

const waitsAtLimit = (
  taking: readonly StreamGathering[],
  positionOf: (gathering: StreamGathering) => number | undefined,
): boolean =>
  taking.some((gathering) => {
    const position = positionOf(gathering);
    return (
      gathering.settings.advance === "click" &&
      position !== undefined &&
      position % RUN_LINE_LIMIT === 0
    );
  });

const endsRun = (
  beat: Instructions,
  { opened, settings }: StreamGathering,
  taking: readonly StreamGathering[],
  limited: boolean,
): boolean =>
  Boolean(beat.hold) ||
  (beat.choices?.length ?? 0) > 0 ||
  ((!opened || settings.replace === "run") &&
    (limited || (!beat.onward && (Boolean(beat.waits) || anyWaits(taking)))));

const restarts = (own: LayoutInstruction[], layout: string): boolean =>
  own.some(
    (event) =>
      event.name === layout &&
      (event.control === ViewVerb.clear || event.control === ViewVerb.close),
  );

export function streamRun(
  game: GameStage,
  beats: readonly Instructions[],
  firstCounted = false,
): StreamRun {
  const [first, ...rest] = beats;
  const lanes = new Map<string, StreamLane>();
  if (!first || !holdsStreams(game)) {
    return { lanes, open: false };
  }
  const routedFirst = routeAhead(game, first);
  let events = layoutEvents(routedFirst);
  const positions = new Map<string, number>();
  const gatherings = gatheringsOf(game, routedFirst, events);
  for (const [layout, streams] of gatherings) {
    const taking = streams.filter((stream) => takesLine(game, stream, routedFirst));
    const reached = streams.map(({ at }) =>
      restarts(events, layout)
        ? 1
        : Math.max(game.module.ui.streams.runLines(layout, at.index) + (firstCounted ? 0 : 1), 1),
    );
    const limited = waitsAtLimit(taking, ({ at }) => reached[at.index]);
    for (const [index, gathering] of streams.entries()) {
      const key = streamKey(layout, index);
      const position = reached[index]!;
      const ends =
        endsRun(first, gathering, taking, limited) || (limited && position % RUN_LINE_LIMIT === 0);
      lanes.set(key, { gathering, takes: taking.includes(gathering), ahead: [], follows: false, ends });
      if (!ends) {
        positions.set(key, position);
      }
    }
  }
  for (const [index, beat] of rest.entries()) {
    if (positions.size === 0) {
      return { lanes, open: false };
    }
    if (index === rest.length - 1 && pending(beat)) {
      return { lanes, open: true };
    }
    const routed = routeAhead(game, beat, events);
    const own = layoutEvents(routed);
    const after = [...events, ...own];
    const open = showsWords(game, routed) ? game.module.ui.openedLayoutsAfter(after) : [];
    for (const [layout, streams] of gatherings) {
      const taking =
        open.includes(layout) && !restarts(own, layout)
          ? streams.filter((stream) => takesLine(game, stream, routed))
          : [];
      const limited = waitsAtLimit(taking, ({ at }) => {
        const position = positions.get(streamKey(layout, at.index));
        return position === undefined ? undefined : position + 1;
      });
      for (const gathering of streams) {
        const key = streamKey(layout, gathering.at.index);
        const position = positions.get(key);
        if (position === undefined) {
          continue;
        }
        if (taking.length === 0) {
          positions.delete(key);
          continue;
        }
        const lane = lanes.get(key)!;
        lane.follows = true;
        if (position % RUN_LINE_LIMIT === 0) {
          positions.delete(key);
          continue;
        }
        lane.ahead.push(routed);
        if (endsRun(beat, gathering, taking, limited) || (position + 1) % RUN_LINE_LIMIT === 0) {
          positions.delete(key);
        } else {
          positions.set(key, position + 1);
        }
      }
    }
    events = after;
  }
  const open = positions.size > 0;
  if (open) {
    game.module.ui.scopes.readAhead(beats.at(-1)!, game.module.ui.openedLayoutsAfter(events));
  }
  return { lanes, open };
}

const advancesBy = (lanes: readonly StreamLane[], beat: Instructions): boolean =>
  lanes.length > 0 &&
  lanes.every(
    (lane) =>
      (!lane.takes || lane.gathering.settings.advance === "auto") && !lane.ends && lane.follows,
  ) &&
  !beat.waits &&
  !beat.hold &&
  !(beat.choices?.length ?? 0);

export function advancesInStream(
  game: GameStage,
  beat: Instructions,
  queued: readonly Instructions[],
): boolean {
  const { auto: _auto, pause: _pause, gatherEnds: _gatherEnds, ...plain } = beat;
  return advancesBy([...streamRun(game, [plain, ...queued], true).lanes.values()], plain);
}

export function markRun(
  game: GameStage,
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
      pause: plain.onward
        ? 0
        : Math.max(...lanes.filter((lane) => lane.takes).map((lane) => lane.gathering.settings.pause)),
      ...(lanes.some((lane) => lane.ahead.length === 0) ? { gatherEnds: true as const } : {}),
    };
  }
  if (
    plain.onward &&
    !plain.hold &&
    !(plain.choices?.length ?? 0) &&
    !lanes.some((lane) => lane.ends)
  ) {
    return {
      ...plain,
      auto: true,
      pause: 0,
      ...(lanes.some((lane) => lane.follows && lane.ahead.length === 0)
        ? { gatherEnds: true as const }
        : {}),
    };
  }
  return beat.auto === undefined && beat.pause === undefined && beat.gatherEnds === undefined
    ? beat
    : plain;
}
