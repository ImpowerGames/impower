import { frameTime } from "../../../src/app/frameClock";
import { MorphPlayback } from "../../../src/app/morph/MorphPlayback";
import { readSvgLayer } from "../../../src/app/morph/svgLayerFile";
import { NUMBER_BITS, NUMBER_CELL, NUMBER_TOP, type NumberedSample } from "./numberedFilm";
import { bootPlayer, assetFiles, flush, letGo as letPageGo, type BootedPlayer } from "./playerBoot";
import { EventMessage } from "../../../../spark-engine/src/game/core/classes/messages/EventMessage";

const MAIN_URI = "inmemory:///main.sd";

export interface PictureFile {
  name: string;
  data: string;
}

export interface BendSample {
  at: number;
  width: number;
  shown: string;
  wide: number;
  presence: string | null;
  opacity: number;
  pictured: number;
  letters: number;
  leaving: boolean;
  unfitted: number;
}

let booted: BootedPlayer;

const files = new Map<string, string>();

const frame = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve();
    requestAnimationFrame(() => port2.postMessage(null));
  });

const coordinator = () => booted.game?._coordinator;

const textOf = (src: string): string | undefined => {
  const data = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(src);
  if (data) {
    return data[2] ? atob(data[3]!) : decodeURIComponent(data[3]!);
  }
  const leaf = decodeURIComponent(src.split(/[?#]/)[0]!.split("/").pop()!);
  return files.get(leaf);
};

const naturalOf = (text: string) => {
  const root = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
  return { width: Number(root.getAttribute("width")), height: Number(root.getAttribute("height")) };
};

interface Sent {
  method?: string;
  params?: { target?: string; messages?: Sent[] };
}

const requests: Sent[] = [];

async function boot(source: string, css: string, pictures: PictureFile[], load?: string, play = true) {
  const replaces = load !== undefined ? booted : undefined;
  files.clear();
  assetFiles.splice(0);
  for (const { name, data } of pictures) {
    files.set(`${name}.svg`, data);
    assetFiles.push({ uri: `inmemory:///${name}.svg`, type: "image", name, ext: "svg", data });
  }
  booted = await bootPlayer(
    source,
    css,
    "position: relative; width: 640px; height: 480px;",
    undefined,
    () => performance.now(),
    play,
    (game) => {
      const connect = game.connect.bind(game);
      game.connect = (to: (message: unknown) => void, ...rest: unknown[]) =>
        connect((message: Sent) => {
          requests.push(...(message.params?.messages ?? [message]));
          to(message);
        }, ...rest);
      const overlay = document.getElementById("game-ui") as HTMLElement;
      MorphPlayback.for(overlay).configure({
        loadPicture: async (src) => {
          const text = textOf(src);
          if (text === undefined) {
            return undefined;
          }
          const natural = naturalOf(text);
          const verdict = readSvgLayer(text, new DOMParser(), { natural });
          return { image: new Image(), ...natural, ...("source" in verdict ? { vector: verdict.source } : {}) };
        },
      });
      if (load !== undefined) {
        game.context.system.previewing = undefined;
        if (!game.loadToResume(load)) {
          throw new Error("the save did not load");
        }
      }
    },
    replaces,
  );
  tick(booted.ui);
}

let ticking: { ui: BootedPlayer["ui"] } | undefined;

function tick(ui: BootedPlayer["ui"]) {
  const own = { ui };
  ticking = own;
  ui.onStart();
  const update = () => {
    if (ticking === own) {
      ui.onUpdate({ elapsedTime: frameTime.currentTime });
      requestAnimationFrame(update);
    }
  };
  requestAnimationFrame(update);
}

let lateBy = 0;

let lateStarts = 0;

function holdStartingFrames() {
  requestAnimationFrame(holdStartingFrames);
  if (lateBy > 0 && booted.ui._unfired.pending) {
    lateStarts += 1;
    const until = performance.now() + lateBy;
    while (performance.now() < until);
  }
}

holdStartingFrames();

const canvas = document.createElement("canvas");
canvas.width = 100;
canvas.height = 20;
const context = canvas.getContext("2d", { willReadFrequently: true })!;

const spanOf = (holder: Element): HTMLElement | undefined =>
  Array.from(holder.querySelectorAll<HTMLElement>(":scope > .image > .instance")).at(-1);

function wideness(holder: Element): number {
  const drawn = Array.from(spanOf(holder)?.querySelector(":scope > .morph")?.shadowRoot?.querySelectorAll("canvas") ?? []);
  if (drawn.length === 0) {
    return -1;
  }
  context.clearRect(0, 0, 100, 20);
  for (const each of drawn) {
    if (each.width > 0 && each.height > 0 && getComputedStyle(each).display !== "none") {
      context.drawImage(each, 0, 0, 100, 20);
    }
  }
  const row = context.getImageData(0, 10, 100, 1).data;
  let painted = 0;
  for (let x = 0; x < 100; x += 1) {
    painted += row[x * 4 + 3]! / 255;
  }
  return Math.round(painted * 10) / 10;
}

const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`));

const visibleLetters = () =>
  all(".text")
    .filter((el) => !el.closest("[data-leaving]"))
    .flatMap((el) => Array.from(el.querySelectorAll<HTMLElement>(".textletter")))
    .filter((letter) => Number(getComputedStyle(letter).opacity) > 0 && letter.getClientRects().length > 0).length;

const sampleOf = (box: HTMLElement, sized: HTMLElement, at: number): BendSample => ({
  at: Math.round(at * 10) / 10,
  width: Math.round(sized.getBoundingClientRect().width * 10) / 10,
  shown: box.style.display === "none" ? "" : (spanOf(box)?.getAttribute("image") ?? ""),
  wide: wideness(box),
  presence: box.closest("[data-presence]")?.getAttribute("data-presence") ?? null,
  opacity: Number(getComputedStyle(sized).opacity),
  pictured: Number(spanOf(box) ? getComputedStyle(spanOf(box)!).opacity : 0),
  letters: visibleLetters(),
  leaving: box.closest("[data-leaving]") != null,
  unfitted: (booted.ui as unknown as { _adopted: unknown[] })._adopted.length,
});

let numbered: NumberedSample[] = [];

function numberFrames(box: string, sized: string, busy = 0) {
  const marks = document.body.appendChild(document.createElement("div"));
  marks.style.cssText = `position: fixed; left: 0; top: ${NUMBER_TOP}px; display: flex; z-index: 9999`;
  const cells = Array.from({ length: NUMBER_BITS }, () => marks.appendChild(document.createElement("i")));
  numbered = [];
  let number = 0;
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) => {
    const holder = all(box).at(-1);
    const el = holder?.closest<HTMLElement>(sized);
    if (holder && el) {
      numbered[data] = { opacity: Number(getComputedStyle(el).opacity), wide: holder.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ? wideness(holder) : 0 };
    }
    const until = performance.now() + busy;
    while (performance.now() < until);
  };
  const mark = () => {
    number += 1;
    cells.forEach((cell, bit) => {
      cell.style.cssText = `width: ${NUMBER_CELL}px; height: ${NUMBER_CELL}px; background: ${(number >> bit) & 1 ? "#fff" : "#000"}`;
    });
    port2.postMessage(number);
    requestAnimationFrame(mark);
  };
  requestAnimationFrame(mark);
}

const areaOf = (size: number) => {
  const overlay = document.getElementById("game-ui") as HTMLElement;
  const { left, top, height } = overlay.getBoundingClientRect();
  const scaled = (size * height) / overlay.offsetHeight;
  return { left, top, width: scaled, height: scaled };
};

const samples = (box: string, sized: string, at: number): BendSample[] =>
  all(box).map((el) => sampleOf(el, el.closest<HTMLElement>(sized) ?? el, at));

async function step(deltaMS: number) {
  coordinator()?.onUpdate({ deltaMS });
  await flush();
  return frame();
}

async function rest(frames = 30) {
  for (let i = 0; i < 1000 && coordinator() && !coordinator()._finishedExecution; i += 1) {
    await step(16);
  }
  for (let i = 0; i < frames; i += 1) {
    await step(16);
  }
}

const click = () => coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));

async function watch(box: string, sized: string, ms: number): Promise<BendSample[][]> {
  const start = performance.now();
  const seen: BendSample[][] = [];
  let previous = start;
  while (performance.now() - start < ms) {
    const now = performance.now();
    await step(now - previous);
    previous = now;
    seen.push(samples(box, sized, performance.now() - start));
  }
  return seen;
}

async function advance(box: string, sized: string, ms: number): Promise<BendSample[][]> {
  await rest();
  requests.splice(0);
  const before = samples(box, sized, 0);
  click();
  return [before, ...(await watch(box, sized, ms))];
}

async function hurry(box: string, sized: string, after: number, ms: number): Promise<BendSample[][]> {
  await rest();
  click();
  const first = await watch(box, sized, after);
  click();
  click();
  return [...first, ...(await watch(box, sized, ms))];
}

async function turnRound(box: string, sized: string, below: number, ms: number): Promise<BendSample[][]> {
  await rest();
  click();
  const first: BendSample[][] = [];
  while (!first.at(-1)?.some(({ opacity }) => opacity < below)) {
    if (first.length > 300) {
      throw new Error("the fade never began");
    }
    first.push(...(await watch(box, sized, 1)));
  }
  click();
  return [...first, ...(await watch(box, sized, ms))];
}

const recordOf = (box: string) => {
  const records = booted.game.module.ui.state.styleImage ?? {};
  return all(box).map((el) => {
    const record = records[(el as unknown as { __sdId: string }).__sdId];
    const shows = (record?.shows ?? []) as { control: string; assets?: string[] }[];
    return shows.findLast((each) => each.control === "show")?.assets?.join(" ");
  });
};

const save = (): string => booted.game.saveHere().data;

const stepBack = async () => {
  await Promise.all([booted.game.rollBack("beat"), rest()]);
};

async function preview(line: number) {
  await booted.game.preview(MAIN_URI, line);
  await flush(30);
  await rest();
}

async function replay(before: number, line: number, box: string, sized: string, ms: number): Promise<BendSample[][]> {
  await preview(before);
  const { game, router } = booted;
  const checkpoint = game.save();
  await preview(line);
  requests.splice(0);
  game.load(checkpoint);
  await game.connect((message: unknown) => router.receive(structuredClone(message) as never));
  await game.preview(MAIN_URI, line, undefined, undefined, { playId: 1 });
  return watch(box, sized, ms);
}

(window as unknown as { styleBendProbe: unknown }).styleBendProbe = {
  boot,
  rest,
  click,
  watch,
  advance,
  hurry,
  turnRound,
  samples: (box: string, sized: string) => samples(box, sized, 0),
  recordOf,
  save,
  stepBack,
  preview,
  replay,
  sent: () => requests.map(({ method }) => method ?? ""),
  written: (target: string) => requests.filter(({ method, params }) => method === "ui/write-image" && params?.target === target),
  makeStartsLate: (ms: number) => {
    lateBy = ms;
  },
  lateStarts: () => lateStarts,
  numberFrames,
  numbered: () => Array.from(numbered, (sample) => sample ?? null),
  areaOf,
  letGo: () => letPageGo(booted),
};
