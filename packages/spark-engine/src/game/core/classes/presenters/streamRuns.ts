import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import {
  canHide,
  layoutStreams,
  liveStreamProps,
  readsLiveProps,
  readStreamProp,
  streamPropOf,
  streamSettingOf,
  writtenStreamProp,
  type StreamPropName,
  type StreamSettings,
} from "@impower/sparkdown/src/compiler/syntax";
import type { Standing } from "@impower/sparkdown/src/vm";
import type { ElementNode, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { LayoutInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import { streamKey, writesWords, type StreamAt } from "../../../modules/ui/utils/streamTemplate";
import type { LiveValue } from "../../../modules/ui/utils/templatedScopes";
import { showingName } from "../../../modules/ui/navigation/layoutPaths";
import { layoutEvents, routeLine, type GameStage } from "./textLayouts";

export interface RefusedSetting {
  name: StreamPropName;
  got: LiveValue;
}

export interface StreamReading {
  settings: StreamSettings;
  refused: RefusedSetting[];
}

export interface StreamGathering extends StreamReading {
  node: StreamNode;
  at: StreamAt;
  opened: boolean;
  reads: Instructions;
}

export interface StreamLane {
  gathering: StreamGathering;
  takes: boolean;
  paces: boolean;
  ahead: Instructions[];
  aheadReads: Instructions[];
  follows: boolean;
  ends: boolean;
  waits: boolean;
}

export interface StreamRun {
  lanes: Map<string, StreamLane>;
  open: boolean;
}

const RUN_LINE_LIMIT = 100;

interface StreamLayouts {
  all: string[];
  live: string[];
  hiding: string[];
}

const streamLayouts = new WeakMap<object, StreamLayouts>();

const NO_LAYOUTS: StreamLayouts = { all: [], live: [], hiding: [] };

function layoutsWithStreams(game: GameStage): StreamLayouts {
  const sparkle = game.program?.sparkle;
  if (!sparkle) {
    return NO_LAYOUTS;
  }
  let found = streamLayouts.get(sparkle);
  if (found === undefined) {
    const all = Object.keys(sparkle.layouts ?? {}).filter((layout) => layoutStreams(sparkle, layout).length > 0);
    found = {
      all,
      live: all.filter((layout) => layoutStreams(sparkle, layout).some(readsLiveProps)),
      hiding: all.filter((layout) => layoutStreams(sparkle, layout).some((node) => canHide(sparkle, layout, node))),
    };
    streamLayouts.set(sparkle, found);
  }
  return found;
}

export function liveSettingLayouts(game: GameStage): string[] {
  const { live } = layoutsWithStreams(game);
  if (live.length === 0) {
    return live;
  }
  const queued = game.module.interpreter.queuedBeats;
  if (queued.some((beat) => beat.text)) {
    return live;
  }
  const opened = game.module.ui.openedLayoutsAfter(queued.flatMap(layoutEvents));
  return live.filter((layout) => opened.includes(layout));
}

function pacingOf(node: StreamNode): string {
  if (liveStreamProps(node).some((name) => name === "advance" || name === "pause")) {
    return "live";
  }
  const { advance, pause } = streamSettings(node);
  return advance === "click" ? advance : `${advance} ${pause}`;
}

function pacingsDiffer(pacings: readonly string[], beats: readonly Instructions[]): boolean {
  if (pacings.length < 2) {
    return false;
  }
  const reachesLimit = pacings.includes("click") && beats.some((beat) => beat.onward);
  return reachesLimit || pacings.includes("live") || new Set(pacings).size > 1;
}

function hidingSetsPace(game: GameStage, beats: readonly Instructions[], line = runLines(game, beats)): boolean {
  const { hiding } = layoutsWithStreams(game);
  if (hiding.length === 0 || beats.length === 0) {
    return false;
  }
  const ui = game.module.ui;
  const named = beats.flatMap((_, index) => line(index).own.map(({ name }) => name));
  const reached = new Set([
    ...ui.openedLayoutsAfter([]),
    ...ui.openedLayoutsAfter(line(beats.length - 1).after),
    ...named,
  ]);
  if (!hiding.some((layout) => reached.has(layout))) {
    return false;
  }
  const pacings = [...reached].flatMap((layout) => layoutStreams(game.program?.sparkle, layout).map(pacingOf));
  return pacingsDiffer(pacings, beats);
}

const readsAtLine = (game: GameStage): boolean =>
  liveSettingLayouts(game).length > 0 || hidingSetsPace(game, game.module.interpreter.queuedBeats);

export function readSettings(
  node: ElementNode,
  live: (name: StreamPropName) => LiveValue | undefined,
): StreamReading {
  const refused: RefusedSetting[] = [];
  const setting = <K extends StreamPropName>(name: K): StreamSettings[K] => {
    if ((streamPropOf(node, name)?.kind ?? "literal") === "literal") {
      return streamSettingOf(name, writtenStreamProp(node, name));
    }
    const got = live(name);
    if (got !== undefined && !readStreamProp(name, got).valid) {
      refused.push({ name, got });
    }
    return streamSettingOf(name, got);
  };
  const settings: StreamSettings = {
    advance: setting("advance"),
    pause: setting("pause"),
    replace: setting("replace"),
    carry: setting("carry"),
    stack: setting("stack"),
  };
  return { settings, refused };
}

export const streamSettings = (node: ElementNode): StreamSettings => readSettings(node, () => undefined).settings;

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

interface GatheredLine {
  streams: StreamGathering[];
  taking: StreamGathering[];
  pacing: StreamGathering[];
}

interface RunLine {
  routed: Instructions;
  own: LayoutInstruction[];
  after: LayoutInstruction[];
  open: string[];
  closed: ReadonlySet<string>;
}

const anyWaits = (pacing: readonly Pick<StreamReading, "settings">[]): boolean =>
  pacing.some(({ settings }) => settings.advance === "click");

const waitsAfter = (beat: Instructions, pacing: readonly Pick<StreamReading, "settings">[]): boolean =>
  !beat.onward && (Boolean(beat.waits) || anyWaits(pacing));

const stopsAfter = (beat: Instructions): boolean => Boolean(beat.hold) || (beat.choices?.length ?? 0) > 0;

export const pending = (beat: Instructions): boolean =>
  !beat.text && !beat.load && !beat.cutscene && !(beat.choices?.length ?? 0);

export function linesGathered(game: GameStage): number {
  const beats = game.module.interpreter.queuedBeats;
  const last = beats.at(-1);
  return last && readsAtLine(game) ? beats.length - (pending(last) ? 1 : 0) : 0;
}

export function gathersAhead(
  game: GameStage,
  status: Standing["status"],
  simulating: boolean,
  firstCounted: boolean,
): boolean {
  const live = readsAtLine(game);
  if (live && status === "paused") {
    return true;
  }
  return (
    (live || !simulating) &&
    streamRun(game, game.module.interpreter.queuedBeats, firstCounted).open
  );
}

function runLines(game: GameStage, beats: readonly Instructions[]): (index: number) => RunLine {
  const lines: RunLine[] = [];
  return (index) => {
    for (let at = lines.length; at <= index; at += 1) {
      const prior = lines[at - 1]?.after;
      const routed = routeAhead(game, beats[at]!, prior);
      const own = layoutEvents(routed);
      const after = prior ? [...prior, ...own] : own;
      const { ui } = game.module;
      const open = showsWords(game, routed) ? ui.lineShowingsAfter(after) : [];
      lines.push({ routed, own, after, open, closed: ui.showingsClosedBy(own, prior) });
    }
    return lines[index]!;
  };
}

type ShowsElsewhere = (layout: string, index: number, end: number) => boolean;

function showsElsewhereIn(
  game: GameStage,
  beats: readonly Instructions[],
  line: (index: number) => RunLine,
): ShowsElsewhere | undefined {
  if (!hidingSetsPace(game, beats, line)) {
    return undefined;
  }
  const { scopes } = game.module.ui;
  const sparkle = game.program?.sparkle;
  const taken = new Map<string, StreamNode[]>();
  const takers = (layout: string, index: number): StreamNode[] => {
    const key = streamKey(layout, index);
    const known = taken.get(key);
    if (known) {
      return known;
    }
    const found = layoutStreams(sparkle, showingName(layout)).filter((node, at) =>
      takesLine(game, { node, at: { layout, index: at } }, line(index).routed),
    );
    taken.set(key, found);
    return found;
  };
  return (layout, index, end) =>
    line(index).open.some(
      (other) =>
        other !== layout &&
        takers(other, index).some((node) => scopes.forLine(beats[end]!, () => scopes.shows(other, node))),
    );
}

function gatheringOf(
  game: GameStage,
  beats: readonly Instructions[],
  line: (index: number) => RunLine,
  layout: string,
  showsElsewhere: ShowsElsewhere | undefined,
): (index: number) => GatheredLine {
  const ui = game.module.ui;
  const opened = ui.autoShowingsAfter(line(0).after).includes(layout);
  const nodes = layoutStreams(game.program?.sparkle, showingName(layout)).map((node, index) => ({ node, at: { layout, index } }));
  const live = nodes.some(({ node }) => readsLiveProps(node));
  const last = beats.length - 1;
  const unfinished = (index: number) => index > 0 && index === last && pending(beats[index]!);
  const taken: boolean[][] = [];
  const takes = (index: number): boolean[] =>
    (taken[index] ??= nodes.map(
      (stream) =>
        !unfinished(index) &&
        line(index).open.includes(layout) &&
        (index === 0 || !restarts(line(index), layout)) &&
        takesLine(game, stream, line(index).routed),
    ));
  const readings: StreamReading[][] = [];
  const readNow = () => nodes.map(({ node, at }) => ui.streamSettings.readingOf(node, at));
  const read = (index: number): StreamReading[] =>
    (readings[index] ??= ui.scopes.forLine(beats[index]!, readNow));
  const pacing = <T extends { at: StreamAt; node: StreamNode }>(taking: T[], index: number, end: number): T[] => {
    if (!showsElsewhere) {
      return taking;
    }
    const shown = ui.scopes.forLine(beats[end]!, () => taking.filter(({ node }) => ui.scopes.shows(layout, node)));
    return shown.length > 0 || showsElsewhere(layout, index, end) ? shown : taking;
  };
  const joinsRun = (index: number): boolean => index <= last && takes(index).some(Boolean);
  const ends: number[] = [];
  const endOf = (index: number): number => {
    let end = index;
    while (ends[end] === undefined) {
      const beat = beats[end]!;
      const taking = nodes.filter((_, stream) => takes(end)[stream]);
      const paces = pacing(taking, end, end).map(({ at }) => read(end)[at.index]!);
      if (stopsAfter(beat) || waitsAfter(beat, paces) || !joinsRun(end + 1)) {
        ends[end] = end;
      } else {
        end += 1;
      }
    }
    end = ends[end]!;
    ends.fill(end, index, end);
    return end;
  };
  const written = live ? undefined : nodes.map(({ node }) => ({ settings: streamSettings(node), refused: [] }));
  const lines: GatheredLine[] = [];
  return (index) => {
    if (!lines[index]) {
      const end = written && !showsElsewhere ? index : endOf(index);
      const settled = written ?? read(end);
      const streams = nodes.map((stream, at) => ({ ...stream, opened, reads: beats[written ? index : end]!, ...settled[at]! }));
      const taking = streams.filter((_, at) => takes(index)[at]);
      lines[index] = { streams, taking, pacing: pacing(taking, index, end) };
    }
    return lines[index]!;
  };
}

const waitsAtLimit = (
  pacing: readonly StreamGathering[],
  positionOf: (gathering: StreamGathering) => number | undefined,
): boolean =>
  pacing.some((gathering) => {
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
  pacing: readonly StreamGathering[],
  limited: boolean,
): boolean =>
  stopsAfter(beat) || ((!opened || settings.replace === "run") && (limited || waitsAfter(beat, pacing)));

const restarts = ({ own, closed }: RunLine, layout: string): boolean =>
  closed.has(layout) ||
  own.some((event) => event.control === LayoutVerb.clear && event.name === showingName(layout));

function layoutsRead(game: GameStage, { after, closed }: RunLine): string[] {
  const opened = game.module.ui.showingsAfter(after);
  const { live } = layoutsWithStreams(game);
  return [...opened, ...[...closed].filter((layout) => live.includes(showingName(layout)) && !opened.includes(layout))];
}

function openingLanes(
  game: GameStage,
  first: Instructions,
  restarted: boolean,
  { streams, taking, pacing }: GatheredLine,
  firstCounted: boolean,
): { waits: boolean; opened: { key: string; lane: StreamLane; position: number }[] } {
  const reached = streams.map(({ at, settings }) =>
    restarted
      ? 1
      : Math.max(
          game.module.ui.streams.runLines(at.layout, at.index, settings.replace === "run") +
            (firstCounted ? 0 : 1),
          1,
        ),
  );
  const limited = waitsAtLimit(pacing, ({ at }) => reached[at.index]);
  const waits = limited || waitsAfter(first, pacing);
  const opened = streams.map((gathering, index) => {
    const position = reached[index]!;
    const ends = endsRun(first, gathering, pacing, limited) || (limited && position % RUN_LINE_LIMIT === 0);
    return {
      key: streamKey(gathering.at.layout, index),
      lane: {
        gathering,
        takes: taking.includes(gathering),
        paces: pacing.includes(gathering),
        ahead: [],
        aheadReads: [],
        follows: false,
        ends,
        waits,
      },
      position,
    };
  });
  return { waits, opened };
}

export function streamRun(
  game: GameStage,
  beats: readonly Instructions[],
  firstCounted = false,
): StreamRun {
  const [first, ...rest] = beats;
  const lanes = new Map<string, StreamLane>();
  if (!first || layoutsWithStreams(game).all.length === 0) {
    return { lanes, open: false };
  }
  const line = runLines(game, beats);
  const positions = new Map<string, number>();
  const waited = new Set<string>();
  const showsElsewhere = showsElsewhereIn(game, beats, line);
  const gatherings = new Map(
    line(0)
      .open.map((layout) => [layout, gatheringOf(game, beats, line, layout, showsElsewhere)] as const)
      .filter(([, gathered]) => gathered(0).taking.length > 0),
  );
  for (const [layout, gathered] of gatherings) {
    const { waits, opened } = openingLanes(game, first, restarts(line(0), layout), gathered(0), firstCounted);
    if (waits) {
      waited.add(layout);
    }
    for (const { key, lane, position } of opened) {
      lanes.set(key, lane);
      if (!lane.ends) {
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
    const { routed } = line(index + 1);
    for (const [layout, gathered] of gatherings) {
      if (!gathered(0).streams.some(({ at }) => positions.has(streamKey(layout, at.index)))) {
        continue;
      }
      const { streams, taking, pacing } = gathered(index + 1);
      const limited = waitsAtLimit(pacing, ({ at }) => {
        const position = positions.get(streamKey(layout, at.index));
        return position === undefined ? undefined : position + 1;
      });
      const turned = waited.has(layout);
      waited.delete(layout);
      if (limited || waitsAfter(beat, pacing)) {
        waited.add(layout);
      }
      for (const gathering of streams) {
        const key = streamKey(layout, gathering.at.index);
        const position = positions.get(key);
        if (position === undefined) {
          continue;
        }
        if (taking.length === 0 || (turned && gathering.settings.replace === "run")) {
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
        lane.aheadReads.push(gathering.reads);
        if (endsRun(beat, gathering, pacing, limited) || (position + 1) % RUN_LINE_LIMIT === 0) {
          positions.delete(key);
        } else {
          positions.set(key, position + 1);
        }
      }
    }
  }
  const open = positions.size > 0;
  if (open) {
    game.module.ui.scopes.readAhead(beats.at(-1)!, layoutsRead(game, line(beats.length - 1)));
  }
  return { lanes, open };
}

function pacingLanes(lanes: readonly StreamLane[]): readonly StreamLane[] {
  const pacing = lanes.filter((lane) => lane.paces);
  return pacing.length > 0 ? pacing : lanes.filter((lane) => lane.takes);
}

const advancesBy = (lanes: readonly StreamLane[], beat: Instructions): boolean =>
  lanes.length > 0 &&
  pacingLanes(lanes).every((lane) => lane.gathering.settings.advance === "auto") &&
  lanes.every((lane) => !lane.ends && lane.follows) &&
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
        : Math.max(...pacingLanes(lanes).map((lane) => lane.gathering.settings.pause)),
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
