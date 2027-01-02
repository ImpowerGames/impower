export async function decodeImage(doc: Document, url: string): Promise<HTMLImageElement | undefined> {
  const Img = doc.defaultView?.Image;
  if (!Img) return undefined;
  const img = new Img();
  img.crossOrigin = "anonymous";
  img.src = url;
  if (typeof img.decode === "function") await img.decode().catch(() => undefined);
  return img;
}

export type OutlineEncoder = (canvas: HTMLCanvasElement) => Promise<{ url: string; image?: HTMLImageElement; release(): void } | undefined>;

function outlineWorker(scope: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }) {
  scope.onmessage = async (event: MessageEvent) => {
    const { id, image } = event.data as { id: number; image: ImageBitmap };
    try {
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no context");
      context.drawImage(image, 0, 0);
      image.close();
      scope.postMessage({ id, blob: await canvas.convertToBlob({ type: "image/png" }) });
    } catch {
      image.close();
      scope.postMessage({ id });
    }
  };
}

const OUTLINE_WORKER_IDLE_MS = 5000;
const OUTLINE_WORKER_ANSWER_MS = 5000;

type OutlineWorkerEncode = (canvas: HTMLCanvasElement) => Promise<Blob | undefined>;

const outlineWorkers = new WeakMap<Window, OutlineWorkerEncode | null>();

export function workerOutlineEncode(view: Window & typeof globalThis): OutlineWorkerEncode | undefined {
  const known = outlineWorkers.get(view);
  if (known !== undefined) return known ?? undefined;
  if (
    typeof view.Worker !== "function" ||
    typeof view.Blob !== "function" ||
    typeof view.URL?.createObjectURL !== "function" ||
    typeof view.createImageBitmap !== "function" ||
    typeof (view as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas !== "function"
  ) {
    outlineWorkers.set(view, null);
    return undefined;
  }
  let worker: Worker | undefined;
  let broken = false;
  let next = 0;
  let idle: number | undefined;
  const pending = new Map<number, { settle: (blob: Blob | undefined) => void; deadline: number }>();
  const stop = () => {
    if (idle !== undefined) view.clearTimeout(idle);
    idle = undefined;
    worker?.terminate();
    worker = undefined;
  };
  const fail = () => {
    broken = true;
    stop();
    const waiting = [...pending.values()];
    pending.clear();
    for (const request of waiting) {
      view.clearTimeout(request.deadline);
      request.settle(undefined);
    }
  };
  const settled = () => {
    if (pending.size === 0 && worker) idle = view.setTimeout(stop, OUTLINE_WORKER_IDLE_MS);
  };
  const start = (): Worker | undefined => {
    if (worker || broken) return worker;
    let url: string | undefined;
    try {
      url = view.URL.createObjectURL(new view.Blob([`(${outlineWorker.toString()})(self);\n`], { type: "text/javascript" }));
      worker = new view.Worker(url);
    } catch {
      fail();
      return undefined;
    } finally {
      if (url !== undefined) view.URL.revokeObjectURL(url);
    }
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = (event: MessageEvent) => {
      const { id, blob } = event.data as { id: number; blob?: Blob };
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      view.clearTimeout(request.deadline);
      request.settle(blob);
      settled();
    };
    return worker;
  };
  const encode: OutlineWorkerEncode = async (canvas) => {
    if (broken) return undefined;
    let image: ImageBitmap;
    try {
      image = await view.createImageBitmap(canvas);
    } catch {
      return undefined;
    }
    if (idle !== undefined) view.clearTimeout(idle);
    idle = undefined;
    const target = start();
    if (!target) {
      image.close();
      return undefined;
    }
    const id = ++next;
    return new Promise((resolve) => {
      const deadline = view.setTimeout(fail, OUTLINE_WORKER_ANSWER_MS);
      pending.set(id, { settle: resolve, deadline });
      try {
        target.postMessage({ id, image }, [image]);
      } catch {
        pending.delete(id);
        view.clearTimeout(deadline);
        image.close();
        settled();
        resolve(undefined);
      }
    });
  };
  outlineWorkers.set(view, encode);
  return encode;
}

export const browserOutlineEncoder: OutlineEncoder = async (canvas) => {
  const doc = canvas.ownerDocument;
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  const urls = view?.URL;
  if (!view || typeof urls?.createObjectURL !== "function") return undefined;
  const pending = workerOutlineEncode(view)?.(canvas);
  const blob =
    (await pending) ??
    (typeof canvas.toBlob === "function"
      ? await new Promise<Blob | null>((resolve) => {
          try {
            canvas.toBlob(resolve, "image/png");
          } catch {
            resolve(null);
          }
        })
      : null);
  if (!blob) return undefined;
  const url = urls.createObjectURL(blob);
  const image = await decodeImage(doc, url);
  return { url, image, release: () => urls.revokeObjectURL(url) };
};
