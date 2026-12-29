import type {
  SetRoutePinsParams,
  SetRoutePinsResult,
} from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import type {
  RunMeeting,
  RunMenu,
} from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import type { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { isRunnableProgram } from "@impower/sparkdown/src/compiler/workspace";
import { followedChoices, steersAlike } from "../../route/routeChoices";
import { changedPins, lastRunChange } from "../../route/routeView";
import type { PlayedRecord } from "./messages/StopPlayMessage";

export interface RouteChoicesGame {
  compiler: SparkdownCompiler;
  game: () => Game | undefined;
  latestCompile: () => SparkProgram | undefined;
  update: (program: SparkProgram) => void;
  replan: () => void;
}

export class HeldRouteChoices {
  protected _held: SetRoutePinsParams = { pins: [] };

  protected _followed = followedChoices(this._held);

  protected _unreported?: PlayedRecord;

  constructor(protected _worker: RouteChoicesGame) {}

  set(choices: SetRoutePinsParams): SetRoutePinsResult {
    if (steersAlike(choices, this._held)) {
      this._held = { ...choices, pins: this._held.pins };
      return {};
    }
    this._held = choices;
    this._followed = followedChoices(choices);
    this.give(this._worker.game());
    this._worker.replan();
    return {};
  }

  give(game: Game | undefined): void {
    game?.setRoutePins(this._held.pins);
    game?.setPlayedChoices(this._followed);
  }

  meetingsOf(run: RunMenu[]): RunMeeting[] | null {
    return run.length > 0
      ? (this._worker.game()?.runMeetings(run) ?? null)
      : null;
  }

  record(run: RunMenu[]): void {
    this._unreported = this.recordOf(run) ?? this._unreported;
  }

  report(): { played?: PlayedRecord } {
    const played = this._unreported;
    this._unreported = undefined;
    return played ? { played } : {};
  }

  protected recordOf(run: RunMenu[]): PlayedRecord | undefined {
    const played = this._held.played;
    if (!played || run.length === 0) {
      return undefined;
    }
    const game = this.gameOnDocuments();
    game?.setPlayedChoices(played);
    const meetings = game?.playedMeetings(run);
    this.give(game);
    if (!meetings) {
      return { lost: true };
    }
    const change = lastRunChange(played, meetings);
    if (!change) {
      return undefined;
    }
    this.set({ ...this._held, played: changedPins(played, change) });
    return { change };
  }

  protected gameOnDocuments(): Game | undefined {
    const { compiler, latestCompile } = this._worker;
    const program = this._worker.game()?.program;
    if (program && !this.matchesDocuments(program)) {
      compiler.compile({
        textDocument: { uri: (latestCompile() ?? program).uri },
      });
      const latest = latestCompile();
      if (
        latest &&
        isRunnableProgram(latest) &&
        this.matchesDocuments(latest)
      ) {
        this._worker.update(latest);
      }
    }
    const game = this._worker.game();
    return game && this.matchesDocuments(game.program) ? game : undefined;
  }

  protected matchesDocuments(program: SparkProgram): boolean {
    return Object.entries(program.scripts).every(
      ([uri, version]) =>
        this._worker.compiler.documents.get(uri)?.version === version,
    );
  }
}
