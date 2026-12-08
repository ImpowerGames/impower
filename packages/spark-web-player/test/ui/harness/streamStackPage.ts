import { EventMessage } from "../../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { bootPlayer, flush } from "./playerBoot";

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

async function start(source: string, css: string, frame: string) {
  ({ game, ui } = await bootPlayer(source, css, frame, (booted) => {
    ui = booted;
    watchMotion();
  }));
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

(window as unknown as { stackProbe: unknown }).stackProbe = {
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
