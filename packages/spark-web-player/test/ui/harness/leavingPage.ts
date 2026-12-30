import { boot, click, holdLines, letGo, loadSave, pause, player, preview, rest, save, step, stepBack } from "./pictureOpacityPage";
import { uiScale } from "./playerBoot";
import { findTargets } from "../../../src/app/managers/BatchPage";

export interface Seen {
  id: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  shown: number;
  letters: number;
  color: string;
  position: string;
  presence: string | null;
  leaving: boolean;
  inert: boolean;
  clip: string;
}

export interface Moment {
  at: number;
  seen: Record<string, Seen[]>;
}

const elements = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`));

const shownOf = (el: HTMLElement): number => {
  let shown = 1;
  for (let node: HTMLElement | null = el; node && node.id !== "game-ui"; node = node.parentElement) {
    const style = getComputedStyle(node);
    shown *= style.display === "none" || style.visibility === "hidden" ? 0 : Number(style.opacity);
  }
  return shown;
};

const lettersOf = (el: HTMLElement): number => {
  let letters = 0;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    letters += shownOf(node.parentElement!) > 0 ? (node.textContent?.trim().length ?? 0) : 0;
  }
  return letters;
};

function see(el: HTMLElement): Seen {
  const scale = uiScale();
  const style = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  return {
    id: String((el as any).__sdId),
    text: el.textContent ?? "",
    x: box.left / scale,
    y: box.top / scale,
    width: box.width / scale,
    height: box.height / scale,
    opacity: Number(style.opacity),
    shown: shownOf(el),
    letters: lettersOf(el),
    color: style.color,
    position: style.position,
    presence: el.getAttribute("data-presence"),
    leaving: el.closest("[data-leaving]") != null,
    inert: el.closest("[inert]") != null,
    clip: style.clipPath,
  };
}

const moment = (selectors: readonly string[], at: number): Moment => ({
  at,
  seen: Object.fromEntries(selectors.map((selector) => [selector, elements(selector).map(see)])),
});

async function watch(selectors: string[], ms: number): Promise<Moment[]> {
  const start = performance.now();
  const moments: Moment[] = [];
  let previous = start;
  while (performance.now() - start < ms) {
    const now = performance.now();
    await step(now - previous);
    previous = now;
    moments.push(moment(selectors, performance.now() - start));
  }
  return moments;
}

async function press(selectors: string[], ms: number): Promise<Moment[]> {
  const before = moment(selectors, 0);
  click();
  return [before, ...(await watch(selectors, ms))];
}

async function pressInParts(selectors: string[], old: string, next: string, parts: number[]): Promise<{ moments: Moment[]; starts: number[] }> {
  const moments = [moment(selectors, 0)];
  const start = Number(document.timeline.currentTime);
  const look = async () => {
    const drawn = await step(16);
    moments.push(moment(selectors, drawn - start));
  };
  const lookUntil = async (done: () => boolean, what: string) => {
    for (let i = 0; !done(); i += 1) {
      if (i === 300) {
        throw new Error(what);
      }
      await look();
    }
  };
  const leaves = () => elements(old).some((el) => el.closest("[data-leaving]"));
  const stands = () => elements(next).some((el) => !el.closest("[data-leaving]") && el.getClientRects().length > 0);
  const endOf = (animation: Animation) => Number(animation.effect?.getComputedTiming().endTime);
  click();
  await lookUntil(() => leaves() && stands(), `${old} and ${next} were never on the page together`);
  const held = document.getAnimations().filter((animation) => animation.playState !== "finished" && Number.isFinite(endOf(animation)));
  await Promise.all(held.map((animation) => animation.ready));
  const starts = held.map((animation) => Number(animation.startTime));
  held.forEach((animation) => animation.pause());
  const longest = Math.max(...held.map(endOf));
  for (const time of [...parts.map((part) => part * longest), longest]) {
    for (const animation of held) {
      if (time < endOf(animation)) {
        animation.currentTime = time;
      } else {
        animation.finish();
      }
    }
    await look();
  }
  await lookUntil(() => !leaves(), `${old} never left the page`);
  await settled();
  await look();
  return { moments, starts };
}

const unfinished = () =>
  document
    .getAnimations()
    .some((animation) => animation.playState !== "finished" && Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)));

async function settled(): Promise<void> {
  await rest(1);
  for (let i = 0; player().ui.batchWaiting || unfinished(); i += 1) {
    if (i === 600) {
      throw new Error("the page never came to rest");
    }
    await step(16);
  }
  for (let i = 0; i < 5; i += 1) {
    await step(16);
  }
}

async function arrived(selector: string): Promise<void> {
  for (let i = 0; !elements(selector).some((el) => shownOf(el) === 1); i += 1) {
    if (i === 600) {
      throw new Error(`${selector} was never fully shown`);
    }
    await step(16);
  }
  await settled();
}

function paint(selector: string, color: string): void {
  for (const el of elements(selector)) {
    el.style.background = color;
  }
}

async function freezeWhenOver(selector: string, by?: string): Promise<{ x: number; y: number; old: number }> {
  for (let i = 0; i < 300; i += 1) {
    await step(16);
    const [first, second] = by ? [elements(selector)[0], elements(by)[0]] : elements(selector);
    if (first?.closest("[data-leaving]") && second?.getClientRects().length && Number(getComputedStyle(second).opacity) === 1) {
      const old = Number(getComputedStyle(first).opacity);
      document.getAnimations().forEach((animation) => animation.pause());
      const box = first.getBoundingClientRect();
      const over = second.getBoundingClientRect();
      if (Math.abs(box.left - over.left) > 1) {
        throw new Error(`the old one is at ${box.left} and the new one at ${over.left}`);
      }
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, old };
    }
  }
  throw new Error("the new one never covered the old one");
}

async function freezeBoth(leaving: string, arriving: string): Promise<{ x: number; y: number } | undefined> {
  for (let i = 0; i < 300; i += 1) {
    await step(16);
    const old = elements(leaving).find((el) => el.closest("[data-leaving]"));
    const next = elements(arriving).find((el) => !el.closest("[data-leaving]") && el.getClientRects().length > 0);
    if (old && next) {
      document.getAnimations().forEach((animation) => animation.pause());
      const [a, b] = [old.getBoundingClientRect(), next.getBoundingClientRect()];
      const [left, right] = [Math.max(a.left, b.left), Math.min(a.right, b.right)];
      const [top, bottom] = [Math.max(a.top, b.top), Math.min(a.bottom, b.bottom)];
      if (right - left < 4 || bottom - top < 4) {
        throw new Error(`they do not meet: ${left} to ${right}, ${top} to ${bottom}`);
      }
      return { x: left + 2, y: top + 2 };
    }
  }
  return undefined;
}

const marked = () => document.querySelectorAll("#game-ui [data-leaving]").length;

const named = (target: string) => findTargets(document.querySelector("#game-ui")!, target).map((el) => el.textContent);

async function scrollBy(selector: string, by: number): Promise<void> {
  elements(selector)[0]!.scrollTop += by;
  await step(16);
}

const under = (x: number, y: number): string => String((document.elementFromPoint(x, y)?.closest(".actor") as any)?.__sdId);

(window as unknown as { leavingProbe: unknown }).leavingProbe = {
  boot,
  holdLines,
  settled,
  arrived,
  watch,
  press,
  pressInParts,
  paint,
  freezeWhenOver,
  freezeBoth,
  marked,
  under,
  named,
  scrollBy,
  preview,
  stepBack,
  save,
  loadSave,
  letGo,
  pause,
};
