import type { GameState } from "@impower/spark-editor-protocol/src/protocols/preview/GameStateMessage";
import { inNextTask } from "./inNextTask";

export type AwaitedPictureKind = NonNullable<GameState["awaitingPicture"]>;

export const AWAITED_PICTURE_LIMIT_MS = 15_000;

const afterPaint = (callback: () => void): void => {
  if (
    typeof requestAnimationFrame !== "function" ||
    document.visibilityState === "hidden"
  ) {
    callback();
    return;
  }
  requestAnimationFrame(() => inNextTask(window, callback));
};

export class AwaitedPicture<App extends object> {
  protected _kind: AwaitedPictureKind | null = null;

  protected _press = 0;

  protected _painting = false;

  protected _replaced?: App;

  protected _limit?: ReturnType<typeof setTimeout>;

  constructor(protected _changed: () => void) {}

  get kind(): AwaitedPictureKind | null {
    return this._kind;
  }

  begin(kind: AwaitedPictureKind, replaced: App | undefined): number {
    this._press += 1;
    this._painting = false;
    this._replaced = replaced;
    clearTimeout(this._limit);
    this._limit = setTimeout(() => this.clear(), AWAITED_PICTURE_LIMIT_MS);
    this.change(kind);
    return this._press;
  }

  end(press: number | undefined): void {
    if (press === this._press && !this._painting) {
      this.clear();
    }
  }

  endKind(kind: AwaitedPictureKind): void {
    if (kind === this._kind && !this._painting) {
      this.clear();
    }
  }

  shown(kind: AwaitedPictureKind, app: App): void {
    if (kind !== this._kind || app === this._replaced || this._painting) {
      return;
    }
    this._painting = true;
    const press = this._press;
    afterPaint(() => {
      if (press === this._press) {
        this.clear();
      }
    });
  }

  clear(): void {
    clearTimeout(this._limit);
    this._limit = undefined;
    this._replaced = undefined;
    this._painting = false;
    this.change(null);
  }

  protected change(kind: AwaitedPictureKind | null): void {
    if (kind !== this._kind) {
      this._kind = kind;
      this._changed();
    }
  }
}
