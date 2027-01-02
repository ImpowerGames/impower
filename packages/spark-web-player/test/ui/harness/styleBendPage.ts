import { AudioClockMessage } from "../../../../spark-engine/src/game/modules/audio/classes/messages/AudioClockMessage";
import { AudioClock } from "../../../src/app/AudioClock";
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
  drawn: number;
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

let answersAfter = 0;

const wordStarts: { line: number; resize?: number; motion?: number }[] = [];

function delayAnswers(game: BootedPlayer["game"]) {
  const { connection } = game;
  const receive = connection.receive.bind(connection);
  connection.receive = (message: unknown) => {
    const { result } = message as { result?: { line?: number } };
    if (typeof result?.line === "number") {
      wordStarts.push(result as (typeof wordStarts)[number]);
    }
    if (answersAfter > 0) {
      setTimeout(() => receive(message), answersAfter);
    } else {
      receive(message);
    }
  };
}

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
      delayAnswers(game);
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

const spin = (ms: number) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};

function slowNextLine(ms: number, when: "as it starts" | "as it is first drawn") {
  const marks = booted.ui._batchMarks;
  const { fired } = marks;
  marks.fired = (params: unknown) => {
    marks.fired = fired;
    fired.call(marks, params);
    if (when === "as it starts") {
      queueMicrotask(() => spin(ms));
    } else {
      requestAnimationFrame(() => spin(ms));
    }
  };
}

const ACTS = {
  click: () => click(),
  "two clicks": () => {
    click();
    coordinator().onUpdate({ deltaMS: 0 });
    click();
  },
  pause: () => booted.ui.onPause(),
  "step back": () => void stepBack(),
  stop: () => letPageGo(booted),
};

let missing = 0;

let missed = 0;

let heldAt = -1;

function whileHeld(act: keyof typeof ACTS) {
  heldAt = -1;
  const look = () => {
    if (booted.ui._unfired.pending) {
      heldAt = performance.now();
      ACTS[act]();
    } else {
      requestAnimationFrame(look);
    }
  };
  requestAnimationFrame(look);
}

function delaySound(ms: number) {
  const { app } = booted.ui;
  app.audioClock = new AudioClock(0, () => performance.now());
  app.emit(AudioClockMessage.type.notification(app.audioClock.setContext({ state: "running", currentTime: 0, outputLatency: ms / 1000 })));
}

const canvas = document.createElement("canvas");
canvas.width = 100;
canvas.height = 20;
const context = canvas.getContext("2d", { willReadFrequently: true })!;

const spanOf = (holder: Element): HTMLElement | undefined =>
  Array.from(holder.querySelectorAll<HTMLElement>(":scope > .image > .instance")).at(-1);

function wideness(holder: Element, span: Element | undefined = spanOf(holder)): number {
  const drawn = Array.from(span?.querySelector(":scope > .morph")?.shadowRoot?.querySelectorAll("canvas") ?? []);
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
  drawn: Math.round(frameTime.currentTime * 10_000) / 10,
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

const widest = (holder: Element): number =>
  Math.max(
    0,
    ...Array.from(holder.querySelectorAll(":scope > .image > .instance"))
      .filter((span) => Number(getComputedStyle(span).opacity) > 0)
      .map((span) => wideness(holder, span)),
  );

const uncovered = (el: HTMLElement): number => {
  const clip = getComputedStyle(el).clipPath;
  const [top = "0", right = top, , left = right] = clip.startsWith("inset(") ? clip.slice("inset(".length, -1).split(" ") : [];
  const cut = [right, left].reduce((sum, inset) => sum + parseFloat(inset) * (inset.endsWith("%") ? el.offsetWidth / 100 : 1), 0);
  return Math.max(0, el.offsetWidth - cut);
};

let numbered: NumberedSample[] = [];

const lineIn = (framed: string): NumberedSample["line"] => {
  const frame = all(framed)[0]!;
  const names = all(".speakername").filter((el) => !el.closest("[data-leaving]"));
  return {
    name: names.map((el) => el.textContent!.trim()).join(""),
    colour: getComputedStyle(frame).color,
    height: Math.round(frame.getBoundingClientRect().height * 100) / 100,
  };
};

function numberFrames(box: string, sized: string, busy = 0, plain?: string, framed?: string) {
  const wideOf = (holder: HTMLElement): number => {
    if (plain) {
      return Math.max(0, ...Array.from(holder.querySelectorAll<HTMLElement>(plain)).map(uncovered));
    }
    return holder.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ? widest(holder) : 0;
  };
  const marks = document.body.appendChild(document.createElement("div"));
  marks.style.cssText = `position: fixed; left: 0; top: ${NUMBER_TOP}px; display: flex; z-index: 9999`;
  const cells = Array.from({ length: NUMBER_BITS + 1 }, () => marks.appendChild(document.createElement("i")));
  const pulse = document.body.appendChild(document.createElement("i"));
  pulse.style.cssText = "position: fixed; left: 0; top: 0; height: 1px; visibility: hidden";
  numbered = [];
  let number = 0;
  new ResizeObserver(() => {
    const holder = all(box).at(-1);
    const el = holder?.closest<HTMLElement>(sized);
    if (holder && el && number > 0) {
      numbered[number] = {
        opacity: Number(getComputedStyle(el).opacity),
        wide: wideOf(holder),
        ...(framed ? { line: lineIn(framed) } : {}),
      };
    }
  }).observe(pulse);
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) => {
    const until = performance.now() + (data === number ? busy : 0);
    while (performance.now() < until);
  };
  const mark = () => {
    number += 1;
    pulse.style.width = `${1 + (number % 2)}px`;
    cells.forEach((cell, bit) => {
      cell.style.cssText = `width: ${NUMBER_CELL}px; height: ${NUMBER_CELL}px; background: ${(bit < NUMBER_BITS ? number >> bit : ~number) & 1 ? "#fff" : "#000"}`;
    });
    port2.postMessage(number);
    requestAnimationFrame(mark);
  };
  requestAnimationFrame(mark);
}

const fadesOf = (sized: string): { ticked: boolean }[] =>
  all(sized).flatMap((el) =>
    el
      .getAnimations()
      .filter(({ playState, effect }) => playState === "running" && Number(effect?.getComputedTiming().activeDuration) > 0)
      .map((animation) => ({ ticked: (animation.effect as KeyframeEffect).getKeyframes().some((keyframe) => "--page-tick" in keyframe) })),
  );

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

const stateOf = (box: string) =>
  all(box)
    .map((el) => [spanOf(el)?.getAttribute("image"), el.closest("[data-presence]")?.getAttribute("data-presence"), el.closest("[data-leaving]") != null].join())
    .join(";");

const HELD_FRAMES_MAX = 30;

async function missFramesAfter(state: string, box: string) {
  if (missing === 0 || stateOf(box) === state) {
    return;
  }
  const bends = () => all(box).map((el) => wideness(el)).join();
  const held = bends();
  for (let i = 0; i < HELD_FRAMES_MAX && bends() === held; i += 1) {
    await frame();
  }
  if (bends() === held) {
    return;
  }
  for (let i = 1; i < missing; i += 1) {
    await frame();
  }
  missed += missing;
}

const HELD_ONCE_MOVED = 10;

let sampleHeldFor = 0;

let heldSamples = 0;

function holdSample(box: string, wideAtStart: number) {
  if (sampleHeldFor === 0 || Math.abs(wideness(all(box)[0]!) - wideAtStart) < HELD_ONCE_MOVED) {
    return;
  }
  const until = performance.now() + sampleHeldFor;
  while (performance.now() < until);
  sampleHeldFor = 0;
  heldSamples += 1;
}

async function watch(box: string, sized: string, ms: number, atLeast = 0): Promise<BendSample[][]> {
  const wideAtStart = sampleHeldFor > 0 ? wideness(all(box)[0]!) : 0;
  const start = performance.now();
  const seen: BendSample[][] = [];
  let previous = start;
  while (performance.now() - start < ms || seen.length < atLeast) {
    const now = performance.now();
    const state = missing > 0 ? stateOf(box) : "";
    await step(now - previous);
    await missFramesAfter(state, box);
    previous = now;
    holdSample(box, wideAtStart);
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

async function settled(box: string, sized: string) {
  let still = 0;
  let before = "";
  for (let i = 0; still < 10; i += 1) {
    if (i === 1000) {
      throw new Error(`${box} never came to rest`);
    }
    const [[now]] = (await watch(box, sized, 1)) as [BendSample[]];
    const look = `${now?.opacity} ${now?.wide}`;
    still = now?.opacity === 1 && look === before ? still + 1 : 0;
    before = look;
  }
}

async function drawnUntil(done: (last: NumberedSample | undefined) => boolean, what: string) {
  const start = performance.now();
  let previous = start;
  while (!done(numbered.at(-1))) {
    const now = performance.now();
    if (now - start > 10_000) {
      throw new Error(`${what}; the last frame drawn was ${JSON.stringify(numbered.at(-1))}`);
    }
    await step(now - previous);
    previous = now;
  }
}

async function turnRound(from: number, to: number) {
  await rest();
  click();
  await drawnUntil((last) => coordinator()._finishedExecution && last!.opacity > from && last!.opacity < to, `no frame was drawn between ${from} and ${to} once the line had finished`);
  const leaving = all("[data-leaving]").length;
  click();
  await drawnUntil((last) => all("[data-leaving]").length === 0 && last!.opacity === 1, `what was leaving (${leaving}) did not come back`);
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

let checkpointsReport = true;

async function replay(before: number, line: number, box: string, sized: string, ms: number, atLeast = 0): Promise<BendSample[][]> {
  await preview(before);
  const { game, router } = booted;
  if (!checkpointsReport) {
    game.module.ui.state.styleImage = {};
  }
  const checkpoint = game.save();
  await preview(line);
  requests.splice(0);
  game.load(checkpoint);
  await game.connect((message: unknown) => router.receive(structuredClone(message) as never));
  await game.preview(MAIN_URI, line, undefined, undefined, { playId: 1 });
  return watch(box, sized, ms, atLeast);
}

(window as unknown as { styleBendProbe: unknown }).styleBendProbe = {
  boot,
  rest,
  click,
  watch,
  advance,
  hurry,
  settled,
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
  slowNextLine,
  wordStarts: () => wordStarts.splice(0),
  leaveReportsOut: () => {
    checkpointsReport = false;
  },
  makeSamplesMiss: (frames: number) => {
    missing = frames;
  },
  missedFrames: () => missed,
  makeSampleLate: (ms: number) => {
    sampleHeldFor = ms;
  },
  lateSamples: () => heldSamples,
  whileHeld,
  heldAt: () => heldAt,
  resume: () => booted.ui.onUnpause(),
  delaySound,
  makeAnswersLate: (ms: number) => {
    answersAfter = ms;
  },
  numberFrames,
  numbered: () => Array.from(numbered, (sample) => sample ?? null),
  areaOf,
  fadesOf,
  letGo: () => letPageGo(booted),
};
