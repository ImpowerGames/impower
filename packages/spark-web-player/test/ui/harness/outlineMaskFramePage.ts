import { browserOutlineEncoder } from "../../../src/app/morph/MorphPlayback";

const SIZE = 600;

const mask = document.body.appendChild(document.createElement("div"));
mask.setAttribute(
  "style",
  "position:absolute;left:0;top:0;width:200px;height:200px;background:rgb(230,180,40);mask-size:100% 100%;mask-repeat:no-repeat;mask-image:linear-gradient(transparent,transparent)",
);

let encoded: { url: string; release(): void } | undefined;

async function encode(trial: number) {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, SIZE, SIZE);
  context.clearRect(SIZE / 3 + trial, SIZE / 3, SIZE / 3, SIZE / 3);
  encoded = await browserOutlineEncoder(canvas);
  return !!encoded;
}

function paint() {
  mask.style.maskImage = `url("${encoded!.url}")`;
}

function clear() {
  mask.style.maskImage = "linear-gradient(transparent,transparent)";
  encoded?.release();
  encoded = undefined;
}

(window as unknown as { outlineMask: unknown }).outlineMask = { encode, paint, clear };
