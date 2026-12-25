import type { GameResizedParams } from "@impower/spark-engine/src/game/core/classes/messages/GameResizedMessage";
import type {
  GameAspectRatio,
  GameFit,
} from "@impower/spark-engine/src/game/core/classes/messages/ResizeGameMessage";
import type { AspectRatioChoice } from "./components/PlayerBar/aspectRatioChoices";
import {
  COMMON_ASPECT_RATIOS,
  matchAspectRatio,
} from "./components/PlayerBar/playerBarState";

const MIN_HEIGHT = 100;

const SNAP_DISTANCE = 10;

interface GameFrameRefs {
  viewport: HTMLElement;
  game: HTMLElement;
  toolbar: HTMLElement | null;
}

interface GameFrameOptions {
  resizable: boolean;
  onSnapping: (snapping: boolean) => void;
  onLock: (lock: GameAspectRatio | null) => void;
  onChooseLock: (lock: GameAspectRatio | null) => void;
  onResize: (size: GameResizedParams) => void;
}

const snapHeight = (width: number, height: number): number | null => {
  let closest: number | null = null;
  let minDiff = SNAP_DISTANCE;
  for (const [w, h] of COMMON_ASPECT_RATIOS) {
    const expected = Math.round((width * h) / w);
    const diff = Math.abs(expected - height);
    if (diff < minDiff) {
      closest = expected;
      minDiff = diff;
    }
  }
  return closest;
};

export class GameFrame {
  protected _fit: GameFit = "auto";

  protected _lock: GameAspectRatio | null = null;

  protected _drag?: { startY: number; startHeight: number; moved: boolean };

  protected _reported?: GameResizedParams;

  protected _observer?: ResizeObserver;

  constructor(
    protected readonly _refs: GameFrameRefs,
    protected readonly _options: GameFrameOptions,
  ) {}

  connect() {
    window.addEventListener("resize", this.report);
    if (this._options.resizable) {
      const { toolbar } = this._refs;
      toolbar?.addEventListener("pointerdown", this.startDrag);
      toolbar?.addEventListener("pointermove", this.moveDrag);
      toolbar?.addEventListener("pointerup", this.endDrag);
    }
    this._observer = new ResizeObserver(this.report);
    this._observer.observe(this._refs.game);
    this._observer.observe(this._refs.viewport);
    this.report();
  }

  disconnect() {
    window.removeEventListener("resize", this.report);
    const { toolbar } = this._refs;
    toolbar?.removeEventListener("pointerdown", this.startDrag);
    toolbar?.removeEventListener("pointermove", this.moveDrag);
    toolbar?.removeEventListener("pointerup", this.endDrag);
    this._observer?.disconnect();
  }

  fitToHeight(height: number) {
    this.setSize("height", { height });
    this.report();
  }

  fitToAspectRatio(choice: AspectRatioChoice) {
    if (choice === "auto") {
      this.setSize("auto");
    } else {
      this._lock = choice;
      this._fit = "ratio";
    }
    this.report();
  }

  chooseAspectRatio(choice: AspectRatioChoice) {
    this.fitToAspectRatio(choice);
    this._options.onChooseLock(this._lock);
  }

  protected report = () => {
    this.fitToLock();
    this._options.onLock(this._lock);
    const { width, height } = this._refs.game.getBoundingClientRect();
    const size: GameResizedParams = {
      width,
      height,
      aspectRatio: matchAspectRatio(width, height),
      fit: this._fit,
    };
    const last = this._reported;
    if (
      last &&
      last.width === size.width &&
      last.height === size.height &&
      last.aspectRatio === size.aspectRatio &&
      last.fit === size.fit
    ) {
      return;
    }
    this._reported = size;
    this._options.onResize(size);
  };

  protected setSize(
    fit: GameFit,
    size?: { width?: number; height: number; minHeight?: boolean },
  ) {
    this._fit = fit;
    if (fit !== "ratio") {
      this._lock = null;
    }
    const style = this._refs.game.style;
    style.width = size?.width != null ? `${size.width}px` : "";
    style.height = size ? `${size.height}px` : "";
    style.minHeight = size?.minHeight ? `${size.height}px` : "";
    style.alignSelf = size?.width != null ? "center" : "";
  }

  protected fitToLock() {
    if (!this._lock) {
      return;
    }
    const [w, h] = this._lock.split(":").map(Number) as [number, number];
    const { viewport, toolbar, game } = this._refs;
    const availableHeight =
      viewport.clientHeight - (toolbar?.offsetHeight ?? 0);
    const width = Math.max(
      0,
      Math.min(viewport.clientWidth, (availableHeight * w) / h),
    );
    const height = (width * h) / w;
    const { style } = game;
    if (
      style.width === `${width}px` &&
      style.height === `${height}px` &&
      style.alignSelf === "center"
    ) {
      return;
    }
    this.setSize("ratio", { width, height, minHeight: true });
  }

  protected dragWidth() {
    return this._lock
      ? this._refs.viewport.clientWidth
      : this._refs.game.offsetWidth;
  }

  protected startDrag = (e: PointerEvent) => {
    const startHeight = this._refs.game.getBoundingClientRect().height;
    this._drag = { startY: e.clientY, startHeight, moved: false };
    document.body.style.cursor = "ns-resize";
    this._options.onSnapping(
      snapHeight(this.dragWidth(), startHeight) !== null,
    );
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  protected moveDrag = (e: PointerEvent) => {
    const drag = this._drag;
    const { toolbar } = this._refs;
    if (!drag || !toolbar) {
      return;
    }
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.abs(dy) < 1) {
        return;
      }
      drag.moved = true;
      if (this._lock) {
        this._options.onChooseLock(null);
      }
    }
    const maxHeight = window.innerHeight - toolbar.offsetHeight;
    const dragged = Math.max(
      MIN_HEIGHT,
      Math.min(maxHeight, Math.round(drag.startHeight + dy)),
    );
    const snapped = snapHeight(this.dragWidth(), dragged);
    const height = snapped ?? dragged;
    if (height === maxHeight) {
      this.setSize("auto");
    } else {
      this.setSize("height", { height, minHeight: true });
    }
    this._options.onSnapping(snapped !== null);
    this.report();
  };

  protected endDrag = (e: PointerEvent) => {
    this._drag = undefined;
    document.body.style.cursor = "";
    this._options.onSnapping(false);
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
  };
}
