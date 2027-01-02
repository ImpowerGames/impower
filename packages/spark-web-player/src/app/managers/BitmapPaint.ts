import type { AssetCache } from "../assets/AssetCache";
import { cssUrl } from "../assets/domAssetCacheDeps";
import { pageHidden } from "../utils/pageFrame";

export interface PictureDrawing {
  readonly drawn: boolean;
  whenDrawn(): Promise<void>;
  overdue(): void;
}

export interface BitmapBox {
  width: number;
  height: number;
  fit: string;
}

export interface BitmapFiles {
  isResident(src: string): boolean;
  whenLoaded(src: string): Promise<void>;
}

export const FAINTEST_PAINTED_OPACITY = 0.005;

const HOST_STYLE = `position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:${FAINTEST_PAINTED_OPACITY};pointer-events:none;contain:strict`;

const UNREPORTED_FRAMES = 4;

const NO_FRAMES_MS = 500;

const BLANK_PICTURE = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=";

let paints = 0;

export const bitmapFiles = (cache: Pick<AssetCache, "isResident" | "hasGivenUp" | "whenLoaded"> | undefined): BitmapFiles => ({
  isResident: (src) => cache?.isResident(src) === true,
  whenLoaded: (src) => (cache && !cache.hasGivenUp(src) ? cache.whenLoaded(src) : Promise.resolve()),
});

export const framePaint = (page: Document, drawings: readonly PictureDrawing[]): BitmapPaint =>
  new BitmapPaint(page, BLANK_PICTURE, { width: 1, height: 1, fit: "auto" }, {
    isResident: () => drawings.every((drawing) => drawing.drawn),
    whenLoaded: () => Promise.all(drawings.map((drawing) => drawing.whenDrawn())).then(() => undefined),
  });

export class BitmapPaint implements PictureDrawing {
  protected _drawn = false;

  protected _waiters: (() => void)[] = [];

  protected _host?: HTMLElement;

  protected _stops: (() => void)[] = [];

  constructor(
    protected readonly _page: Document,
    protected readonly _src: string,
    protected readonly _box: BitmapBox,
    files: BitmapFiles,
  ) {
    if (files.isResident(_src)) {
      this.paint();
      return;
    }
    void files.whenLoaded(_src).then(() => {
      if (!this._drawn && files.isResident(_src)) {
        this.paint();
      } else {
        this.finish();
      }
    });
  }

  get drawn(): boolean {
    return this._drawn;
  }

  whenDrawn(): Promise<void> {
    return this._drawn ? Promise.resolve() : new Promise((resolve) => this._waiters.push(resolve));
  }

  overdue(): void {
    this.finish();
  }

  dispose(): void {
    this.finish();
    this._host?.remove();
    this._host = undefined;
  }

  protected paint(): void {
    const view = this._page.defaultView as (Window & typeof globalThis) | null;
    const shows = this._box.width > 0 && this._box.height > 0;
    if (!shows || !view?.PerformanceObserver || !view.requestAnimationFrame || pageHidden(this._page)) {
      this.finish();
      return;
    }
    const name = `bitmap-paint-${(paints += 1)}`;
    const host = this._page.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.setAttribute("style", HOST_STYLE);
    const picture = this._page.createElement("div");
    picture.setAttribute("elementtiming", name);
    picture.style.width = `${this._box.width}px`;
    picture.style.height = `${this._box.height}px`;
    picture.style.backgroundImage = cssUrl(this._src);
    picture.style.backgroundSize = this._box.fit;
    picture.style.backgroundRepeat = "no-repeat";
    host.appendChild(picture);
    this._host = host;
    this.finishWhenUnseen(view);
    this.finishWhenBroken(view);
    if (view.PerformanceObserver.supportedEntryTypes?.includes("element")) {
      this.finishWhenReported(view, name);
    } else {
      this.finishAfterFrames(view, UNREPORTED_FRAMES);
    }
    this._page.documentElement.appendChild(host);
  }

  protected finishWhenReported(view: Window & typeof globalThis, name: string): void {
    const observer = new view.PerformanceObserver((list) => {
      if (list.getEntries().some((entry) => (entry as PerformanceEntry & { identifier?: string }).identifier === name)) {
        this.finish();
      }
    });
    observer.observe({ type: "element" });
    this._stops.push(() => observer.disconnect());
  }

  protected finishAfterFrames(view: Window, frames: number): void {
    let left = frames;
    const count = () => {
      left -= 1;
      if (left <= 0) {
        this.finish();
      } else {
        frame = view.requestAnimationFrame(count);
      }
    };
    let frame = view.requestAnimationFrame(count);
    this._stops.push(() => view.cancelAnimationFrame(frame));
  }

  protected finishWhenUnseen(view: Window): void {
    const hide = () => {
      if (pageHidden(this._page)) {
        this.finish();
      }
    };
    const timer = view.setTimeout(() => this.finish(), NO_FRAMES_MS);
    const frame = view.requestAnimationFrame(() => view.clearTimeout(timer));
    this._page.addEventListener("visibilitychange", hide);
    this._stops.push(() => {
      view.clearTimeout(timer);
      view.cancelAnimationFrame(frame);
      this._page.removeEventListener("visibilitychange", hide);
    });
  }

  protected finishWhenBroken(view: Window & typeof globalThis): void {
    const image = new view.Image();
    image.onerror = () => this.finish();
    image.src = this._src;
    this._stops.push(() => {
      image.onerror = null;
    });
  }

  protected finish(): void {
    this._drawn = true;
    for (const stop of this._stops.splice(0)) {
      stop();
    }
    for (const resolve of this._waiters.splice(0)) {
      resolve();
    }
  }
}
