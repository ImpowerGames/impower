import { EventMessage } from "../../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { bootPlayer, flush } from "./playerBoot";

interface Layout {
  name: string;
  presence: string | null;
  inFlow: boolean;
  height: number;
  letters: number;
  typed: number;
  text: string;
}

interface Sample {
  at: number;
  shown: string;
  frame: number;
  width: number;
  layouts: Layout[];
}

let game: any;
let ui: any;

const coordinator = () => game?._coordinator;

const shown = (): string =>
  ["dialogue", "action"]
    .flatMap((kind) => coordinator()?._instructions?.text?.[kind] ?? [])
    .map((event: any) => event.text)
    .join("");

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function tick(ms: number) {
  coordinator()?.onUpdate({ deltaMS: ms });
  await flush();
  ui.flushPendingBatch();
  await frame();
}

async function settle() {
  for (let i = 0; i < 10; i += 1) {
    await tick(0);
  }
  await flush(30);
}

async function start(source: string, css: string, frameStyle: string, fontLoadMs = 0) {
  ({ game, ui } = await bootPlayer(source, css, frameStyle, undefined, () => performance.now()));
  if (fontLoadMs > 0) {
    const assets = game.module.assets;
    const prepare = assets.prepareLayout.bind(assets);
    assets.prepareLayout = (name: string) => {
      const ready = prepare(name);
      return new Promise((resolve) => setTimeout(resolve, fontLoadMs)).then(() => ready);
    };
  }
  for (let i = 0; i < 10 && !shown(); i += 1) {
    await tick(0);
  }
  await settle();
  return finish();
}

function uiScale(): number {
  const overlay = document.getElementById("game-ui");
  const host = document.getElementById("game");
  if (!overlay || overlay.offsetHeight <= 0) {
    return 1;
  }
  const overlayScale = overlay.getBoundingClientRect().height / overlay.offsetHeight;
  const hostScale =
    host && host.offsetHeight > 0
      ? host.getBoundingClientRect().height / host.offsetHeight
      : 1;
  return hostScale > 0 && overlayScale > 0 ? overlayScale / hostScale : 1;
}

function sample(): Sample {
  const scale = uiScale();
  const box = document.querySelector<HTMLElement>("#game-ui .frame");
  return {
    at: performance.now(),
    shown: shown(),
    frame: box ? box.getBoundingClientRect().height / scale : NaN,
    width: box ? box.getBoundingClientRect().width / scale : NaN,
    layouts: Array.from(box?.children ?? []).map((child) => {
      const el = child as HTMLElement;
      const style = getComputedStyle(el);
      const letters = Array.from(el.querySelectorAll<HTMLElement>(".textletter"));
      return {
        name: el.className,
        presence: el.getAttribute("data-presence"),
        inFlow: style.display !== "none" && style.position !== "absolute" && style.position !== "fixed",
        height: el.getBoundingClientRect().height / scale,
        letters: letters.length,
        typed: letters.filter((letter) => {
          for (let node: HTMLElement | null = letter; node && node !== box; node = node.parentElement) {
            const look = getComputedStyle(node);
            if (look.display === "none" || look.visibility === "hidden" || Number(look.opacity) === 0) {
              return false;
            }
          }
          return true;
        }).length,
        text: Array.from(el.querySelectorAll<HTMLElement>("*"))
          .filter((node) => node.children.length === 0 && node.textContent)
          .map((node) => node.textContent)
          .join(""),
      };
    }),
  };
}

async function across(text: string) {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    await tick(20);
  }
  const frames: Sample[] = [sample()];
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  for (let i = 0; i < 300; i += 1) {
    await tick(16);
    const now = sample();
    frames.push(now);
    if (
      now.shown === text &&
      coordinator()?._finishedExecution &&
      now.layouts.length === 1 &&
      document.getAnimations().every((animation) => animation.playState !== "running")
    ) {
      break;
    }
  }
  return frames;
}

async function clickDuring(text: string) {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    await tick(20);
  }
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  for (let i = 0; i < 300 && sample().layouts.length < 2; i += 1) {
    await tick(16);
  }
  const during = sample();
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  await tick(0);
  await tick(0);
  return { during, after: sample(), text };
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

(window as unknown as { frameSwapProbe: unknown }).frameSwapProbe = {
  start,
  across,
  clickDuring,
  finish,
  sample,
};
