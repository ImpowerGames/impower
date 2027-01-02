import { EventMessage } from "../../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { bootPlayer, flush } from "./playerBoot";

const MAIN_URI = "inmemory:///main.sd";

interface Moving {
  owner: string;
  property: string;
  duration: number;
  currentTime: number;
}

interface Sample {
  shown: string;
  colors: string[];
  opacities: string[];
  moving: Moving[];
}

let game: any;
let ui: any;
let router: any;

const coordinator = () => game?._coordinator;

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const shown = (): string =>
  Array.from(document.querySelectorAll<HTMLElement>("#game-ui .dialogue > .content, #game-ui .action > .content"))
    .map((el) => el.textContent ?? "")
    .join("");

function moving(): Moving[] {
  return document.getAnimations().flatMap((animation) => {
    const property = (animation as CSSTransition).transitionProperty;
    const duration = Number(animation.effect?.getComputedTiming().duration);
    if (typeof property !== "string" || !(duration > 0) || animation.playState !== "running") {
      return [];
    }
    const target = (animation.effect as KeyframeEffect | null)?.target as Element | null;
    return [{ owner: target?.className ?? "", property, duration, currentTime: Number(animation.currentTime ?? 0) }];
  });
}

function sample(): Sample {
  return {
    shown: shown(),
    colors: Array.from(document.querySelectorAll<HTMLElement>("#game-ui .frame")).map(
      (el) => getComputedStyle(el).backgroundColor,
    ),
    opacities: Array.from(document.querySelectorAll<HTMLElement>("#game-ui .speakername")).map(
      (el) => getComputedStyle(el).opacity,
    ),
    moving: moving(),
  };
}

async function record(frames: number): Promise<Sample[]> {
  const samples: Sample[] = [sample()];
  for (let i = 0; i < frames; i += 1) {
    coordinator()?.onUpdate({ deltaMS: 16 });
    await flush();
    ui.flushPendingBatch();
    await frame();
    samples.push(sample());
  }
  return samples;
}

async function boot(source: string, css: string, play: boolean) {
  ({ game, ui, router } = await bootPlayer(
    source,
    css,
    "position: relative; width: 640px; height: 480px;",
    undefined,
    () => performance.now(),
    play,
  ));
}

async function preview(line: number, frames = 30): Promise<Sample[]> {
  await game.preview(MAIN_URI, line);
  await flush(30);
  return record(frames);
}

async function replay(line: number, ms = 800): Promise<Sample[]> {
  await game.preview(MAIN_URI, line, undefined, undefined, { playId: 1 });
  await flush(10);
  const samples: Sample[] = [sample()];
  const start = performance.now();
  let previous = start;
  while (performance.now() - start < ms) {
    const now = (await frame()) as number;
    coordinator()?.onUpdate({ deltaMS: Math.max(1, now - previous) });
    previous = now;
    await flush();
    ui.flushPendingBatch();
    samples.push(sample());
  }
  return samples;
}

async function replayShown(before: number, line: number, ms = 800): Promise<Sample[]> {
  await preview(before);
  const checkpoint = game.save();
  await preview(line);
  game.load(checkpoint);
  await game.connect((message: unknown) => router.receive(structuredClone(message)));
  return replay(line, ms);
}

async function route(line: number) {
  game.setStartFrom({ file: MAIN_URI, line });
  game.simulate();
  await game.connect((message: unknown) => router.receive(structuredClone(message)));
}

async function replayRouted(line: number, ms = 800): Promise<Sample[]> {
  await route(line);
  await game.preview(MAIN_URI, line);
  game.module.ui.sweepReconcile();
  await flush(30);
  await record(30);
  await route(line);
  return replay(line, ms);
}

async function advance(frames = 60): Promise<Sample[]> {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    coordinator()?.onUpdate({ deltaMS: 20 });
    await flush();
    ui.flushPendingBatch();
    await frame();
  }
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  return record(frames);
}

(window as unknown as { settledPreviewProbe: unknown }).settledPreviewProbe = {
  boot,
  preview,
  replay,
  replayShown,
  replayRouted,
  advance,
  sample,
};
