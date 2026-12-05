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
    text: string;
    lines: number;
    letters: number;
    typed: number;
  };
  rule: { visibility: string };
  before: { visibility: string };
  messages: (Box & { text: string })[];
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

async function start(source: string, css: string, frameStyle: string) {
  ({ game, ui } = await bootPlayer(source, css, frameStyle));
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
      .map((el) => ({ ...boxOf(el), text: el.querySelector(":scope > .text")?.textContent ?? "" })),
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
  finish,
};
