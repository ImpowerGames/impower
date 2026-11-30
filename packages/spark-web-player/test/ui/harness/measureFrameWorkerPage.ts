import { MeasureFrame } from "../../../src/app/utils/replicate";

const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

const controlled = async () => {
  await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
  }
};

const loaded = (img: HTMLImageElement) =>
  img.complete && img.naturalWidth > 0
    ? Promise.resolve()
    : new Promise<void>((resolve, reject) => {
        img.addEventListener("load", () => resolve(), { once: true });
        img.addEventListener("error", () => reject(new Error(`${img.src} did not load`)), { once: true });
      });

async function measure() {
  await controlled();
  document.body.innerHTML = `<div id="region"><div id="stage"><span class="pic" style="display:inline-block;width:40px;height:30px;background-image:url(file/back.svg)"></span><img class="object" src="file/front.svg"></div></div>`;
  const stage = document.getElementById("stage") as HTMLElement;
  await loaded(stage.querySelector("img")!);
  await frame();
  const measuring = MeasureFrame.for(stage);
  let settled = false;
  for (let i = 0; i < 100 && !settled; i++) {
    measuring.sync();
    settled = measuring.settled();
    if (!settled) await frame();
  }
  const replica = measuring.replicate(stage, { carried: [] });
  const width = replica.root.getBoundingClientRect().width;
  await frame();
  await new Promise((resolve) => setTimeout(resolve, 300));
  const result = {
    pageControlled: !!navigator.serviceWorker.controller,
    frameControlled: !!measuring.element.contentWindow?.navigator.serviceWorker?.controller,
    settled,
    width,
    liveWidth: stage.getBoundingClientRect().width,
  };
  replica.dispose();
  MeasureFrame.release(stage);
  return result;
}

(window as unknown as { measureFrameWorkerProbe: { measure: typeof measure } }).measureFrameWorkerProbe = { measure };
