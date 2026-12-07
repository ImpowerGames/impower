import { Game } from "../../../../spark-engine/src/game/core/classes/Game";
import { EventMessage } from "../../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { AssetCache } from "../../../src/app/assets/AssetCache";
import { AudioClock } from "../../../src/app/AudioClock";
import { Manager } from "../../../src/app/Manager";
import { MessageRouter } from "../../../src/app/MessageRouter";
import AssetManager from "../../../src/app/managers/AssetManager";
import UIManager from "../../../src/app/managers/UIManager";
import { SparkdownCompiler } from "../../../../sparkdown/src/compiler/classes/SparkdownCompiler";

const MAIN_URI = "inmemory:///main.sd";

class SilentManager extends Manager {
  override async onReceiveRequest(msg: { method: string }) {
    return msg.method.startsWith("audio/") || msg.method.startsWith("world/")
      ? { result: null }
      : undefined;
  }
}

interface EntrySample {
  text: string;
  classes: string[];
  top: number;
  bottom: number;
  height: number;
  visibility: string;
  opacity: number;
  translate: string;
  color: string;
  order: string;
  reserved: boolean;
  transitions: string[];
  layoutMoving: boolean;
}

interface Sample {
  shown: string;
  stream: { top: number; bottom: number; height: number };
  entries: EntrySample[];
}

let game: any;
let ui: any;

const flush = async (rounds = 10) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

const coordinator = () => game?._coordinator;

const shown = (): string =>
  (coordinator()?._instructions?.text?.["dialogue"] ?? []).map((event: any) => event.text).join("");

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function tick(ms: number) {
  coordinator()?.onUpdate({ deltaMS: ms });
  await flush();
  ui.flushPendingBeat();
  await frame();
}

function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN_URI } }).program;
}

async function start(source: string, css: string, frame: string) {
  const program = compile(source);
  document.body.innerHTML = `<style>${css}</style><spark-web-player><div id="game" style="${frame}"><div id="game-ui" style="position: absolute; inset: 0;"></div></div></spark-web-player>`;
  const overlay = document.getElementById("game-ui") as HTMLElement;
  const pending: Function[] = [];
  game = new Game({
    program,
    previewFrom: { file: MAIN_URI, line: 0 },
    composeBeats: true,
    now: () => 0,
    setTimeout: ((fn: Function, ms?: number, ...args: unknown[]) => {
      if (ms != null && ms > 0) {
        pending.push(() => fn(...args));
        return pending.length;
      }
      fn(...args);
      return 0;
    }) as never,
  } as never);
  game.module.ui._reactive = true;
  let router: MessageRouter;
  const app: any = {
    overlay,
    emit: (message: unknown) => game.connection.receive(structuredClone(message)),
    assetCache: new AssetCache({
      createImage: () => {
        const target: any = { onload: null, onerror: null, naturalWidth: 10, naturalHeight: 10 };
        let src = "";
        Object.defineProperty(target, "src", {
          get: () => src,
          set: (value: string) => {
            src = value;
            queueMicrotask(() => target.onload?.call(target, {}));
          },
        });
        return target;
      },
    }),
    audioClock: new AudioClock(0, () => 0),
    audio: { decodeAudioBuffer: async () => null, playingKeys: () => [] },
  };
  app.answer = (message: unknown, work: Promise<unknown>) => router.answer(message as never, work as never);
  ui = new UIManager(app);
  const assets = new AssetManager(app);
  void assets.onInit();
  const silent = new SilentManager(app);
  router = new MessageRouter(
    () => [ui, assets, silent] as never,
    (message) => game.connection.receive(structuredClone(message)),
  );
  await game.connect((msg: unknown) => router.receive(structuredClone(msg) as never));
  await flush(30);
  watchMotion();
  game.module.ui.sweepReconcile();
  await flush(30);
  game.context.system.previewing = undefined;
  game.start();
  await flush(30);
  for (let i = 0; i < 10 && !shown(); i += 1) {
    await tick(0);
  }
  await settle();
}

async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await tick(0);
  }
  await flush(30);
}

async function click() {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    await tick(20);
  }
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  await settle();
}

const isLayoutMotion = (animation: Animation) =>
  !(animation instanceof CSSTransition) && !(animation instanceof CSSAnimation);

const entriesOf = () =>
  Array.from(document.querySelector<HTMLElement>("#game-ui .stream")?.children ?? []) as HTMLElement[];

const textOf = (entry: Element) => entry.querySelector(":scope > .text")?.textContent ?? "";

function framesOf(animations: Animation[], redraw = () => {}): Sample[] {
  const end = Math.max(
    ...animations.map((animation) => Number(animation.effect?.getComputedTiming().endTime ?? 0)),
  );
  const frames = [0, end / 2, end].map((time) => {
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = time;
    }
    redraw();
    return sample();
  });
  for (const animation of animations) {
    animation.currentTime = 0;
    animation.play();
  }
  return frames;
}

let recording: { moves: Sample[][] } | undefined;

function watchMotion() {
  const motion = ui._layoutMotion;
  const play = motion.play.bind(motion);
  motion.play = (boxes: unknown) => {
    play(boxes);
    const moving = entriesOf().flatMap((entry) => entry.getAnimations().filter(isLayoutMotion));
    if (recording && moving.length > 0) {
      recording.moves.push(framesOf(moving, () => motion.update()));
    }
  };
}

async function line(text: string) {
  recording = { moves: [] };
  const record = recording;
  for (let elapsed = 0; elapsed < 30000 && shown() !== text; elapsed += 20) {
    await tick(20);
  }
  if (shown() !== text) {
    throw new Error(`never reached "${text}", at "${shown()}"`);
  }
  let arrival: Sample[] = [];
  for (let i = 0; i < 200; i += 1) {
    const entry = entriesOf().find((el) => textOf(el) === text);
    if (entry && getComputedStyle(entry).visibility === "visible") {
      const transitions = entry.getAnimations().filter((animation) => animation instanceof CSSTransition);
      arrival = transitions.length > 0 ? framesOf(transitions) : [sample()];
      break;
    }
    await tick(20);
  }
  const settled = await finish();
  recording = undefined;
  return { moves: record.moves, arrival, settled };
}

async function finish() {
  for (const animation of document.getAnimations()) {
    if (Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))) {
      animation.finish();
    }
  }
  await settle();
  return sample();
}

function sample(): Sample {
  const stream = document.querySelector<HTMLElement>("#game-ui .stream")!;
  const box = stream.getBoundingClientRect();
  return {
    shown: shown(),
    stream: { top: box.top, bottom: box.bottom, height: box.height },
    entries: entriesOf().map((entry) => {
      const rect = entry.getBoundingClientRect();
      const style = getComputedStyle(entry);
      return {
        text: textOf(entry),
        classes: [...entry.classList],
        top: rect.top,
        bottom: rect.bottom,
        height: rect.height,
        visibility: style.visibility,
        opacity: Number(style.opacity),
        translate: style.translate,
        color: style.color,
        order: style.order,
        reserved: entry.hasAttribute("data-stream-reserved"),
        transitions: entry
          .getAnimations()
          .flatMap((animation) => (animation instanceof CSSTransition ? [animation.transitionProperty] : [])),
        layoutMoving: entry.getAnimations().some(isLayoutMotion),
      };
    }),
  };
}

async function until(text: string) {
  for (let elapsed = 0; elapsed < 30000 && shown() !== text; elapsed += 20) {
    await tick(20);
  }
  if (shown() !== text) {
    throw new Error(`never reached "${text}", at "${shown()}"`);
  }
  return finish();
}

async function evaluate(fn: string) {
  game.story.EvaluateFunction(fn, []);
  game.module.ui.refreshLayouts();
  await settle();
  return sample();
}

function hiddenMove(markup: string) {
  const overlay = document.getElementById("game-ui")!;
  const holder = document.createElement("div");
  holder.innerHTML = markup;
  overlay.append(holder);
  const card = holder.querySelector<HTMLElement>("#card")!;
  const boxes = ui.measureLayouts({ time: 0 }, []);
  card.style.visibility = "visible";
  card.style.left = "100px";
  ui._layoutMotion.play(boxes);
  const animations = card.getAnimations().filter(isLayoutMotion);
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = 0;
  }
  ui._layoutMotion.update();
  const result = { measured: Boolean(boxes?.has(card)), animations: animations.length, left: card.getBoundingClientRect().left - holder.getBoundingClientRect().left };
  for (const animation of animations) {
    animation.finish();
  }
  holder.remove();
  return result;
}

const scrollerOf = () => {
  const stream = document.querySelector<HTMLElement>("#game-ui .stream")!;
  return ["auto", "scroll"].includes(getComputedStyle(stream).overflowY) ? stream : stream.parentElement!;
};

interface ScrollSample {
  shown: string;
  top: number;
  height: number;
  client: number;
  atEnd: boolean;
  entries: { text: string; top: number; bottom: number; visibility: string; reserved: boolean }[];
}

function scrolled(): ScrollSample {
  const el = scrollerOf();
  const box = el.getBoundingClientRect();
  return {
    shown: shown(),
    top: el.scrollTop,
    height: el.scrollHeight,
    client: el.clientHeight,
    atEnd: el.scrollHeight - el.scrollTop - el.clientHeight <= 1,
    entries: entriesOf().map((entry) => {
      const rect = entry.getBoundingClientRect();
      return {
        text: textOf(entry),
        top: rect.top - box.top,
        bottom: rect.bottom - box.top,
        visibility: getComputedStyle(entry).visibility,
        reserved: entry.hasAttribute("data-stream-reserved"),
      };
    }),
  };
}

async function still() {
  const el = scrollerOf();
  let last = Number.NaN;
  let steady = 0;
  for (let i = 0; i < 300 && steady < 5; i += 1) {
    await frame();
    steady = el.scrollTop === last ? steady + 1 : 0;
    last = el.scrollTop;
  }
  return scrolled();
}

async function read(top: number) {
  const el = scrollerOf();
  el.dispatchEvent(new WheelEvent("wheel", { deltaY: top - el.scrollTop }));
  el.scrollTo({ top, behavior: "instant" });
  return still();
}

function streamEntry(index: number, text: string) {
  const el = scrollerOf();
  const stream = document.querySelectorAll<HTMLElement>("#game-ui .stream")[index]!;
  const entry = Array.from(stream.children).find((child) => textOf(child) === text);
  return {
    scrollTop: el.scrollTop,
    top: entry ? entry.getBoundingClientRect().top - el.getBoundingClientRect().top : null,
    visibility: entry ? getComputedStyle(entry).visibility : null,
    reserved: stream.querySelectorAll(":scope > [data-stream-reserved]").length,
  };
}

function box(selector: string) {
  const el = scrollerOf();
  const target = document.querySelector<HTMLElement>(`#game-ui ${selector}`);
  return {
    scrollTop: el.scrollTop,
    atEnd: el.scrollHeight - el.scrollTop - el.clientHeight <= 1,
    top: target ? target.getBoundingClientRect().top - el.getBoundingClientRect().top : null,
  };
}

async function hide(index: number, text: string) {
  const stream = document.querySelectorAll<HTMLElement>("#game-ui .stream")[index]!;
  const entry = Array.from(stream.children).find((child) => textOf(child) === text) as HTMLElement;
  entry.style.display = "none";
  return still();
}

async function resize(height: number) {
  const rule = document.createElement("style");
  rule.textContent = `#game-ui .thread { height: ${height}px !important; }`;
  document.head.append(rule);
  return still();
}

async function quiet(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return still();
}

async function hostScroll(top: number) {
  scrollerOf().scrollTo({ top, behavior: "instant" });
  return still();
}

async function wheelThenHold(deltaY: number) {
  const el = scrollerOf();
  el.dispatchEvent(new WheelEvent("wheel", { deltaY }));
  el.scrollTop += deltaY;
  (el as any).__sdFollow.hold();
  const held = el.scrollTop;
  return { held, settled: await still() };
}

async function wheel(deltaY: number) {
  scrollerOf().dispatchEvent(new WheelEvent("wheel", { deltaY }));
  return still();
}

async function follow(text: string) {
  const samples: ScrollSample[] = [];
  const landed = () =>
    entriesOf().some((el) => textOf(el) === text && getComputedStyle(el).visibility === "visible");
  for (let elapsed = 0; elapsed < 60000 && !landed(); elapsed += 20) {
    await tick(20);
    samples.push(scrolled());
  }
  if (!landed()) {
    throw new Error(`never landed "${text}", at "${shown()}"`);
  }
  await finish();
  samples.push(await still());
  return samples;
}

(window as unknown as { stackProbe: unknown }).stackProbe = {
  streamEntry,
  box,
  wheel,
  hostScroll,
  wheelThenHold,
  quiet,
  hide,
  resize,
  scrolled,
  still,
  read,
  follow,
  hiddenMove,
  evaluate,
  until,
  start,
  tick,
  line,
  click,
  settle,
  finish,
  sample,
};
