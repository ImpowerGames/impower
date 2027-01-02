import { ownEntry } from "../utils/ownEntry";
import type { Choice } from "@impower/sparkdown/src/vm";
import type { AssetModule } from "../../modules/assets/classes/AssetModule";
import type { AudioModule } from "../../modules/audio/classes/AudioModule";
import type { InterpreterModule } from "../../modules/interpreter/classes/InterpreterModule";
import type { UIModule, UIState } from "../../modules/ui/classes/UIModule";
import { CheckpointStore, type CheckpointHost } from "../classes/CheckpointStore";
import type { Connection } from "../classes/Connection";
import { GameRolledMessage } from "../classes/messages/GameRolledMessage";
import { RunRecord, type RunBeat } from "../classes/RunRecord";
import {
  HISTORY_REASONS,
  type HistoryReason,
} from "../constants/HISTORY_REASONS";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { Instructions } from "../types/Instructions";
import type { RunMenu } from "../types/PreviewRoute";
import type { RecursiveReadonly } from "../types/RecursiveReadonly";
import type { SceneArrival } from "../types/SceneArrival";
import type {
  GameHistory,
  RollResult,
  RollTarget,
  SettledBeat,
} from "../types/RunHistory";

const CHECKPOINT_BYTE_BUDGET = 64 * 1024 * 1024;

const CHECKPOINT_BASE_INTERVAL = 50;

export interface RollHost {
  readonly destroyed: boolean;
  readonly ended: boolean;
  readonly whenDestroyed: Promise<void>;
  readonly connection: Pick<Connection, "beginEpoch" | "emit">;
  readonly ui: Pick<
    UIModule,
    | "attributes"
    | "clearChoices"
    | "closeShowings"
    | "heldTextElements"
    | "image"
    | "joinPassing"
    | "onRestore"
    | "scopes"
    | "setMotion"
    | "showingsAfter"
    | "state"
    | "style"
    | "text"
    | "textElements"
    | "unobserve"
  >;
  readonly audio: Pick<
    AudioModule,
    "loopsPlaying" | "restartPending" | "settleLoops"
  >;
  readonly assets: Pick<AssetModule, "onRestore">;
  readonly interpreter: Pick<InterpreterModule, "plainText">;
  stoppedDepth(): number;
  restoreCheckpoint(index: number): boolean;
  rerunToMenu(): readonly Choice[];
  leaveShownBeat(): void;
  standOnRestored(): DocumentLocation | null;
  showRestored(shown: Instructions): void;
}

interface Stage {
  text: string[];
  image: string[];
  pictureCleared: string[];
  style: Map<string, string[]>;
  attributes: Map<string, string[]>;
  layout: string[];
}

const stageOf = (state: RecursiveReadonly<UIState>, showings: string[]): Stage => ({
  text: Object.keys(state.text ?? {}),
  image: Object.keys(state.image ?? {}),
  pictureCleared: [...(state.pictureCleared ?? [])],
  style: new Map(
    Object.entries(state.style ?? {}).map(([target, set]) => [
      target,
      Object.keys(set ?? {}),
    ]),
  ),
  attributes: new Map(
    Object.entries(state.attributes ?? {}).map(([target, set]) => [
      target,
      Object.keys(set ?? {}),
    ]),
  ),
  layout: showings,
});

const unsetKeys = (
  keys: string[],
  kept: Readonly<Record<string, string | null>> | undefined,
): Record<string, null> | null => {
  const unset = keys.filter((key) => ownEntry(kept, key) == null);
  return unset.length > 0
    ? Object.fromEntries(unset.map((key) => [key, null]))
    : null;
};

export class RunHistoryController<Mark = unknown, Route = unknown> {
  protected readonly _host: RollHost;

  protected readonly _checkpoints: CheckpointStore<Mark, Route>;
  get checkpoints(): CheckpointStore<Mark, Route> {
    return this._checkpoints;
  }

  protected readonly _checkpointByteBudget: number;

  protected readonly _run = new RunRecord();
  get run(): RunRecord {
    return this._run;
  }

  protected _playedMenus: RunMenu[] = [];
  get playedMenus(): readonly RunMenu[] {
    return this._playedMenus;
  }

  protected _sceneArrivals: ReadonlyMap<string, SceneArrival> = new Map();
  get sceneArrivals(): ReadonlyMap<string, SceneArrival> {
    return this._sceneArrivals;
  }

  protected _startArrivals: ReadonlyMap<string, SceneArrival> = new Map();

  protected _rolls = 0;

  protected _rollsDrawing = 0;

  protected _shownChoices: string[] = [];

  constructor(
    checkpointHost: CheckpointHost,
    host: RollHost,
    options?: { baseInterval?: number; byteBudget?: number },
  ) {
    this._host = host;
    this._checkpoints = new CheckpointStore(checkpointHost, {
      baseInterval: options?.baseInterval ?? CHECKPOINT_BASE_INTERVAL,
    });
    this._checkpointByteBudget = options?.byteBudget ?? CHECKPOINT_BYTE_BUDGET;
  }

  beginRun(): void {
    this._run.clear();
    this._playedMenus = [];
    this._sceneArrivals = this._startArrivals;
    this.forgetStartArrivals();
  }

  noteStartArrival(scene: string, arrival: SceneArrival): void {
    this._startArrivals = new Map(this._startArrivals).set(scene, arrival);
  }

  forgetStartArrivals(): void {
    this._startArrivals = new Map();
  }

  notePlayedMenu(menu: RunMenu): void {
    this._playedMenus.push(menu);
  }

  noteArrival(scene: string, arrival: SceneArrival): void {
    this._sceneArrivals = new Map(this._sceneArrivals).set(scene, arrival);
  }

  recordBeat(shown: Instructions): void {
    const checkpoint = this._checkpoints.length - 1;
    this._run.record({ checkpoint, shown, menus: this._playedMenus.length, arrivals: this._sceneArrivals });
    this._checkpoints.charge(checkpoint, JSON.stringify(shown).length * 2);
    const folded = this._checkpoints.fold(
      this._checkpointByteBudget,
      this._run.first!.checkpoint,
    );
    if (folded.length > 0) {
      this._run.drop(new Set(folded));
    }
  }

  forkRun(): boolean {
    const beat = this._run.current;
    if (!beat) {
      return false;
    }
    this._run.truncateAfterCurrent();
    this._checkpoints.truncate(beat.checkpoint + 1);
    this.returnTo(beat);
    return true;
  }

  protected returnTo(beat: RunBeat): void {
    this._playedMenus.length = beat.menus;
    this._sceneArrivals = beat.arrivals;
  }

  get history(): GameHistory {
    const run = this._run;
    const canRollBack = run.canRollBack;
    const canRollForward = run.canRollForward;
    const behindLatest = run.behindLatest;
    const canStepOut = this._host.stoppedDepth() > 1;
    return {
      canRollBack,
      canRollForward,
      behindLatest,
      canStepOut,
      rollBackRefusal: canRollBack ? null : HISTORY_REASONS.rollBack,
      rollForwardRefusal: canRollForward ? null : HISTORY_REASONS.rollForward,
      skipForwardRefusal: this.skipForwardRefusal,
      stepRefusal: behindLatest ? HISTORY_REASONS.step : null,
      stepOutRefusal: canStepOut ? null : HISTORY_REASONS.stepOut,
      heldChoices: run.heldChoices,
    };
  }

  get skipForwardRefusal(): HistoryReason | null {
    const run = this._run;
    if (run.canRollForward) {
      return null;
    }
    if (this._host.ended) {
      return HISTORY_REASONS.skipEnded;
    }
    if (!run.current) {
      return HISTORY_REASONS.rollForward;
    }
    return run.current.shown.choices?.length
      ? HISTORY_REASONS.skipChoice
      : null;
  }

  noteShownChoices(instructions: Instructions | null): void {
    this._shownChoices = [...(instructions?.choices ?? [])];
  }

  forgetShownChoices(): void {
    this._shownChoices = [];
  }

  clearChoices(reason: "leave choices" | "rollback cleanup"): void {
    const ui = this._host.ui;
    const targets = this._shownChoices;
    this._shownChoices = [];
    for (const target of targets) {
      ui.unobserve("click", target);
    }
    ui.clearChoices(reason, targets);
  }

  supersedeRolls(): void {
    if (this._rollsDrawing > 0) {
      this._host.connection.beginEpoch();
      this._host.audio.restartPending();
    }
    this._rolls += 1;
  }

  async rollBack(to: RollTarget, choice?: number): Promise<RollResult> {
    if (choice != null) {
      const target = this._run.backToChoice(choice);
      return target === null
        ? {
            moved: false,
            reason: HISTORY_REASONS.choiceGone,
            history: this.history,
          }
        : this.rollTo(target);
    }
    const target = this._run.backFrom(to);
    return target === null
      ? { moved: false, reason: HISTORY_REASONS.rollBack, history: this.history }
      : this.rollTo(target);
  }

  async rollForward(to: RollTarget): Promise<RollResult> {
    const target = this._run.forwardFrom(to);
    return target === null
      ? {
          moved: false,
          reason: HISTORY_REASONS.rollForward,
          history: this.history,
        }
      : this.rollTo(target);
  }

  protected async rollTo(target: number): Promise<RollResult> {
    const host = this._host;
    const { ui, audio } = host;
    const beat = this._run.beats[target]!;
    const before = audio.loopsPlaying();
    const stage = stageOf(ui.state, ui.showingsAfter([]));
    if (!host.restoreCheckpoint(beat.checkpoint)) {
      throw new Error("This beat can no longer be restored.");
    }
    this.returnTo(this._run.beats.at(-1)!);
    const shown = ui.scopes.due(beat.shown);
    const menu = shown.choices?.length ? host.rerunToMenu() : [];
    ui.joinPassing(false);
    host.connection.beginEpoch();
    const roll = ++this._rolls;
    host.leaveShownBeat();
    ui.setMotion(false);
    this.clearChoices("rollback cleanup");
    this._run.moveTo(target);
    const location = host.standOnRestored();
    const { loops, stoppedLoops } = audio.settleLoops(before);
    const restored: SettledBeat = {
      beat: target,
      location,
      choices: menu.map((c) => host.interpreter.plainText(c.parts)),
      chosen: beat.chosen ?? null,
      textRevealed: true,
      transitionsEnded: true,
      oneShotsSilent: true,
      timersRestarted: true,
      loops,
      stoppedLoops,
    };
    this._rollsDrawing += 1;
    try {
      await Promise.race([
        Promise.all([
          ...this.clearStageBeyond(stage),
          ui.onRestore(),
          host.assets.onRestore(),
        ]),
        host.whenDestroyed,
      ]);
    } finally {
      this._rollsDrawing -= 1;
    }
    const history = this.history;
    if (roll !== this._rolls || host.destroyed) {
      return { moved: false, superseded: true, history };
    }
    this.noteShownChoices(shown);
    host.showRestored(shown);
    host.connection.emit(
      GameRolledMessage.type.notification({
        restored,
        history,
        executed: beat.executed && { ...beat.executed, history },
      }),
    );
    return { moved: true, restored, history };
  }

  protected clearStageBeyond(stage: Stage): Promise<void>[] {
    const ui = this._host.ui;
    const now = ui.state;
    const saved = ui.heldTextElements();
    const cleared: Promise<void>[] = [
      ui.text.change(
        "rollback cleanup",
        stage.text.filter((target) => {
          const elements = ui.textElements(target);
          return elements.length === 0 || !elements.every((el) => saved.has(el));
        }),
      ),
    ];
    for (const target of stage.image) {
      cleared.push(ownEntry(now.image, target) ? ui.image.clearFilled(target, stage.pictureCleared) : ui.image.clear(target));
    }
    for (const [target, keys] of stage.style) {
      const unset = unsetKeys(keys, ownEntry(now.style, target));
      if (unset) {
        cleared.push(ui.style.applyChanges(target, unset));
      }
    }
    for (const [target, keys] of stage.attributes) {
      const unset = unsetKeys(keys, ownEntry(now.attributes, target));
      if (unset) {
        cleared.push(ui.attributes.applyChanges(target, unset));
      }
    }
    const open = ui.showingsAfter([]);
    cleared.push(ui.closeShowings(stage.layout.filter((place) => !open.includes(place))));
    return cleared;
  }
}
