import {
  GAME_ASPECT_RATIOS,
  ResizeGameMessage,
  type GameAspectRatio,
} from "@impower/spark-engine/src/game/core/classes/messages/ResizeGameMessage";
import * as vscode from "vscode";
import { previewStartingMode } from "../utils/previewStartingMode";

const ASPECT_RATIO_LOCK_STATE_KEY = "sparkdown.gamePreview.aspectRatioLock";

export class SparkdownAspectRatioLockManager {
  private static _instance: SparkdownAspectRatioLockManager;
  static get instance(): SparkdownAspectRatioLockManager {
    if (!this._instance) {
      this._instance = new SparkdownAspectRatioLockManager();
    }
    return this._instance;
  }

  protected _workspaceState?: vscode.Memento;

  activate(context: vscode.ExtensionContext) {
    this._workspaceState = context.workspaceState;
  }

  get lock(): GameAspectRatio | null {
    const stored = this._workspaceState?.get(ASPECT_RATIO_LOCK_STATE_KEY);
    return GAME_ASPECT_RATIOS.find((ratio) => ratio === stored) ?? null;
  }

  async change(lock: GameAspectRatio | null) {
    if (!this._workspaceState) {
      throw new Error(
        "The aspect ratio lock is not kept before the extension activates",
      );
    }
    await this._workspaceState.update(
      ASPECT_RATIO_LOCK_STATE_KEY,
      lock ?? undefined,
    );
  }

  resizeRequest(): ResizeGameMessage.Request | null {
    const lock = this.lock;
    return (
      lock &&
      ResizeGameMessage.type.request({
        aspectRatio:
          previewStartingMode() === "interactiveFiction" ? "auto" : lock,
      })
    );
  }
}
