import { EventMessage } from "../../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { bootPlayer, flush, type BootedPlayer } from "./playerBoot";

let player: BootedPlayer;

const chosen: string[] = [];

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

export interface Look {
  background: string;
  image: string;
  border: string;
  color: string;
  size: string;
  position: string;
  display: string;
  shadow: string;
  outline: string;
  tint: string;
  tintSize: [number, number];
  before: string;
  spin: string;
  after: string;
  afterShown: string;
  box: { x: number; y: number; width: number; height: number };
}

function settle(): void {
  for (const animation of document.getAnimations()) {
    if (Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))) {
      animation.finish();
    }
  }
}

function look(selector: string): Look | undefined {
  settle();
  const el = document.querySelector<HTMLElement>(`#game-ui ${selector}`);
  if (!el) {
    return undefined;
  }
  const style = getComputedStyle(el);
  const before = getComputedStyle(el, "::before");
  const after = getComputedStyle(el, "::after");
  const box = el.getBoundingClientRect();
  const side = (names: string[]) => names.reduce((sum, name) => sum + (Number.parseFloat(before.getPropertyValue(name)) || 0), 0);
  return {
    background: style.backgroundColor,
    image: style.backgroundImage,
    border: style.borderTopColor,
    color: style.color,
    size: style.fontSize,
    position: style.position,
    display: style.display,
    shadow: style.boxShadow,
    outline: `${style.outlineStyle} ${style.outlineWidth}`,
    tint: `${before.backgroundColor} ${before.opacity}`,
    tintSize: [side(["width", "border-left-width", "border-right-width"]), side(["height", "border-top-width", "border-bottom-width"])],
    before: before.content,
    spin: before.animationName,
    after: after.content,
    afterShown: after.opacity,
    box: { x: box.x, y: box.y, width: el.offsetWidth, height: el.offsetHeight },
  };
}

async function step(): Promise<void> {
  player.game._coordinator?.onUpdate({ deltaMS: 50 });
  await flush();
  player.ui.flushPendingBatch();
  await frame();
}

async function run(frames: number): Promise<void> {
  for (let i = 0; i < frames; i += 1) {
    await step();
    settle();
  }
}

async function play(frames: number): Promise<void> {
  for (let i = 0; i < frames; i += 1) {
    await step();
  }
}

async function until(selector: string): Promise<void> {
  while (!document.querySelector(`#game-ui ${selector}`)) {
    await step();
    settle();
  }
  await run(3);
}

async function boot(source: string, css: string, width: number, height: number, plays = true): Promise<void> {
  player = await bootPlayer(
    source,
    css,
    `position: relative; width: ${width}px; height: ${height}px; background: #000;`,
    undefined,
    () => performance.now(),
    plays,
  );
  const choose = player.ui.chooseSettledPictures.bind(player.ui);
  player.ui.chooseSettledPictures = (...args: unknown[]) => {
    const writes = choose(...args);
    for (const write of writes) {
      chosen.push(...write.params.instructions.map((instruction: any) => instruction.content.imageNames));
    }
    return writes;
  };
  await run(20);
}

async function open(name: string): Promise<void> {
  void player.game.module.ui.openLayout(name);
  await flush(30);
  await run(20);
}

async function click(): Promise<void> {
  player.game._coordinator?.onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  await flush();
}

const inline = (selector: string): string[] =>
  Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`), (el) => el.style.cssText);

const sheets = (): string[] => Array.from(document.querySelectorAll("#game-ui style"), (el) => el.textContent ?? "");

(window as unknown as { styleRanks: unknown }).styleRanks = {
  boot,
  run,
  play,
  until,
  open,
  click,
  look,
  inline,
  sheets,
  chosen: () => chosen,
  player: () => player,
};
