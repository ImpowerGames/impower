import type { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import {
  ChangeRoutePinsMessage,
  type ChangeRoutePinsResult,
} from "@impower/spark-editor-protocol/src/protocols/preview/ChangeRoutePinsMessage";
import {
  SetRoutePinsMessage,
  type SetRoutePinsParams,
} from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";
import type { RunMeeting } from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import { LastRunMessage } from "../main/workers/messages/LastRunMessage";
import type { StopPlayResult } from "../main/workers/messages/StopPlayMessage";
import { reportUnlessRestarted } from "../utils/reportUnlessRestarted";
import { followsPlayed, sameRouteChoices, steersAlike } from "./routeChoices";
import {
  changedPins,
  LAST_RUN_CHANGED,
  lastRunChange,
  PIN_NOT_SAVED,
  PLAYED_NOT_SAVED,
  RUN_NOT_KEPT,
  type RoutePinChange,
  type RouteViewState,
} from "./routeView";

export interface RouteChoicesHost {
  requestHost<M extends string, P, R>(
    type: MessageProtocolRequestType<M, P, R>,
    params: P,
  ): Promise<R>;
  askWorker<M extends string, P, R>(
    type: MessageProtocolRequestType<M, P, R>,
    params: P,
  ): Promise<R | undefined>;
  show(state: Partial<RouteViewState>): void;
  previewAgain(): Promise<void>;
}

interface PendingChange {
  change: RoutePinChange;
  fromRun?: boolean;
}

const changedChoices = (
  choices: SetRoutePinsParams,
  change: RoutePinChange,
): SetRoutePinsParams => ({
  ...choices,
  pins: changedPins(choices.pins, change),
  ...(choices.played
    ? { played: changedPins(choices.played, change.played ?? {}) }
    : {}),
});

export class RouteChoicesController {
  protected _saved: SetRoutePinsParams = { pins: [] };
  protected _told: SetRoutePinsParams = { pins: [] };
  protected _pending: PendingChange[] = [];

  constructor(protected _host: RouteChoicesHost) {}

  get told(): SetRoutePinsParams {
    return this._told;
  }

  async take(choices: SetRoutePinsParams): Promise<boolean> {
    this._saved = choices;
    this.show();
    const next = this._pending
      .filter((pending) => pending.fromRun)
      .reduce((held, { change }) => changedChoices(held, change), choices);
    const told = this._told;
    if (sameRouteChoices(told, next)) {
      return false;
    }
    if (!(await this.tell(next)) || steersAlike(told, next)) {
      return false;
    }
    await this._host.previewAgain();
    return true;
  }

  change = async (change: RoutePinChange): Promise<void> => {
    await this.save({ change });
  };

  async runEnded({
    choices,
    played: record,
  }: Pick<StopPlayResult, "choices" | "played">): Promise<void> {
    if (choices === undefined && !record) {
      return;
    }
    if (record && "change" in record && this._saved.played) {
      const change = { played: record.change };
      await Promise.all([
        this.tell(changedChoices(this._told, change)),
        this.save({ change, fromRun: true }),
      ]);
      return;
    }
    const lost = record && "lost" in record && followsPlayed(this._saved);
    this.show({ pinNote: lost ? RUN_NOT_KEPT : undefined });
  }

  pinLastRun = async (): Promise<void> => {
    let run: RunMeeting[] | null = null;
    try {
      run =
        (await this._host.askWorker(LastRunMessage.type, {}))?.run ?? null;
    } catch (e) {
      reportUnlessRestarted(e);
    }
    if (!run) {
      this.show({ lastRun: undefined, pinNote: LAST_RUN_CHANGED });
      return;
    }
    const change = lastRunChange(this.shown().pins, run);
    if (change) {
      await this.change(change);
    }
  };

  protected async tell(choices: SetRoutePinsParams): Promise<boolean> {
    this._told = choices;
    try {
      const answer = await this._host.askWorker(
        SetRoutePinsMessage.type,
        choices,
      );
      return answer !== undefined;
    } catch (e) {
      reportUnlessRestarted(e);
      return false;
    }
  }

  protected async save(pending: PendingChange): Promise<void> {
    const { change, fromRun } = pending;
    this._pending = [...this._pending, pending];
    this.show({ pinNote: undefined });
    let answer: ChangeRoutePinsResult | undefined;
    try {
      answer = await this._host.requestHost(ChangeRoutePinsMessage.type, change);
    } catch {
      answer = undefined;
    }
    this._pending = this._pending.filter((other) => other !== pending);
    if (answer) {
      await this.take({ ...this._saved, ...answer });
      return;
    }
    if (fromRun) {
      this._saved = changedChoices(this._saved, change);
    }
    this.show({ pinNote: this.unsavedNote(change) });
  }

  protected unsavedNote(change: RoutePinChange): string | undefined {
    if (!change.played) {
      return PIN_NOT_SAVED;
    }
    return followsPlayed(this._saved) ? PLAYED_NOT_SAVED : undefined;
  }

  protected shown(): SetRoutePinsParams {
    return this._pending.reduce(
      (held, { change }) => changedChoices(held, change),
      this._saved,
    );
  }

  protected show(state: Partial<RouteViewState> = {}): void {
    const { pins, played } = this.shown();
    this._host.show({
      pins,
      played: followsPlayed(this._saved) ? played : undefined,
      ...state,
    });
  }
}
