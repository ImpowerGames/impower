import { bootPlayer, flush } from "./playerBoot";

interface Box {
  top: number;
  bottom: number;
  height: number;
}

interface Sample {
  shown: string;
  handset: Box;
  compose: Box;
  draft: Box & {
    visibility: string;
    opacity: number;
    presence: string | null;
    marker: string | null;
    text: string;
    lines: number;
    letters: number;
    typed: number;
  };
  rule: { visibility: string };
  before: { visibility: string };
  messages: (Box & { text: string; letters: number; typed: number })[];
  entries: { text: string; visibility: string; letters: number; typed: number }[];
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
  ui.flushPendingBatch();
  await frame();
}

async function start(source: string, css: string, frameStyle: string, browserClock = false) {
  ({ game, ui } = await bootPlayer(
    source,
    css,
    frameStyle,
    undefined,
    browserClock ? () => performance.now() : undefined,
  ));
  for (let i = 0; i < 10 && !shown(); i += 1) {
    await tick(0);
  }
  for (let i = 0; i < 10; i += 1) {
    await tick(0);
  }
  await flush(30);
  return sample();
}

const boxOf = (el: Element | null): Box => {
  const rect = el?.getBoundingClientRect();
  return { top: rect?.top ?? NaN, bottom: rect?.bottom ?? NaN, height: rect?.height ?? NaN };
};

function sample(): Sample {
  const root = document.getElementById("game-ui")!;
  const draft = root.querySelector<HTMLElement>(".draft");
  const text = draft?.querySelector<HTMLElement>(":scope > .text") ?? null;
  const style = draft ? getComputedStyle(draft) : undefined;
  const lineHeight = text ? parseFloat(getComputedStyle(text).lineHeight) : NaN;
  return {
    shown: shown(),
    handset: boxOf(root.querySelector(".handset")),
    compose: boxOf(root.querySelector(".compose")),
    draft: {
      ...boxOf(draft),
      visibility: style?.visibility ?? "",
      opacity: Number(style?.opacity ?? NaN),
      presence: draft?.getAttribute("data-presence") ?? null,
      marker: draft?.getAttribute("data-held-room") ?? null,
      text: text?.textContent ?? "",
      lines: text ? Math.round(text.getBoundingClientRect().height / lineHeight) : 0,
      letters: draft?.querySelectorAll(".text_letter").length ?? 0,
      typed: Array.from(draft?.querySelectorAll<HTMLElement>(".text_letter") ?? []).filter(
        (letter) => Number(getComputedStyle(letter).opacity) > 0,
      ).length,
    },
    rule: {
      visibility: (() => {
        const rule = draft?.querySelector<HTMLElement>(":scope > .rule");
        return rule ? getComputedStyle(rule).visibility : "";
      })(),
    },
    before: { visibility: draft ? getComputedStyle(draft, "::before").visibility : "" },
    messages: Array.from(root.querySelectorAll<HTMLElement>(".thread > *"))
      .filter((el) => getComputedStyle(el).visibility === "visible")
      .map((el) => {
        const letters = Array.from(el.querySelectorAll<HTMLElement>(".text_letter"));
        return {
          ...boxOf(el),
          text: el.querySelector(":scope > .text")?.textContent ?? "",
          letters: letters.length,
          typed: letters.filter((letter) => Number(getComputedStyle(letter).opacity) > 0).length,
        };
      }),
    entries: Array.from(root.querySelectorAll<HTMLElement>(".thread > *")).map((el) => {
      const letters = Array.from(el.querySelectorAll<HTMLElement>(".text_letter"));
      return {
        text: el.querySelector(":scope > .text")?.textContent ?? "",
        visibility: getComputedStyle(el).visibility,
        letters: letters.length,
        typed: letters.filter((letter) => Number(getComputedStyle(letter).opacity) > 0).length,
      };
    }),
  };
}

async function untilStarts(text: string) {
  for (let elapsed = 0; elapsed < 30000 && shown() !== text; elapsed += 20) {
    await tick(20);
  }
  if (shown() !== text) {
    throw new Error(`never reached "${text}", at "${shown()}"`);
  }
  return sample();
}

function saveHere(): string {
  return game.saveHere().data;
}

async function load(data: string) {
  if (!game.loadToResume(data)) {
    throw new Error("the save did not load");
  }
  await game.connect(game.connection._send);
  game.module.ui.sweepReconcile();
  game.start();
  for (let i = 0; i < 12; i += 1) {
    await tick(0);
  }
  return sample();
}

async function untilTyped(text: string) {
  for (let i = 0; i < 300; i += 1) {
    if (shown() === text && coordinator()?._finishedExecution) {
      return sample();
    }
    await tick(50);
  }
  throw new Error(`"${text}" never finished, at "${shown()}"`);
}

async function untilMessageShows(text: string) {
  for (let i = 0; i < 200; i += 1) {
    const now = sample();
    if (now.messages.some((message) => message.text === text)) {
      return now;
    }
    await tick(20);
  }
  throw new Error(`"${text}" never showed, at "${shown()}"`);
}

async function untilDraftShows() {
  for (let i = 0; i < 200; i += 1) {
    const now = sample();
    if (now.draft.visibility === "visible") {
      return now;
    }
    await tick(20);
  }
  throw new Error(`the draft never showed, at "${shown()}"`);
}

async function finish() {
  for (const animation of document.getAnimations()) {
    if (Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))) {
      animation.finish();
    }
  }
  for (let i = 0; i < 200 && !coordinator()?._finishedExecution; i += 1) {
    await tick(20);
  }
  for (let i = 0; i < 10; i += 1) {
    await tick(0);
  }
  return sample();
}

(window as unknown as { heldRoomProbe: unknown }).heldRoomProbe = {
  start,
  tick,
  sample,
  untilStarts,
  untilMessageShows,
  untilDraftShows,
  untilTyped,
  saveHere,
  load,
  finish,
};
