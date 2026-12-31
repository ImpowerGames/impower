import AnimationPlayer from "../../../../spark-dom/src/classes/AnimationPlayer";
import { movePictureState } from "../../../../spark-dom/src/utils/placePicture";
import { AudioClockMessage } from "../../../../spark-engine/src/game/modules/audio/classes/messages/AudioClockMessage";
import { EventMessage } from "../../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { AudioClock } from "../../../src/app/AudioClock";
import { bootPlayer, type BootedPlayer, flush, letGo as letPageGo } from "./playerBoot";

const MAIN_URI = "inmemory:///main.sd";

export interface Look {
  opacity: number;
  before: number;
  transform: string;
  translate: string;
  left: number;
  pictures: string[];
  drawn: number;
  drawnEach: number[];
  presence: string | null;
  speaker: string | null;
}

export interface Frame {
  at: number;
  looks: Look[];
  playing: boolean;
}

let game: any;
let ui: any;
let router: BootedPlayer["router"];
let send: unknown;
const coordinator = () => game?._coordinator;

export const player = () => ({ game, ui });

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

function look(el: HTMLElement): Look {
  const style = getComputedStyle(el);
  const spans = Array.from(el.querySelectorAll<HTMLElement>(".image > .instance"));
  const drawnOf = (span: HTMLElement) => {
    let product = 1;
    for (let node: HTMLElement | null = span; node && node.id !== "game-ui"; node = node.parentElement) {
      const own = getComputedStyle(node);
      product *= own.display === "none" || own.visibility === "hidden" ? 0 : Number(own.opacity);
    }
    return product;
  };
  return {
    opacity: Number(style.opacity),
    before: Number(getComputedStyle(el, "::before").opacity),
    transform: style.transform,
    translate: style.translate,
    left: el.getBoundingClientRect().left,
    pictures: spans.map((span) => {
      const own = getComputedStyle(span).backgroundImage;
      const inner = Array.from(span.querySelectorAll<HTMLElement>("*")).map(
        (child) => `${getComputedStyle(child).backgroundImage} ${child.getAttribute("src") ?? ""}`,
      );
      return [own, ...inner].join(" ").match(/example\.com\/(\w+)/)?.[1] ?? "?";
    }),
    drawn: Math.max(0, ...spans.map(drawnOf)),
    drawnEach: spans.map(drawnOf),
    presence: el.getAttribute("data-presence"),
    speaker: el.closest("[data-speaker]")?.getAttribute("data-speaker") ?? null,
  };
}

const looks = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`)).map(look);

export async function boot(
  source: string,
  css: string,
  play: boolean,
  beforeConnect?: (game: any) => void,
  replaces?: BootedPlayer,
) {
  ({ game, ui, router } = await bootPlayer(
    source,
    css,
    "position: relative; width: 640px; height: 480px;",
    undefined,
    () => performance.now(),
    play,
    (booting) => {
      const connect = booting.connect.bind(booting);
      booting.connect = (to: unknown, ...rest: unknown[]) => {
        send = to;
        return connect(to, ...rest);
      };
      beforeConnect?.(booting);
    },
    replaces,
  ));
}

export function holdLines(ms: number): void {
  ui.app.audioClock = new AudioClock(0, () => performance.now());
  const reading = ui.app.audioClock.setContext({ state: "running", currentTime: 0, outputLatency: ms / 1000 });
  ui.app.emit(AudioClockMessage.type.notification(reading));
}

export async function step(deltaMS: number) {
  coordinator()?.onUpdate({ deltaMS });
  await flush();
  return frame();
}

export async function rest(frames = 30) {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    await step(16);
  }
  for (let i = 0; i < frames; i += 1) {
    await step(16);
  }
}

export const lineOver = (): boolean => Boolean(coordinator()?._finishedExecution);

export const click = () =>
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));

async function record(selector: string, ms: number): Promise<Frame[]> {
  const start = performance.now();
  const frames: Frame[] = [];
  let previous = start;
  while (performance.now() - start < ms) {
    const now = await step(Math.max(1, performance.now() - previous));
    previous = now;
    frames.push({ at: now - start, looks: looks(selector), playing: Boolean(coordinator()?.playing) });
  }
  return frames;
}

let held: Animation[] = [];

async function advanceAndHold(selector: string, ms: number): Promise<Frame[]> {
  const frames = await advance(selector, ms);
  held = Array.from(document.querySelectorAll(`#game-ui ${selector}`))
    .flatMap((el) => el.getAnimations({ subtree: true }))
    .filter(({ playState }) => playState === "running");
  for (const animation of held) {
    animation.pause();
    animation.currentTime = ms;
  }
  await Promise.all(held.map(({ ready }) => ready));
  return frames;
}

async function resumeHeld(): Promise<void> {
  const resuming = held.splice(0);
  for (const animation of resuming) {
    animation.play();
  }
  await Promise.all(resuming.map(({ ready }) => ready));
}

async function advance(selector: string, ms: number): Promise<Frame[]> {
  await rest();
  await resumeHeld();
  const before = { at: 0, looks: looks(selector), playing: false };
  click();
  return [before, ...(await record(selector, ms))];
}

async function cut(selector: string, ms: number, after: number): Promise<Frame[]> {
  await advance(selector, ms);
  click();
  return record(selector, after);
}

export async function pause() {
  ui.onPause();
  await frame();
}

export async function pauseBriefly() {
  await pause();
  ui.onUnpause();
  await frame();
}

async function moveHiddenPicture(): Promise<void> {
  const overlay = document.getElementById("game-ui")!;
  const [from, to] = [document.createElement("div"), document.createElement("div")];
  to.id = "moved";
  overlay.append(from, to);
  const player = new AnimationPlayer({} as never);
  const [hide] = player.add({
    element: from,
    animations: [{ keyframes: [{ opacity: "0" }], timing: { duration: 0, fill: "both" } }] as never,
  });
  await player.play();
  movePictureState(from, to);
  (hide!.effect as KeyframeEffect).target = to;
  from.remove();
  await frame();
}

async function reconnect(selector: string, ms: number, after: number): Promise<{ frames: Frame[]; motionEnded: boolean }> {
  await advance(selector, ms);
  await game.connect(send);
  await flush(30);
  game.module.ui.sweepReconcile();
  game.module.ui.reveal();
  await flush(30);
  const frames = await record(selector, after);
  const motionEnded = await Promise.race([
    ui.motionEnded().then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1000)),
  ]);
  return { frames, motionEnded };
}

async function interrupt(selector: string, ms: number, target: string, picture: string): Promise<Frame[]> {
  const before = await advance(selector, ms);
  void game.module.ui.image.write(target, [{ control: "show", assets: [picture] }]);
  await flush(30);
  return [...before, ...(await record(selector, ms * 3))];
}

async function settles(target: string, sequence: unknown[], ms: number): Promise<boolean> {
  await rest();
  let settled = false;
  void game.module.ui.image.write(target, sequence).then(() => {
    settled = true;
  });
  await record(`.${target}`, ms);
  return settled;
}

export async function preview(line: number, selector: string): Promise<Look[]> {
  await game.preview(MAIN_URI, line);
  await flush(30);
  for (let i = 0; i < 30; i += 1) {
    coordinator()?.onUpdate({ deltaMS: 16 });
    await flush();
    ui.flushPendingBatch();
    await frame();
  }
  return looks(selector);
}

async function replayBeat(from: number, line: number, selector: string, ms: number): Promise<Frame[]> {
  await preview(from, selector);
  await game.preview(MAIN_URI, line, undefined, undefined, { playId: 1 });
  await flush();
  return record(selector, ms);
}

export async function stepBack(selector: string, during = false): Promise<Look[]> {
  if (!during) {
    await rest();
  }
  await Promise.all([game.rollBack("beat"), rest()]);
  return looks(selector);
}

export const save = (): string => game.saveHere().data;

export const letGo = (): void => letPageGo({ game, ui, router });

export async function loadSave(source: string, css: string, selector: string, during?: string): Promise<Look[]> {
  if (!during) {
    await rest();
  }
  const saved = during ?? save();
  const load = (loading: any) => {
    loading.context.system.previewing = undefined;
    if (!loading.loadToResume(saved)) {
      throw new Error("the save did not load");
    }
  };
  await boot(source, css, true, load, during ? { game, ui, router } : undefined);
  await rest();
  return looks(selector);
}

(window as unknown as { pictureProbe: unknown }).pictureProbe = {
  boot,
  rest,
  advance,
  advanceAndHold,
  cut,
  reconnect,
  interrupt,
  preview,
  replayBeat,
  stepBack,
  loadSave,
  looks,
  settles,
  pauseBriefly,
  moveHiddenPicture,
};
