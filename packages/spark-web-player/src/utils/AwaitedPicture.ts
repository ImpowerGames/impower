import type { GameState } from "@impower/spark-editor-protocol/src/protocols/preview/GameStateMessage";

export type AwaitedPictureKind = NonNullable<GameState["awaitingPicture"]>;

export const AWAITED_PICTURE_LIMIT_MS = 15_000;

export class AwaitedPicture<App extends object> {
  protected _kind: AwaitedPictureKind | null = null;

  protected _press = 0;

  protected _replaced?: App;

  protected _limit?: ReturnType<typeof setTimeout>;

  constructor(protected _changed: () => void) {}

  get kind(): AwaitedPictureKind | null {
    return this._kind;
  }

  begin(kind: AwaitedPictureKind, replaced: App | undefined): number {
    this._press += 1;
    this._replaced = replaced;
    clearTimeout(this._limit);
    this._limit = setTimeout(() => this.clear(), AWAITED_PICTURE_LIMIT_MS);
    this.change(kind);
    return this._press;
  }

  end(press: number | undefined): void {
    if (press === this._press) {
      this.clear();
    }
  }

  endKind(kind: AwaitedPictureKind): void {
    if (kind === this._kind) {
      this.clear();
    }
  }

  shown(kind: AwaitedPictureKind, app: App): void {
    if (kind === this._kind && app !== this._replaced) {
      this.clear();
    }
  }

  clear(): void {
    clearTimeout(this._limit);
    this._limit = undefined;
    this._replaced = undefined;
    this.change(null);
  }

  protected change(kind: AwaitedPictureKind | null): void {
    if (kind !== this._kind) {
      this._kind = kind;
      this._changed();
    }
  }
}
