import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { ContentRestorer } from "../channels/ContentRestorer";
import type { CutsceneScreen } from "../channels/CutsceneScreen";
import { BeginReconcileMessage } from "../classes/messages/BeginReconcileMessage";
import { SweepReconcileMessage } from "../classes/messages/SweepReconcileMessage";
import type { LayoutNavigator } from "../navigation/LayoutNavigator";
import type { ElementTree } from "../tree/ElementTree";
import type { BeatComposer } from "./BeatComposer";
import type { ScreenStanding } from "./ScreenStanding";

export interface RedrawSweepParts {
  readonly tree: Pick<ElementTree, "screenEdits">;
  readonly composer: Pick<BeatComposer, "composing" | "end" | "flush" | "hold" | "kind" | "noteStanding">;
  readonly navigator: Pick<LayoutNavigator, "closeShowings" | "restore" | "strays" | "unmounted">;
  readonly standing: Pick<ScreenStanding, "screen" | "stand">;
  readonly restorer: Pick<ContentRestorer, "restoreRouted">;
  readonly cutscenes: Pick<CutsceneScreen, "beginRedraw" | "open" | "settleRedraw">;
}

export interface RedrawSweepPort {
  epoch(): number;
  presentation(): number;
  endsTransitions(): boolean;
  composeWait(work: Promise<unknown>): void;
  emit(message: NotificationMessage): void;
}

export class RedrawSweep {
  protected _routed = false;

  protected _swept = false;

  constructor(
    protected readonly _parts: RedrawSweepParts,
    protected readonly _port: RedrawSweepPort,
  ) {}

  get routed(): boolean {
    return this._routed;
  }

  begin(contentOnly: boolean): void {
    this._routed = contentOnly;
    this._swept = false;
    this._parts.cutscenes.beginRedraw();
    this._port.emit(BeginReconcileMessage.type.notification(contentOnly ? { content: true } : {}));
  }

  holdForPlay(playsCutscene = false): void {
    const { composer, cutscenes, standing } = this._parts;
    if (playsCutscene) {
      void cutscenes.open(true);
    }
    if (composer.composing) {
      this.reconcileRoutedLayouts();
      const closing = SweepReconcileMessage.type.notification({ beforeBeat: true, settled: this._port.endsTransitions() });
      composer.hold(standing.screen(), closing);
    } else {
      this.sweepReconcile();
    }
    this._swept = true;
  }

  async finishConnect(epoch?: number, holdForFirstBeat = false): Promise<void> {
    const { composer, standing } = this._parts;
    if ((epoch !== undefined && this._port.epoch() !== epoch) || composer.kind !== "display") {
      return;
    }
    this.reconcileRoutedLayouts();
    const screen = standing.screen();
    this._swept = true;
    if (!holdForFirstBeat) {
      composer.noteStanding(screen);
      await composer.end({ sweep: true });
      return;
    }
    composer.hold(screen);
  }

  sweepReconcile(): void {
    const { composer, standing } = this._parts;
    const swept = this._swept;
    this._swept = false;
    this.reconcileRoutedLayouts();
    const screen = standing.screen();
    if (composer.composing) {
      composer.noteStanding(screen);
      if (!swept) {
        void composer.end({ sweep: true });
      }
      return;
    }
    composer.flush();
    if (!swept) {
      this._port.emit(SweepReconcileMessage.type.notification({}));
    }
    standing.stand(screen);
  }

  protected reconcileRoutedLayouts(): void {
    this._parts.cutscenes.settleRedraw();
    if (!this._routed) {
      return;
    }
    this._routed = false;
    const { tree, navigator, restorer } = this._parts;
    const edits = tree.screenEdits;
    const stale = navigator.strays();
    const missing = navigator.unmounted();
    if (missing.length > 0) {
      const epoch = this._port.epoch();
      const presentation = this._port.presentation();
      const mounted = navigator.restore(missing);
      this._port.composeWait(
        mounted.then(async () => {
          if (this._port.epoch() === epoch && this._port.presentation() === presentation) {
            await Promise.all(restorer.restoreRouted());
          }
        }),
      );
    }
    void navigator.closeShowings(stale, { instant: true, routed: true });
    tree.screenEdits = edits;
  }
}
