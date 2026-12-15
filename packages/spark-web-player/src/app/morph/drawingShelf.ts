import type { SvgLayerRaster } from "./svgLayerFile";

type View = Window & typeof globalThis;

export interface DrawingPacker {
  pack(image: CanvasImageSource): Promise<Blob | undefined>;
  open(blob: Blob): Promise<SvgLayerRaster | undefined>;
  whenIdle(run: () => void): () => void;
}

export interface DrawingShelfLimits {
  packedBytes: number;
  waitingBytes: number;
}

export const DRAWING_SHELF_LIMITS: DrawingShelfLimits = {
  packedBytes: 32 * 1024 * 1024,
  waitingBytes: 32 * 1024 * 1024,
};

const IDLE_TIMEOUT_MS = 1000;
const IDLE_FALLBACK_MS = 200;

export function browserDrawingPacker(
  view: View | null | undefined,
  encoder: (view: View) => ((picture: HTMLCanvasElement | ImageBitmap) => Promise<Blob | undefined>) | undefined,
): DrawingPacker | undefined {
  const encode = view ? encoder(view) : undefined;
  if (!view || !encode) return undefined;
  return {
    pack: (image) => (image instanceof view.HTMLCanvasElement || image instanceof view.ImageBitmap ? encode(image) : Promise.resolve(undefined)),
    open: async (blob) => {
      const image = await view.createImageBitmap(blob);
      return { image, release: () => image.close() };
    },
    whenIdle: (run) => {
      if (typeof view.requestIdleCallback === "function") {
        const handle = view.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
        return () => view.cancelIdleCallback(handle);
      }
      const handle = view.setTimeout(run, IDLE_FALLBACK_MS);
      return () => view.clearTimeout(handle);
    },
  };
}

interface Waiting {
  raster: SvgLayerRaster;
  bytes: number;
}

export class DrawingShelf {
  protected waiting = new Map<string, Waiting>();
  protected packed = new Map<string, Blob>();
  protected cancelIdle?: () => void;
  protected packing = false;

  constructor(
    protected packer: DrawingPacker,
    protected limits: DrawingShelfLimits = DRAWING_SHELF_LIMITS,
  ) {}

  put(key: string, raster: SvgLayerRaster, bytes: number) {
    if (this.packed.has(key) || this.waiting.has(key)) {
      raster.release();
      return;
    }
    this.waiting.set(key, { raster, bytes });
    let held = 0;
    for (const entry of this.waiting.values()) held += entry.bytes;
    for (const [old, entry] of this.waiting) {
      if (held <= this.limits.waitingBytes) break;
      held -= entry.bytes;
      this.waiting.delete(old);
      entry.raster.release();
    }
    this.packLater();
  }

  take(key: string): Promise<SvgLayerRaster | undefined> | undefined {
    const waiting = this.waiting.get(key);
    if (waiting) {
      this.waiting.delete(key);
      return Promise.resolve(waiting.raster);
    }
    const blob = this.packed.get(key);
    if (!blob) return undefined;
    this.packed.delete(key);
    this.packed.set(key, blob);
    return this.packer.open(blob).catch(() => {
      if (this.packed.get(key) === blob) this.packed.delete(key);
      return undefined;
    });
  }

  has(key: string): boolean {
    return this.waiting.has(key) || this.packed.has(key);
  }

  clear() {
    this.cancelIdle?.();
    this.cancelIdle = undefined;
    for (const entry of this.waiting.values()) entry.raster.release();
    this.waiting.clear();
    this.packed.clear();
  }

  protected packLater() {
    if (this.packing || this.cancelIdle || this.waiting.size === 0) return;
    this.cancelIdle = this.packer.whenIdle(() => {
      this.cancelIdle = undefined;
      void this.packNext();
    });
  }

  protected async packNext() {
    const next = this.waiting.entries().next();
    if (next.done) return;
    const [key, entry] = next.value;
    this.packing = true;
    const blob = await this.packer.pack(entry.raster.image).catch(() => undefined);
    this.packing = false;
    if (this.waiting.get(key) === entry) {
      this.waiting.delete(key);
      entry.raster.release();
      if (blob) this.keep(key, blob);
    }
    this.packLater();
  }

  protected keep(key: string, blob: Blob) {
    this.packed.set(key, blob);
    let held = 0;
    for (const entry of this.packed.values()) held += entry.size;
    for (const [old, entry] of this.packed) {
      if (held <= this.limits.packedBytes) break;
      held -= entry.size;
      this.packed.delete(old);
    }
  }
}
