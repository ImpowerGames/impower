import { plainText } from "@impower/sparkdown/src/display/storyParts";
import type { PlayedValues } from "@impower/sparkdown/src/program/playedValues";
import { placeKey, type StartingValues } from "@impower/sparkdown/src/program/startingValueLiterals";
import { choicesOf } from "@impower/sparkdown/test/vmReads";
import type { Game } from "../../src/game/core/classes/Game";
import { GameEncounteredRuntimeErrorMessage } from "../../src/game/core/classes/messages/GameEncounteredRuntimeError";
import { ErrorType } from "../../src/game/core/enums/ErrorType";
import type { GameConfiguration } from "../../src/game/core/types/GameConfiguration";
import { gameUnderTest } from "./gameUnderTest";
import { compileSrc, URI } from "./startingValuesGame";

export const INTERROGATION = [
  "store trust = 0",
  "",
  "define character.INSPECTOR {",
  '  name = "Inspector"',
  "}",
  "",
  "scene start",
  "  INSPECTOR:",
  "    Sit down.",
  "  choose",
  "    * [Sit.]",
  "      trust += 2",
  "    * [Stay standing.]",
  "      trust -= 1",
  "  end",
  '  -> interrogation("nine")',
  "end",
  "",
  "scene interrogation(hour)",
  "  INSPECTOR:",
  "    Where were you at {hour}?",
  "  if trust > 0 then",
  "    INSPECTOR:",
  "      Take your time.",
  "  else",
  "    INSPECTOR:",
  "      Quickly.",
  "  end",
  "end",
];

export const MARKET = [
  "store gold = 0",
  "",
  "define character.GUIDE {",
  '  name = "Guide"',
  "}",
  "",
  "scene start",
  "  GUIDE:",
  "    Ready?",
  '  -> market("noon")',
  "end",
  "",
  "scene market(hour)",
  "  gold += 10",
  "  GUIDE:",
  "    Welcome at {hour}.",
  "  -> aside ->",
  "  GUIDE:",
  "    Back in the market with {gold}.",
  "end",
  "",
  "scene aside",
  "  gold += 100",
  "  GUIDE:",
  "    A word aside.",
  "  ->->",
  "end",
];

export const trackOf = (laps: number): string[] => [
  "store laps = 0",
  "",
  "define character.GUIDE {",
  '  name = "Guide"',
  "}",
  "",
  "scene start",
  "  GUIDE:",
  "    Ready?",
  "  -> track(1)",
  "end",
  "",
  "scene track(lap)",
  "  laps += 1",
  "  GUIDE:",
  "    Lap {lap}.",
  `  if lap < ${laps} then`,
  "    -> track(lap + 1)",
  "  end",
  "  GUIDE:",
  "    Done.",
  "end",
];

export const lineWith = (lines: readonly string[], text: string): number => {
  const at = lines.findIndex((line) => line.includes(text));
  if (at < 0) {
    throw new Error(`No line holds "${text}".`);
  }
  return at;
};

export const optionKey = (lines: readonly string[], text: string): string => placeKey(URI, lineWith(lines, text));

export interface RunOptions extends Pick<GameConfiguration, "recordsSceneArrivals" | "savesSceneEntries"> {
  readonly from?: string;
  readonly values?: StartingValues;
  readonly played?: PlayedValues;
}

export const gameOf = (lines: readonly string[], options: RunOptions = {}) => {
  const { compiler, program } = compileSrc(lines.join("\n"));
  const errors: string[] = [];
  const game = gameUnderTest({
    program,
    recordsSceneArrivals: options.recordsSceneArrivals ?? true,
    savesSceneEntries: options.savesSceneEntries ?? false,
    startingValues: options.values,
    playedValues: options.played,
    now: () => 0,
    setTimeout: ((handler: Function, _delay?: number, ...args: unknown[]) => {
      handler(...args);
      return 0;
    }) as never,
  } as ConstructorParameters<typeof Game>[0]);
  game.scriptLineText = (uri, line) => compiler.documents.get(uri)?.getLineText(line);
  game.connection.connectOutput((message) => {
    if (GameEncounteredRuntimeErrorMessage.type.isNotification(message) && message.params.type === ErrorType.Error) {
      errors.push(message.params.message);
    }
  });
  return { compiler, program, game, errors };
};

export const shownText = (game: Game): string =>
  Object.values(((game as any)._shownBeatOnScreen?.text ?? {}) as Record<string, { text?: string }[]>)
    .flat()
    .map((event) => event.text ?? "")
    .join("");

export const playing = (lines: readonly string[], options: RunOptions = {}) => {
  const made = gameOf(lines, options);
  const { game } = made;
  game.setStartFrom({ file: URI, line: lineWith(lines, options.from ?? "scene start") });
  game.simulate();
  if (game.simulation !== "success") {
    throw new Error(`The run did not start: ${game.simulation}.`);
  }
  game.start();
  const playTo = (text: string, choices: readonly string[] = []): void => {
    const waiting = [...choices];
    for (let beats = 0; beats < 5000 && !shownText(game).includes(text); beats += 1) {
      const menu = choicesOf(game.vm).map((choice) => plainText(choice.parts));
      if (menu.length === 0) {
        game.clickedToContinue();
        continue;
      }
      const wanted = waiting.shift();
      const index = menu.findIndex((option) => wanted !== undefined && option.includes(wanted));
      if (index < 0) {
        throw new Error(`The menu ${JSON.stringify(menu)} holds no "${wanted}".`);
      }
      game.chosePathToContinue(index);
    }
    if (!shownText(game).includes(text)) {
      throw new Error(`The run never showed "${text}", but stands on "${shownText(game)}".`);
    }
  };
  return { ...made, playTo };
};
