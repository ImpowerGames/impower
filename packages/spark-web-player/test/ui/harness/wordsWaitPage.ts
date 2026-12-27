import AudioPlayer from "../../../../spark-dom/src/classes/AudioPlayer";
import { boot as bootPage, click, holdLines, loadSave, player, rest, save, step, stepBack } from "./pictureOpacityPage";

export interface Shown {
  at: number;
  words: number;
  old: boolean;
  name: string;
  nameOpacity: number;
  width: number;
  height: number;
  boxOpacity: number;
  portraits: { picture: string; shown: number }[];
}

export interface Told {
  method: string;
  params: any;
  at: number;
}

export interface Fault {
  delay?: number;
  refuse?: boolean;
  busy?: number;
  pause?: number;
  late?: number;
  keep?: boolean;
}

let game: any;
let told: Told[] = [];
let fault: Fault = {};
let kept: any[] = [];

const RATE = 8000;

const playerOver = (seconds: number) => {
  const context = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE);
  const sound = context.createBuffer(1, RATE / 10, RATE);
  sound.getChannelData(0).fill(1);
  return { context, player: new AudioPlayer(sound, context as unknown as AudioContext) };
};

let speaker = playerOver(1).player;

const playSounds = (params: { time?: number; updates: { control: string }[] }) => {
  if (params.updates.some(({ control }) => control === "start")) {
    speaker.start((params.time ?? performance.now()) / 1000);
  }
};

const shownOf = (el: Element): number => {
  let shown = 1;
  for (let node: Element | null = el; node && node.id !== "game-ui"; node = node.parentElement) {
    const style = getComputedStyle(node);
    shown *= style.display === "none" || style.visibility === "hidden" ? 0 : Number(style.opacity);
  }
  return shown;
};

const elements = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`));

const letters = (selector: string): { text: string; shown: number } => {
  let text = "";
  let shown = 0;
  for (const root of elements(selector)) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const visible = shownOf(node.parentElement!) > 0;
      text += visible ? node.textContent : "";
      shown += visible ? (node.textContent?.trim().length ?? 0) : 0;
    }
  }
  return { text: text.trim(), shown };
};

const pictureOf = (el: HTMLElement): string =>
  [el, ...Array.from(el.querySelectorAll<HTMLElement>("*"))]
    .map((each) => `${getComputedStyle(each).backgroundImage} ${each.getAttribute("src") ?? ""}`)
    .join(" ")
    .match(/example\.com\/(\w+)/)?.[1] ?? "?";

function see(at: number, before: string): Shown {
  const words = letters(".box .dialogue, .box .action");
  const old = words.text === before;
  const [box] = elements(".box").filter((el) => !el.closest("[data-leaving]"));
  const rect = box?.getBoundingClientRect();
  const [name] = elements(".speakername").filter((el) => !el.closest("[data-leaving]"));
  return {
    at,
    words: old ? 0 : words.shown,
    old,
    name: letters(".speakername").text,
    nameOpacity: name ? shownOf(name) : 0,
    width: rect?.width ?? 0,
    height: rect?.height ?? 0,
    boxOpacity: box ? shownOf(box) : 0,
    portraits: elements(".portrait .instance").map((el) => ({ picture: pictureOf(el), shown: shownOf(el) })),
  };
}

const spend = (ms: number) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};

let lateStarts = 0;

let beat: number | undefined;

const holdStartingFrames = () => {
  requestAnimationFrame(holdStartingFrames);
  if (fault.late && player().ui?._unfired) {
    lateStarts += 1;
    spend(fault.late);
  }
};

holdStartingFrames();

async function boot(source: string, css: string, latency = 0): Promise<void> {
  told = [];
  fault = {};
  kept = [];
  await bootPage(source, css, true, (booting) => {
    game = booting;
    const connect = booting.connect.bind(booting);
    booting.connect = (to: (message: any) => unknown, ...others: unknown[]) =>
      connect((message: any) => {
        const messages = message?.method === "ui/batch" ? message.params.messages : [message];
        beat = message?.params?.beat ?? beat;
        for (const { method, params } of messages) {
          told.push({ method, params: structuredClone(params), at: performance.now() });
          if (method === "audio/batch") {
            playSounds(params);
          }
        }
        if (fault.busy && messages.some(({ method }: any) => method === "ui/start-words")) {
          setTimeout(() => spend(fault.busy!), 0);
        }
        if (fault.pause && messages.some(({ method }: any) => method === "ui/start-words")) {
          holdGame(true);
          setTimeout(() => holdGame(false), fault.pause);
        }
        return to(message);
      }, ...others);
    const receive = booting.connection.receive.bind(booting.connection);
    booting.connection.receive = (message: any) => {
      if (message?.method === "ui/start-words") {
        told.push({ method: "answer", params: structuredClone(message.result), at: performance.now() });
      }
      if (message?.method !== "ui/start-words" || !("result" in message)) {
        receive(message);
      } else if (fault.keep) {
        kept.push(message);
      } else if (fault.refuse) {
        const { result: _, ...rest } = message;
        receive({ ...rest, error: { code: -32000, message: "refused" } });
      } else if (fault.delay) {
        setTimeout(() => receive(message), fault.delay);
      } else {
        receive(message);
      }
    };
  });
  if (latency > 0) {
    holdLines(latency);
  }
}

const breakWith = async (next: Fault): Promise<void> => {
  await rest();
  fault = next;
};

const giveBack = (): number => {
  const held = kept.splice(0);
  const { keep: _, ...others } = fault;
  fault = others;
  held.forEach((message) => game.connection.receive(message));
  return held.length;
};

export interface Place {
  words: number;
  width: number;
  height: number;
  left: number;
  shown: number;
}

const places = (selector: string): Place[] =>
  elements(selector).map((el) => {
    let words = 0;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      words += shownOf(node.parentElement!) > 0 ? (node.textContent?.trim().length ?? 0) : 0;
    }
    const { width, height, left } = el.getBoundingClientRect();
    return { words, width, height, left, shown: shownOf(el) };
  });

export interface Followed {
  seen: { at: number; places: Place[] }[];
  told: Told[];
  heard: number[];
  start: number;
}

const holdGame = (paused: boolean) => {
  const now = performance.now() / 1000;
  if (paused) {
    game.pause();
    player().ui.onPause();
    speaker.pause(now);
  } else {
    game.unpause();
    player().ui.onUnpause();
    speaker.unpause(now);
  }
};

async function follow(selector: string, ms: number, pause?: { at: number; ms: number }): Promise<Followed> {
  await rest();
  told = [];
  speaker = playerOver(1).player;
  click();
  const start = performance.now();
  const seen = [{ at: 0, places: places(selector) }];
  let paused: "no" | "yes" | "over" = pause ? "no" : "over";
  while (performance.now() - start < ms) {
    const at = performance.now() - start;
    if (paused === "no" && at >= pause!.at) {
      paused = "yes";
      holdGame(true);
    } else if (paused === "yes" && at >= pause!.at + pause!.ms) {
      paused = "over";
      holdGame(false);
    }
    if (paused === "yes") {
      await new Promise(requestAnimationFrame);
    } else {
      await step(16);
    }
    seen.push({ at: performance.now() - start, places: places(selector) });
  }
  return { seen, told, heard: speaker.instances.map(({ startedAt }) => startedAt * 1000 - start), start };
}

const compare = async (selector: string, ms: number): Promise<Place[][]> => (await follow(selector, ms)).seen.map(({ places }) => places);

async function soundsFrom(when: number, pause: { at: number; ms: number }): Promise<number> {
  const { context, player } = playerOver(3);
  player.start(when);
  player.pause(pause.at);
  player.unpause(pause.at + pause.ms);
  const samples = (await context.startRendering()).getChannelData(0);
  return samples.findIndex((sample) => sample > 0) / RATE;
}

const askAloneWhileGrowing = async (before: string): Promise<void> => {
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  for (const old of [true, false]) {
    while (see(0, before).old !== old) {
      await frame();
    }
  }
  const height = () => elements(".box").at(-1)!.getBoundingClientRect().height;
  let last = height();
  for (let grown = 0; grown < 3; ) {
    await frame();
    const now = height();
    grown = now - last > 0.05 ? grown + 1 : 0;
    last = now;
  }
  player().ui.onReceiveNotification({
    jsonrpc: "2.0",
    method: "ui/batch",
    params: { beat, messages: [{ jsonrpc: "2.0", id: "alone", method: "ui/start-words", params: { texts: [] } }] },
  });
};

async function watch(before: string, ms: number, clicks: readonly number[] = []): Promise<Shown[]> {
  const start = performance.now();
  const seen: Shown[] = [see(0, before)];
  const left = [...clicks];
  let previous = start;
  while (performance.now() - start < ms) {
    if (left.length > 0 && performance.now() - start >= left[0]!) {
      left.shift();
      click();
    }
    const now = await step(Math.max(1, performance.now() - previous));
    previous = now;
    seen.push(see(now - start, before));
  }
  return seen;
}

async function advance(before: string, ms: number, clicks: readonly number[] = []): Promise<{ seen: Shown[]; told: Told[]; start: number }> {
  await rest();
  told = [];
  const start = performance.now();
  const seen = await watch(before, ms, [0, ...clicks]);
  return { seen, told: told.map((each) => ({ ...each, at: each.at - start })), start };
}

const leave = (): void => game.clickedToContinue();

const textIn = (selector: string): string => letters(selector).text;

const text = (): string => letters(".box .dialogue, .box .action").text;

(window as unknown as { wordsProbe: unknown }).wordsProbe = {
  boot,
  advance,
  compare,
  follow,
  soundsFrom,
  askAloneWhileGrowing,
  breakWith,
  giveBack,
  lateStarts: () => lateStarts,
  leave,
  watch,
  text,
  textIn,
  stepBack,
  save,
  loadSave,
};
