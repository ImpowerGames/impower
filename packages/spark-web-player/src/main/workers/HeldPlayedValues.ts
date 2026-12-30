import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import type { SetGameStartingValuesParams } from "@impower/spark-engine/src/game/core/classes/messages/SetGameStartingValuesMessage";
import type { SceneArrival } from "@impower/spark-engine/src/game/core/types/SceneArrival";
import {
  recordPlayedValues,
  type PlayedValues,
} from "@impower/sparkdown/src/program/playedValues";
import type { StartingValues } from "@impower/sparkdown/src/program/startingValueLiterals";
import type { PlayedValuesRecord } from "./messages/StopPlayMessage";

export interface PlayedValuesGame {
  gameOnDocuments: () => Game | undefined;
  give: (values: StartingValues, played: PlayedValues) => void;
}

export class HeldPlayedValues {
  protected _held?: PlayedValues;

  protected _values: StartingValues = {};

  protected _follows = true;

  protected _unreported?: PlayedValuesRecord;

  constructor(protected _worker: PlayedValuesGame) {}

  get kept(): boolean {
    return this._held !== undefined;
  }

  take({ values, played, followPlayed }: SetGameStartingValuesParams): void {
    this._values = values;
    this._held = played;
    this._follows = followPlayed !== false;
  }

  record(arrivals: ReadonlyMap<string, SceneArrival>): void {
    const held = this._held;
    if (!held || arrivals.size === 0) {
      return;
    }
    const game = this._worker.gameOnDocuments();
    if (!game) {
      this._unreported = { lost: true };
      return;
    }
    const run = game.playedValuesOf(arrivals);
    if (Object.keys(run).length === 0) {
      return;
    }
    this._unreported = { run };
    this._held = recordPlayedValues(held, run);
    if (this._follows && JSON.stringify(this._held) !== JSON.stringify(held)) {
      this._worker.give(this._values, this._held);
    }
  }

  report(): { playedValues?: PlayedValuesRecord } {
    const playedValues = this._unreported;
    this._unreported = undefined;
    return playedValues ? { playedValues } : {};
  }
}
