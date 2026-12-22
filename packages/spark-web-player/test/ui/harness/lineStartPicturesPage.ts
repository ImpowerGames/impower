import { EventMessage } from "../../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { bootPlayer, flush } from "./playerBoot";

interface Sample {
  at: number;
  background: string;
  old: boolean;
  letters: number;
  location: string;
  caption: string;
  name: string;
}

let game: any;

const coordinator = () => game?._coordinator;

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

const visible = (el: Element): boolean => {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
  }
  return true;
};

const shownText = (selector: string): string => {
  const walker = document.createTreeWalker(document.getElementById("game-ui")!, NodeFilter.SHOW_TEXT);
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement!;
    if (parent.closest(selector) && visible(parent)) {
      text += node.textContent ?? "";
    }
  }
  return text.trim();
};

function sample(at: number, before: string): Sample {
  const layers = Array.from(document.querySelectorAll<HTMLElement>("#game-ui .backdrop *")).map(
    (el) => `${getComputedStyle(el).backgroundImage} ${el.getAttribute("src") ?? ""}`,
  );
  const old = shownText(".dialogue") === before;
  return {
    at,
    background: ["dawn", "dusk"].filter((name) => layers.some((layer) => layer.includes(name))).join("+"),
    old,
    letters: old ? 0 : shownText(".dialogue, .action").length,
    location: shownText(".location"),
    caption: shownText(".caption"),
    name: shownText(".speakername"),
  };
}

async function boot(source: string, css: string) {
  ({ game } = await bootPlayer(
    source,
    css,
    "position: relative; width: 640px; height: 480px;",
    undefined,
    () => performance.now(),
    true,
  ));
}

async function step(deltaMS: number) {
  coordinator()?.onUpdate({ deltaMS });
  await flush();
  return frame();
}

async function advance(before: string, ms: number): Promise<Sample[]> {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    await step(16);
  }
  for (let i = 0; i < 30; i += 1) {
    await step(16);
  }
  const start = performance.now();
  const samples = [sample(0, before)];
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  let previous = start;
  while (performance.now() - start < ms) {
    const now = await step(Math.max(1, performance.now() - previous));
    previous = now;
    samples.push(sample(now - start, before));
  }
  return samples;
}

(window as unknown as { lineStartProbe: unknown }).lineStartProbe = { boot, advance };
