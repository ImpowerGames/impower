import { MorphPlayback } from "../../../src/app/morph/MorphPlayback";

const SIZE = 600;

const overlay = document.body.appendChild(document.createElement("div"));
const playback = new MorphPlayback(overlay);
const mask = document.body.appendChild(document.createElement("div"));
mask.setAttribute(
  "style",
  "position:absolute;left:0;top:0;width:200px;height:200px;background:rgb(230,180,40);mask-size:100% 100%;mask-repeat:no-repeat;mask-image:linear-gradient(transparent,transparent)",
);

let hold: ReturnType<MorphPlayback["outline"]> | undefined;
let url: string | undefined;

async function encode(trial: number) {
  hold = playback.outline({
    state: "ready",
    key: `outline ${trial}`,
    width: SIZE,
    height: SIZE,
    natural: { width: SIZE, height: SIZE },
    draw: (picture) => {
      const context = picture as CanvasRenderingContext2D;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, SIZE, SIZE);
      context.clearRect(SIZE / 3 + trial, SIZE / 3, SIZE / 3, SIZE / 3);
    },
  });
  url = await hold.outline.ready;
  return !!url;
}

function paint() {
  mask.style.maskImage = `url("${url}")`;
}

function clear() {
  mask.style.maskImage = "linear-gradient(transparent,transparent)";
  hold?.release();
  hold = undefined;
  url = undefined;
}

(window as unknown as { outlineMask: unknown }).outlineMask = { encode, paint, clear };
