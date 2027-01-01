import type { StreamNode } from "@impower/sparkdown/src/compiler/types";
import { samePath } from "../../../modules/ui/navigation/layoutPaths";
import type { OpenLayout } from "../../../modules/ui/state/UIStateStore";
import { streamKey, writesWords, type StreamAt } from "../../../modules/ui/utils/streamTemplate";
import type { LayoutInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import type { StreamReading } from "./streamRuns";
import { layoutEvents, routeLine, type GameStage } from "./textLayouts";

export interface RunLine {
  program: GameStage["program"];
  prior: readonly LayoutInstruction[];
  after: readonly LayoutInstruction[];
  before: readonly OpenLayout[];
  stands: readonly OpenLayout[];
  routed: Instructions;
  own: readonly LayoutInstruction[];
  open: readonly string[];
  closed: ReadonlySet<string>;
  takes: Map<string, boolean>;
  readings: Map<string, StreamReading[]>;
}

const keptLines = new WeakMap<object, RunLine>();

const NO_EVENTS: readonly LayoutInstruction[] = [];

const sameOpen = (a: readonly OpenLayout[], b: readonly OpenLayout[]): boolean =>
  a === b ||
  (a.length === b.length &&
    a.every(({ path, auto }, index) => Boolean(auto) === Boolean(b[index]!.auto) && samePath(path, b[index]!.path)));

const eventsAfter = (
  prior: readonly LayoutInstruction[],
  own: readonly LayoutInstruction[],
): readonly LayoutInstruction[] => (own.length > 0 ? [...prior, ...own] : prior);

const showsWords = (game: GameStage, routed: Instructions): boolean =>
  writesWords(routed.text, game.context?.config?.["interpreter"]?.fallbacks?.text_cue);

function routeAhead(
  game: GameStage,
  beat: Instructions,
  before: readonly OpenLayout[],
  prior: readonly LayoutInstruction[],
): RunLine {
  const { ui } = game.module;
  const routed = ui.scopes.forLine(beat, () => routeLine(game, beat, prior));
  ui.scopes.sameLine(routed, beat);
  const own = layoutEvents(routed);
  const after = eventsAfter(prior, own);
  return {
    program: game.program,
    prior,
    after,
    before,
    stands: own.length > 0 ? ui.openLayoutsAfter(after) : before,
    routed,
    own,
    open: showsWords(game, routed) ? ui.lineShowingsAfter(after) : [],
    closed: ui.showingsClosedBy(own, prior),
    takes: new Map(),
    readings: new Map(),
  };
}

function routedLine(
  game: GameStage,
  beat: Instructions,
  before: readonly OpenLayout[],
  prior: readonly LayoutInstruction[],
): RunLine {
  const settled = game.module.ui.scopes.settledReads(beat);
  const kept = settled && keptLines.get(settled);
  if (kept && kept.program === game.program && sameOpen(kept.before, before)) {
    return kept.prior === prior ? kept : { ...kept, prior, after: eventsAfter(prior, kept.own) };
  }
  const line = routeAhead(game, beat, before, prior);
  if (settled) {
    keptLines.set(settled, line);
  }
  return line;
}

export function runLines(game: GameStage, beats: readonly Instructions[]): (index: number) => RunLine {
  const lines: RunLine[] = [];
  return (index) => {
    for (let at = lines.length; at <= index; at += 1) {
      const last = lines[at - 1];
      const prior = last?.after ?? NO_EVENTS;
      const before = last?.stands ?? game.module.ui.openLayoutsAfter(prior);
      const route = at < beats.length - 1 ? routedLine : routeAhead;
      lines.push(route(game, beats[at]!, before, prior));
    }
    return lines[index]!;
  };
}

export function lineTakes(
  game: GameStage,
  { node, at }: { node: StreamNode; at: StreamAt },
  { routed, takes }: RunLine,
): boolean {
  const key = streamKey(at.layout, at.index);
  const known = takes.get(key);
  if (known !== undefined) {
    return known;
  }
  const { scopes, streams } = game.module.ui;
  const taken = scopes.forLine(routed, () => streams.templateFor(node, routed, at) >= 0);
  takes.set(key, taken);
  return taken;
}
