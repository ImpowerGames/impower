import { MeasureFrame } from "../../../src/app/utils/replicate";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="red"/></svg>';

const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const STAGE = `<span class="pic" style="display:inline-block;width:40px;height:30px;background-image:url(file/back.svg)"></span><img class="object" src="file/front.svg">`;

const controlled = async () => {
  navigator.serviceWorker.addEventListener("message", (event) => {
    const { id, path } = event.data ?? {};
    if (typeof id === "number" && typeof path === "string") {
      navigator.serviceWorker.controller?.postMessage({ id, body: SVG });
    }
  });
  await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
  }
};

const settledFrame = async (stage: HTMLElement) => {
  let measuring = MeasureFrame.for(stage);
  for (let i = 0; i < 100; i++) {
    measuring = MeasureFrame.for(stage);
    measuring.sync();
    if (measuring.settled()) return { measuring, settled: true };
    await frame();
  }
  return { measuring, settled: false };
};

const decoded = async (img: HTMLImageElement | undefined) => {
  for (let i = 0; i < 40 && img && !(img.complete && img.naturalWidth > 0); i++) await pause(50);
  return img?.complete ? img.naturalWidth : 0;
};

async function measure(late: boolean) {
  document.body.innerHTML = `<div id="region"><div id="stage"></div></div>`;
  const stage = document.getElementById("stage") as HTMLElement;
  const early = late ? MeasureFrame.for(stage) : undefined;
  await controlled();
  stage.innerHTML = STAGE;
  const live = stage.querySelector("img")!;
  await decoded(live);
  await frame();
  const { measuring, settled } = await settledFrame(stage);
  const replica = measuring.replicate(stage, { carried: [] });
  const width = replica.root.getBoundingClientRect().width;
  const twin = replica.of(live) as HTMLImageElement | undefined;
  const replicaImage = await decoded(twin);
  const twinBackdrop = replica.of(stage.querySelector(".pic")!);
  const replicaBackdrop = twinBackdrop ? (twinBackdrop.ownerDocument.defaultView?.getComputedStyle(twinBackdrop).backgroundImage ?? "") : "";
  await pause(200);
  const { log, self } = (await (await fetch("log")).json()) as { log: { path: string; clientId: string }[]; self: string };
  const result = {
    pageControlled: !!navigator.serviceWorker.controller,
    frameControlled: !!measuring.element.contentWindow?.navigator.serviceWorker?.controller,
    replaced: early ? early !== measuring && !early.element.isConnected : null,
    settled,
    width,
    liveWidth: stage.getBoundingClientRect().width,
    liveImage: live.naturalWidth,
    replicaImage,
    replicaBackdrop,
    frameRequests: [...new Set(log.filter((entry) => entry.clientId !== self).map((entry) => entry.path))].sort(),
  };
  replica.dispose();
  MeasureFrame.release(stage);
  return result;
}

(window as unknown as { measureFrameWorkerProbe: { measure: typeof measure } }).measureFrameWorkerProbe = { measure };
