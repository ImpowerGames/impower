import { uuid } from "@impower/sparkdown/src/compiler/syntax";
import type { Host } from "@impower/sparkdown/src/vm";
import type { GameContext } from "../types/GameContext";
import type { SystemConfiguration } from "../types/SystemConfiguration";
import { Clock } from "./Clock";
import type { Game } from "./Game";

export const createStoryHost = (
  game: Game<any>,
  { progress }: SystemConfiguration,
): Host => ({
  log: (_level, text, at, warnedBefore) => game.print(text, at, warnedBefore),
  unixTime: () => Date.now() / 1000,
  clock: () => performance.now() / 1000,
  localOffset: (unixTime) => -new Date(unixTime * 1000).getTimezoneOffset() * 60,
  toggleConsole: (open) => game.toggleConsole(open),
  progress: (at) => {
    game.noteProgress();
    progress?.(game, at);
  },
});

export const createGameContext = (
  game: Game<any>,
  options: SystemConfiguration,
  previewing: boolean | undefined,
): GameContext => ({
  system: {
    previewing,
    transitions: true,
    checkpoint: () => game.checkpoint(),
    uuid: () => uuid(),
    supports: (module: string) => game.supports(module),
    now: options.now ?? (() => 0),
    setTimeout:
      options.setTimeout ??
      (() => {
        throw new Error("setTimeout not configured");
      }),
    clearTimeout: options.clearTimeout,
    log: options.log,
    fetch: options.fetch,
    resolve: options.resolve,
    requestFrame: options.requestFrame,
    composeBeats: options.composeBeats,
  },
});

export const createGameClock = (
  system: GameContext["system"],
): Clock | undefined =>
  system.requestFrame
    ? new Clock(
        {
          get currentTime() {
            return system.now() / 1000;
          },
        },
        (callback: () => void) => system.requestFrame?.(callback) ?? 0,
      )
    : undefined;
