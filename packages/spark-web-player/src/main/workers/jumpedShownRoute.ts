import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import {
  TOP_LEVEL_START,
  type ProgramAddress,
  type SparkProgram,
} from "@impower/sparkdown/src/compiler/types";
import { programLocator } from "@impower/sparkdown/src/compiler/workspace";
import { DEFAULT_SEARCH_TIMEOUT } from "@impower/sparkdown/src/route";
import type { RouteSearchLog, RouteSearchOutcome } from "./RouteSearchLog";

export const jumpedShownRoute = (
  game: Game,
  entry: { program: SparkProgram; log: RouteSearchLog },
  outcome: RouteSearchOutcome,
  routeToLine: (point: { file: string; line: number }) => ProgramAddress | null | undefined,
): RouteSearchOutcome["shown"] => {
  if (outcome.jumpShows !== undefined) {
    return outcome.shown;
  }
  const to = outcome.address;
  const keep = (shown: RouteSearchOutcome["shown"], jumpShows: boolean) => {
    entry.log.record({ ...outcome, jumpShows, shown });
    return shown;
  };
  if (to === TOP_LEVEL_START || game.jumpShowsBeat(to)) {
    return keep(undefined, true);
  }
  const locator = programLocator(entry.program);
  const at = locator.locationOf(to);
  const scene = locator.sceneAt(to);
  if (!at) {
    return keep(undefined, false);
  }
  const tried = new Set<ProgramAddress>([to]);
  const deadline = performance.now() + DEFAULT_SEARCH_TIMEOUT;
  for (
    let line = at.startLine - 1;
    line >= 0 && performance.now() < deadline;
    line -= 1
  ) {
    const address = locator.addressAt(at.uri, line, { beat: "last" });
    if (address == null || tried.has(address)) {
      continue;
    }
    tried.add(address);
    const location = locator.locationOf(address);
    if (!location || location.startLine > line) {
      continue;
    }
    if (locator.sceneAt(address) !== scene) {
      break;
    }
    if (!game.jumpShowsBeat(address)) {
      continue;
    }
    const point = { file: at.uri, line };
    const reached = entry.log.outcomeFor(routeToLine(point));
    return keep(reached ? { point, outcome: reached } : undefined, false);
  }
  return keep(undefined, false);
};
