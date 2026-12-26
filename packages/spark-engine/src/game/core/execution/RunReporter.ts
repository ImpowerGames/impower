import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import type { Connection } from "../classes/Connection";
import { GameAutoAdvancedToContinueMessage } from "../classes/messages/GameAutoAdvancedToContinueMessage";
import { GameAwaitingInteractionMessage } from "../classes/messages/GameAwaitingInteractionMessage";
import { GameChosePathToContinueMessage } from "../classes/messages/GameChosePathToContinueMessage";
import { GameClickedToContinueMessage } from "../classes/messages/GameClickedToContinueMessage";
import { GameEncounteredRuntimeErrorMessage } from "../classes/messages/GameEncounteredRuntimeError";
import {
  GameExecutedMessage,
  type GameExecutedParams,
} from "../classes/messages/GameExecutedMessage";
import { GameFinishedMessage } from "../classes/messages/GameFinishedMessage";
import { GameHitBreakpointMessage } from "../classes/messages/GameHitBreakpointMessage";
import { GamePlayedBeatMessage } from "../classes/messages/GamePlayedBeatMessage";
import { GamePreviewedMessage } from "../classes/messages/GamePreviewedMessage";
import { GamePrintedMessage } from "../classes/messages/GamePrintedMessage";
import { GameShownBeatMessage } from "../classes/messages/GameShownBeatMessage";
import { GameStartedMessage } from "../classes/messages/GameStartedMessage";
import { GameSteppedMessage } from "../classes/messages/GameSteppedMessage";
import { GameToggledConsoleMessage } from "../classes/messages/GameToggledConsoleMessage";
import { ErrorType } from "../enums/ErrorType";
import type { ProgramView } from "../program/ProgramView";
import type { RoutePlanner } from "../route/RoutePlanner";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { ExecutedLines } from "../types/ExecutedLines";
import type { GameEnding } from "../types/GameEnding";
import type { GameState } from "../types/GameState";
import type { ScriptLocation } from "../types/ScriptLocation";
import { lineRanges } from "../utils/executedLineRanges";
import type { BeatPresenter } from "./BeatPresenter";
import type { RunHistoryController } from "./RunHistoryController";
import type { StoryRunner } from "./StoryRunner";

export interface ReporterHost {
  readonly connection: Pick<Connection, "emit">;
  readonly state: GameState;
  readonly restarted: boolean;
  readonly reportsExecutedLines: boolean;
}

export interface ReporterParts {
  readonly view: ProgramView;
  readonly runner: Pick<
    StoryRunner,
    "awaitInteraction" | "executingLocation" | "runtimeState" | "stepping"
  >;
  readonly beats: Pick<BeatPresenter, "noteError" | "recordsRun" | "stopAt">;
  readonly planner: Pick<
    RoutePlanner,
    | "consoleOpen"
    | "noteError"
    | "previewRoute"
    | "replaying"
    | "simulateFlow"
    | "simulation"
    | "simulationFailure"
    | "startAddress"
  >;
  readonly history: Pick<RunHistoryController, "history" | "run">;
}

export interface MadeChoice {
  checkpoint: number;
  text: string;
}

const textlessMessage = (type: ErrorType): string =>
  type === ErrorType.Error
    ? "The script raised an error with no text."
    : "The script raised a warning with no text.";

class ExecutedLineSet {
  protected readonly _lines = new Map<string, Set<number>>();

  protected readonly _last = new Map<string, number>();

  add(uri: string, line: number): void {
    let lines = this._lines.get(uri);
    if (!lines) {
      lines = new Set();
      this._lines.set(uri, lines);
    }
    if (!lines.has(line)) {
      lines.add(line);
      this._last.set(uri, line);
    }
  }

  byScript(): Record<string, ExecutedLines> {
    const scripts: Record<string, ExecutedLines> = {};
    for (const [uri, lines] of this._lines) {
      scripts[uri] = { ranges: lineRanges(lines), last: this._last.get(uri)! };
    }
    return scripts;
  }
}

export class RunReporter {
  protected readonly _parts: ReporterParts;

  protected readonly _host: ReporterHost;

  protected _runtimeErrorsReported = 0;
  get runtimeErrorsReported(): number {
    return this._runtimeErrorsReported;
  }

  constructor(parts: ReporterParts, host: ReporterHost) {
    this._parts = parts;
    this._host = host;
  }

  protected get executingLocation(): DocumentLocation {
    const { view, runner } = this._parts;
    return view.documentLocation(runner.executingLocation);
  }

  started(): void {
    this._host.connection.emit(GameStartedMessage.type.notification({}));
    const { simulation, consoleOpen } = this._parts.planner;
    if (simulation === "success" && consoleOpen !== undefined) {
      this.toggledConsole(consoleOpen);
    }
  }

  finished(ending: GameEnding): void {
    this._host.connection.emit(GameFinishedMessage.type.notification(ending));
  }

  shownBeat(finished: boolean): void {
    this._host.connection.emit(
      GameShownBeatMessage.type.notification({ finished }),
    );
  }

  playedBeat(playId: number): void {
    this._host.connection.emit(
      GamePlayedBeatMessage.type.notification({ playId }),
    );
  }

  previewed(address: ProgramAddress): void {
    const { view } = this._parts;
    this._host.connection.emit(
      GamePreviewedMessage.type.notification({
        location: view.documentLocation(view.scriptLocationOf(address)),
        address,
      }),
    );
  }

  hitBreakpoint(): void {
    const beat = this._parts.beats.stopAt("breakpoint");
    this._parts.history.run.markHeld();
    this._host.connection.emit(
      GameHitBreakpointMessage.type.notification({
        location: this.executingLocation,
        beat,
      }),
    );
  }

  stepped(): void {
    const beat = this._parts.beats.stopAt("step");
    this._host.connection.emit(
      GameSteppedMessage.type.notification({
        location: this.executingLocation,
        beat,
        history: this._parts.history.history,
      }),
    );
  }

  awaitingInteraction(choices: boolean): void {
    const { view, runner } = this._parts;
    this._host.connection.emit(
      GameAwaitingInteractionMessage.type.notification({
        location: view.documentLocation(runner.awaitInteraction()),
        choices,
      }),
    );
  }

  autoAdvancedToContinue(): void {
    this._host.connection.emit(
      GameAutoAdvancedToContinueMessage.type.notification({
        location: this.executingLocation,
      }),
    );
  }

  clickedToContinue(): void {
    this._host.connection.emit(
      GameClickedToContinueMessage.type.notification({
        location: this.executingLocation,
      }),
    );
  }

  chosePathToContinue(
    option: DocumentLocation | null,
    made: MadeChoice | null,
  ): void {
    this._host.connection.emit(
      GameChosePathToContinueMessage.type.notification({
        location: this.executingLocation,
        ...(option ? { option } : {}),
        ...(made ?? {}),
      }),
    );
  }

  printed(message: string, at: ProgramAddress | null): void {
    const { view, runner, beats } = this._parts;
    if (beats.recordsRun()) {
      this._host.connection.emit(
        GamePrintedMessage.type.notification({
          message,
          location: view.documentLocation(
            view.scriptLocationOf(at) ?? runner.executingLocation,
          ),
        }),
      );
    }
  }

  toggledConsole(open: boolean): void {
    const { beats, planner } = this._parts;
    if (planner.replaying) {
      planner.consoleOpen = open;
    } else if (beats.recordsRun()) {
      this._host.connection.emit(
        GameToggledConsoleMessage.type.notification({ open }),
      );
    }
  }

  executed(params: GameExecutedParams = this.executedParams()): void {
    const { beats, history } = this._parts;
    const beat = history.run.current;
    if (
      beat &&
      !beat.executed &&
      !history.run.behindLatest &&
      beats.recordsRun()
    ) {
      beat.executed = params;
    }
    this._host.connection.emit(GameExecutedMessage.type.notification(params));
  }

  executedParams(): GameExecutedParams {
    const { view, runner, planner, history } = this._parts;
    const detailed = this._host.reportsExecutedLines;
    const { first, last, lastAddress, lines } = this.executedLines(detailed);
    const failed = planner.simulation === "fail";
    return {
      simulateFlow: planner.simulateFlow,
      simulateLocation:
        failed && planner.simulateFlow != null
          ? (view.flowDocumentLocationOf(planner.simulateFlow) ?? undefined)
          : undefined,
      startLocation:
        failed && planner.startAddress != null
          ? (view.documentLocationOf(planner.startAddress) ?? undefined)
          : undefined,
      executedLines: detailed ? lines.byScript() : undefined,
      firstLocation: first ? view.documentLocation(first) : undefined,
      lastLocation: last ? view.documentLocation(last) : undefined,
      lastExecutedAddress: detailed ? lastAddress : undefined,
      conditions: detailed
        ? [...runner.runtimeState.conditionsEncountered]
        : [],
      choices: [...runner.runtimeState.choicesEncountered],
      state: this._host.state,
      restarted: this._host.restarted,
      simulation: planner.simulation,
      simulationFailure: failed ? planner.simulationFailure : undefined,
      route: planner.previewRoute,
      history: history.history,
    };
  }

  protected executedLines(detailed: boolean) {
    const { view, runner } = this._parts;
    let first: ScriptLocation | undefined;
    let last: ScriptLocation | undefined;
    let lastAddress: ProgramAddress | undefined;
    const lines = new ExecutedLineSet();
    const root = view.root;
    const executed = runner.runtimeState.pathsExecutedThisFrame;
    const untakenOption = (uri: string, line: number) => {
      const entries = root.optionEntriesOn(uri, line);
      return !!entries && !entries.some((entry) => executed.has(entry));
    };
    for (const address of executed) {
      if (typeof address !== "number") {
        continue;
      }
      lastAddress = address;
      const location = view.scriptLocationOf(address);
      if (!location) {
        continue;
      }
      first ??= location;
      last = location;
      if (!detailed) {
        continue;
      }
      const uri = view.scriptUri(location[0]);
      for (let line = location[1]; line <= location[3]; line++) {
        if (!untakenOption(uri, line)) {
          lines.add(uri, line);
        }
      }
    }
    return { first, last, lastAddress, lines };
  }

  error(
    raised: string,
    type: ErrorType,
    location: ScriptLocation | null = this._parts.runner.executingLocation,
    endsStory = true,
  ): void {
    const { view, runner, beats, planner } = this._parts;
    const message = raised.trim() ? raised : textlessMessage(type);
    if (type === ErrorType.Error) {
      this._runtimeErrorsReported += 1;
    }
    const documentLocation = view.documentLocation(location);
    if (planner.replaying) {
      planner.noteError(message, type, documentLocation);
      return;
    }
    this._host.connection.emit(
      GameEncounteredRuntimeErrorMessage.type.notification({
        message,
        type,
        location: documentLocation,
        state: this._host.state,
      }),
    );
    if (type === ErrorType.Error && endsStory) {
      beats.noteError(message, documentLocation, runner.stepping);
    }
  }
}
