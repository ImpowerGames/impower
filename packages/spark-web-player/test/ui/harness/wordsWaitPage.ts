import AnimationHold from "../../../../spark-dom/src/classes/AnimationHold";
import AudioPlayer from "../../../../spark-dom/src/classes/AudioPlayer";
import { assetFiles, flush } from "./playerBoot";
import { boot as bootPage, click, holdLines, letGo, loadSave, player, rest, save, step, stepBack } from "./pictureOpacityPage";

export interface Shown {
  at: number;
  clicks: number;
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
  pauseAfter?: number;
  pauseInFrame?: number;
  late?: number;
  behind?: number;
  stall?: number;
  overdue?: number;
  loads?: { after: number; busy: number };
  gap?: { before: number; after: number; timersFirst?: boolean; inFrame?: boolean };
  keep?: boolean;
}

let game: any;
let told: Told[] = [];
let fault: Fault = {};
let kept: any[] = [];
let overdue: { due: number; give: () => void } | undefined;
let loaded = 0;

const RATE = 8000;

const playerOver = (seconds: number) => {
  const context = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE);
  const sound = context.createBuffer(1, RATE / 10, RATE);
  sound.getChannelData(0).fill(1, 1);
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

function see(at: number, before: string, clicks = 0): Shown {
  const words = letters(".box .content");
  const old = words.text === before;
  const [box] = elements(".box").filter((el) => !el.closest("[data-leaving]"));
  const rect = box?.getBoundingClientRect();
  const [name] = elements(".speakername").filter((el) => !el.closest("[data-leaving]"));
  return {
    at,
    clicks,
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

const loadPicture = ({ after, busy }: { after: number; busy: number }) => {
  const ui = player().ui;
  const drawBatch = ui.drawBatch.bind(ui);
  ui.drawBatch = (...args: unknown[]) => {
    const later = drawBatch(...args);
    const [layer] = later?.layers ?? [];
    if (!layer) {
      return later;
    }
    delete ui.drawBatch;
    const drawn = new Promise<void>((resolve) =>
      setTimeout(() => {
        spend(busy);
        delete layer.drawn;
        delete layer.whenDrawn;
        loaded += 1;
        resolve();
      }, after),
    );
    Object.defineProperty(layer, "drawn", { configurable: true, get: () => false });
    layer.whenDrawn = () => drawn;
    return later;
  };
};

const timers = new Map<unknown, { due: number; run: () => void }>();

const setTimer = window.setTimeout.bind(window) as (run: () => void, ms?: number) => number;

const clearTimer = window.clearTimeout.bind(window);

window.setTimeout = ((run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
  const id = setTimer(() => {
    timers.delete(id);
    run(...args);
  }, ms);
  timers.set(id, { due: performance.now() + ms, run: () => run(...args) });
  return id;
}) as unknown as typeof window.setTimeout;

window.clearTimeout = ((id?: number) => {
  timers.delete(id);
  clearTimer(id);
}) as typeof window.clearTimeout;

const runDueTimers = () => {
  const due = [...timers].filter(([, timer]) => timer.due <= performance.now()).sort(([, a], [, b]) => a.due - b.due);
  for (const [id, { run }] of due) {
    if (timers.has(id)) {
      window.clearTimeout(id as number);
      run();
    }
  }
};

let lateStarts = 0;

let framesBehind = 0;

let framesGapped = 0;

let heldSince: number | undefined;

let latency = 0;

let beat: number | undefined;

let still = false;

const pauses: ReturnType<typeof setTimeout>[] = [];

const PAUSE_MS = 300;

const BEFORE_SOUND_MS = 150;

const soundSoon = (time: number): number | undefined =>
  speaker.instances.map(({ startedAt }) => startedAt * 1000 + latency).find((heard) => heard > time && heard - time <= BEFORE_SOUND_MS);

const pauseInFrame = (time: number, late: number) => {
  const startsIn = (player().ui?._unfired._armed?.at ?? Infinity) - time;
  if (heldSince === undefined && startsIn <= 1) {
    spend(time + late - performance.now());
    still = true;
    holdGame(true);
    heldSince = time;
  } else if (still && time - heldSince! >= PAUSE_MS) {
    spend(time + 1.5 * late - performance.now());
    holdGame(false);
    still = false;
  }
};

const holdFrames = (time: number) => {
  requestAnimationFrame(holdFrames);
  if (fault.pauseInFrame !== undefined) {
    pauseInFrame(time, fault.pauseInFrame);
  }
  const heard = fault.behind && framesBehind === 0 ? soundSoon(time) : undefined;
  if (heard !== undefined) {
    framesBehind += 1;
    spend(heard + fault.behind! - performance.now());
  }
  if (fault.gap && player().ui?.batchWaiting && !told.some(({ method }) => method === "answer")) {
    spend(fault.gap.before);
  }
  if (fault.gap?.inFrame && framesGapped === 0 && player().ui?._unfired.pending && told.some(({ method }) => method === "answer")) {
    framesGapped += 1;
    spend(fault.gap.after);
  }
  if (fault.late && player().ui?._unfired.pending) {
    lateStarts += 1;
    spend(fault.late);
  }
};

requestAnimationFrame(holdFrames);

const addDrawings = (drawings: Record<string, string>): void => {
  assetFiles.push(
    ...Object.entries(drawings).map(([name, data]) => ({
      uri: `inmemory:///${name}.svg`,
      type: "image",
      name,
      ext: "svg",
      text: data,
      data,
      src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`,
    })),
  );
};

async function boot(source: string, css: string, delay = 0, drawings: Record<string, string> = {}): Promise<void> {
  if (player().game) {
    letGo();
    player().game.destroy();
  }
  told = [];
  fault = {};
  kept = [];
  overdue = undefined;
  loaded = 0;
  lateStarts = 0;
  framesBehind = 0;
  framesGapped = 0;
  heldSince = undefined;
  still = false;
  pauses.splice(0).forEach(clearTimeout);
  assetFiles.length = 0;
  addDrawings(drawings);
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
          pauses.push(setTimeout(() => holdGame(false), fault.pause));
        }
        if (fault.pauseAfter !== undefined && messages.some(({ method }: any) => method === "ui/start-words")) {
          const resume = () => {
            holdGame(false);
            still = false;
          };
          const pause = () => {
            still = true;
            holdGame(true);
            pauses.push(setTimeout(resume, PAUSE_MS));
          };
          pauses.push(setTimeout(pause, fault.pauseAfter));
        }
        if (fault.overdue && !overdue && message?.method === "ui/batch" && message.params.time != null) {
          overdue = { due: message.params.time + latency, give: () => to(message) };
          return undefined;
        }
        return to(message);
      }, ...others);
    const receive = booting.connection.receive.bind(booting.connection);
    booting.connection.receive = (message: any) => {
      if (message?.method === "ui/start-words") {
        told.push({ method: "answer", params: structuredClone(message.result), at: performance.now() });
        if (fault.gap && !fault.gap.inFrame) {
          const { after, timersFirst } = fault.gap;
          queueMicrotask(() => {
            spend(after);
            if (timersFirst) {
              runDueTimers();
            }
          });
        }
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
  latency = delay;
  if (latency > 0) {
    holdLines(latency);
  }
}

const breakWith = async (next: Fault): Promise<void> => {
  await settle();
  fault = next;
  if (next.loads) {
    loadPicture(next.loads);
  }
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

const bendLeft = (): number =>
  Math.max(0, ...(player().ui.morphs?.layersIn(document.getElementById("game-ui")!) ?? []).map((layer: { changeLeft(): number }) => layer.changeLeft()));

const afterFrame = (run: () => void): void => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    run();
  };
  port2.postMessage(undefined);
};

const frameEnds = (): Promise<void> =>
  new Promise((resolve) => {
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(document.documentElement);
  });

export interface Followed {
  seen: { at: number; ran: number; places: Place[]; bends: number; bent: number }[];
  told: Told[];
  heard: number[];
  start: number;
  framesBehind: number;
  held: number[];
  loaded: number;
}

export interface Pause {
  at: number;
  ms: number;
  busyBefore?: number;
  busyAfter?: number;
  busyInOwnTask?: boolean;
}

const beBusy = async (ms = 0, inOwnTask = false): Promise<void> => {
  if (inOwnTask) {
    await new Promise<void>((resolve) => setTimer(resolve));
  }
  spend(ms);
};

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

const STILL_MS = 300;

const STILL_FRAMES = 12;

const comes = (animation: Animation): boolean =>
  animation.playState === "running" && Number(animation.currentTime) < Number(animation.effect?.getTiming().delay ?? 0);

const lineShows = (): boolean =>
  !player().ui.batchWaiting && !document.getElementById("game-ui")!.getAnimations({ subtree: true }).some(comes);

const settle = async () => {
  await rest(12 + Math.ceil(latency / 16));
  for (const until = performance.now() + 30_000; !lineShows(); ) {
    if (performance.now() > until) {
      throw new Error("the line before is not on screen");
    }
    await step(16);
  }
};

const press = async () => {
  if (fault.overdue) {
    await pressLate(fault.overdue);
    return;
  }
  if (!fault.stall) {
    click();
    return;
  }
  spend(fault.stall);
  click();
  game._coordinator.onUpdate({ deltaMS: 16 });
  await flush(30);
};

const pressLate = async (ms: number) => {
  click();
  while (!overdue || performance.now() < overdue.due + 34) {
    await step(16);
  }
  spend(ms);
  overdue.give();
  await flush(30);
};

async function follow(selector: string, ms: number, pause?: Pause): Promise<Followed> {
  await settle();
  told = [];
  speaker = playerOver(1).player;
  const start = performance.now();
  const seen = [{ at: 0, ran: 0, places: places(selector), bends: 0, bent: 0 }];
  await press();
  let paused: "no" | "yes" | "over" = pause ? "no" : "over";
  const held: number[] = [];
  let last = { at: start, places: JSON.stringify(seen[0]!.places) };
  const done = () => {
    const sounds = speaker.instances.map(({ startedAt }) => startedAt * 1000 + latency);
    return paused === "over" && sounds.length > 0 && performance.now() - Math.max(last.at, ...sounds) > STILL_MS + (pause?.ms ?? 0);
  };
  while (performance.now() - start < ms && !done()) {
    const at = performance.now() - start;
    if (paused === "no" && at >= pause!.at) {
      paused = "yes";
      await beBusy(pause!.busyBefore, pause!.busyInOwnTask);
      held.push(performance.now() - start);
      last.at = performance.now();
      holdGame(true);
    } else if (paused === "yes" && performance.now() - start - held[0]! >= pause!.ms) {
      paused = "over";
      await beBusy(pause!.busyAfter, pause!.busyInOwnTask);
      held.push(performance.now() - start);
      last.at = performance.now();
      holdGame(false);
    }
    const drawn = paused === "yes" ? await new Promise(requestAnimationFrame) : await step(16);
    await frameEnds();
    const frame = { at: drawn - start, ran: performance.now() - start, places: places(selector), bends: bendLeft(), bent: bendLeft() };
    seen.push(frame);
    afterFrame(() => (frame.bent = bendLeft()));
    const now = JSON.stringify(seen.at(-1)!.places);
    last = now === last.places ? last : { at: performance.now(), places: now };
  }
  return { seen, told, heard: speaker.instances.map(({ startedAt }) => startedAt * 1000 - start), start, framesBehind, held, loaded };
}

const compare = async (selector: string, ms: number): Promise<Place[][]> => (await follow(selector, ms)).seen.map(({ places }) => places);

async function soundsFrom(when: number, pause: { at: number; ms: number }, fade: number): Promise<{ starts: number; levels: number[] }> {
  const { context, player } = playerOver(3);
  const at = (time: number, act: (time: number) => void) =>
    void context.suspend(time).then(() => {
      act(time);
      return context.resume();
    });
  player.start(when, fade, 1);
  at(pause.at, (time) => player.pause(time));
  at(pause.at + pause.ms, (time) => player.unpause(time));
  const samples = (await context.startRendering()).getChannelData(0);
  const first = samples.findIndex((sample) => sample > 0);
  return { starts: first / RATE, levels: [first, first + 0.03 * RATE].map((sample) => samples[sample]!) };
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

async function watch(before: string, ms: number, clicks: readonly number[] = [], whole = Infinity): Promise<Shown[]> {
  const start = performance.now();
  const seen: Shown[] = [see(0, before)];
  const left = [...clicks];
  let previous = start;
  const typed = () => seen.length > STILL_FRAMES && seen.slice(-STILL_FRAMES).every(({ words }) => words >= whole);
  while (performance.now() - start < ms && !typed()) {
    if (left.length > 0 && performance.now() - start >= left[0]!) {
      left.shift();
      await press();
    }
    const now = still ? await new Promise<number>(requestAnimationFrame) : await step(Math.max(1, performance.now() - previous));
    previous = now;
    seen.push(see(now - start, before, clicks.length - left.length));
  }
  return seen;
}

async function advance(before: string, ms: number, clicks: readonly number[] = [], whole?: number): Promise<{ seen: Shown[]; told: Told[]; start: number }> {
  await settle();
  told = [];
  const start = performance.now();
  const seen = await watch(before, ms, [0, ...clicks], whole);
  return { seen, told: told.map((each) => ({ ...each, at: each.at - start })), start };
}

const withoutFrames = async <T>(work: (hide: () => void) => Promise<T>): Promise<T> => {
  await settle();
  told = [];
  const timeline = document.timeline;
  const painted = timeline.currentTime;
  const request = window.requestAnimationFrame.bind(window);
  const frames: FrameRequestCallback[] = [];
  Object.defineProperty(timeline, "currentTime", { configurable: true, get: () => painted });
  window.requestAnimationFrame = (callback) => frames.push(callback);
  try {
    return await work(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
  } finally {
    Reflect.deleteProperty(document, "hidden");
    Reflect.deleteProperty(document, "visibilityState");
    Reflect.deleteProperty(timeline, "currentTime");
    window.requestAnimationFrame = request;
    frames.forEach((callback) => request(callback));
  }
};

const holds = async (come: () => boolean, ms = 600): Promise<boolean> => {
  for (const until = performance.now() + ms; performance.now() < until && !come(); ) {
    game._coordinator.onUpdate({ deltaMS: 16 });
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  return come();
};

const answered = () => told.some(({ method }) => method === "answer");

const answersWhileHidden = (ms: number): Promise<boolean> =>
  withoutFrames(async (hide) => {
    hide();
    spend(ms);
    click();
    return holds(answered);
  });

const withoutPaint = (hidden: boolean): Promise<boolean> =>
  withoutFrames(async (hide) => {
    const text = paintedNow(".box .content", 0).text;
    click();
    if (hidden) {
      hide();
    } else {
      await holds(() => told.some(({ method }) => method === "ui/start-words"));
      hide();
      await holds(answered);
      Reflect.deleteProperty(document, "hidden");
      Reflect.deleteProperty(document, "visibilityState");
    }
    return holds(() => paintedNow(".box .content", 0).text !== text && game._coordinator._finishedExecution, 2000);
  });

export type PausedWhen = "never" | "before the line is due" | "before the line comes";

export interface OnceHidden {
  before: boolean;
  hidden: boolean;
  resumed: boolean;
  answered: boolean;
}

const shownOnceHidden = (paused: PausedWhen): Promise<OnceHidden> =>
  withoutFrames(async (hide) => {
    const ui = player().ui;
    const old = text();
    const shown = () => text() !== old;
    if (paused === "before the line comes") {
      hide();
      ui.onPause();
    }
    click();
    if (!(await holds(() => told.some(({ method }) => method === "ui/start-words")))) {
      throw new Error("no line came");
    }
    if (paused === "before the line is due") {
      holdGame(true);
    }
    const before = await holds(shown, 400);
    if (paused !== "before the line comes") {
      hide();
    }
    const hidden = await holds(shown, 400);
    if (paused === "before the line comes") {
      ui.onUnpause();
    } else if (paused !== "never") {
      holdGame(false);
    }
    return { before, hidden, resumed: await holds(shown), answered: await holds(answered) };
  });

async function heldMotion(busyBefore: number, busyAfter: number): Promise<{ held: number; frames: number[] }> {
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  const el = document.body.appendChild(document.createElement("div"));
  const animation = new Animation(new KeyframeEffect(el, { opacity: [0, 1] }, { duration: 2000, fill: "both" }));
  const hold = new AnimationHold();
  animation.startTime = document.timeline.currentTime;
  void hold.add(animation);
  const shown = () => Number(getComputedStyle(el).opacity) * 2000;
  for (let i = 0; i < 5; i += 1) {
    await frame();
  }
  await new Promise((done) => setTimeout(done, 0));
  spend(busyBefore);
  hold.pause();
  for (let i = 0; i < 6; i += 1) {
    await frame();
  }
  const held = shown();
  await new Promise((done) => setTimeout(done, 0));
  spend(busyAfter);
  hold.resume();
  const frames: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    await frame();
    frames.push(shown() - held);
  }
  hold.release();
  el.remove();
  return { held, frames };
}

export interface Painted {
  at: number;
  text: string;
  painted: string;
  whole: boolean;
  asked: boolean;
  finished: boolean;
}

const begun = ({ asked, text }: Painted, line: string) => asked || text.includes(line);

const painted = ({ whole, text }: Painted, line: string) => whole && text.includes(line);

const REACHED = {
  begun,
  asked: ({ asked }: Painted) => asked,
  painted,
  over: (frame: Painted, line: string) => frame.finished && painted(frame, line),
};

export interface Click {
  line: string;
  when: keyof typeof REACHED;
  later?: number;
  times?: number;
}

const MOST_FRAMES = 600;

export interface Tried {
  seen: Painted[];
  clicked: number;
  asked: number;
  texts: string[];
}

const paintAsks = (): number => told.filter(({ method }) => method === "ui/words-painted").length;

const paintedNow = (selector: string, at: number): Painted => {
  let text = "";
  let painted = "";
  let whole = true;
  for (const root of elements(selector).filter((el) => !el.closest("[data-leaving]"))) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const shown = shownOf(node.parentElement!) > 0;
      text += node.textContent;
      painted += shown ? node.textContent : "";
      whole &&= !node.textContent?.trim() || shown;
    }
  }
  return { at, text: text.trim(), painted, whole: whole && text.trim() !== "", asked: paintAsks() > 0, finished: game._coordinator._finishedExecution };
};

async function tryClick(selector: string, frames: number, busy = 0, next?: Click): Promise<Tried> {
  await settle();
  told = [];
  const seen: Painted[] = [];
  const start = performance.now();
  let reached = -1;
  let clicked = -1;
  click();
  for (let i = 0, last = start; next && clicked < 0 ? i < MOST_FRAMES : i <= clicked + frames; i += 1) {
    const now = await new Promise(requestAnimationFrame);
    seen.push(paintedNow(selector, now - start));
    spend(busy);
    await new Promise<void>(afterFrame);
    if (next && reached < 0 && REACHED[next.when](seen[i]!, next.line)) {
      reached = i;
    }
    if (next && reached >= 0 && i === reached + (next.later ?? 0)) {
      clicked = i;
      for (let n = 0; n < (next.times ?? 1); n += 1) {
        click();
        game._coordinator.onUpdate({ deltaMS: 0 });
      }
    }
    game._coordinator.onUpdate({ deltaMS: Math.max(0, now - last) });
    last = now;
    await flush(30);
  }
  return { seen, clicked, asked: paintAsks(), texts: seen.map(({ text }) => text).filter((text, i, all) => text !== all[i - 1]) };
}

const leave = (): void => game.clickedToContinue();

const textIn = (selector: string): string => letters(selector).text;

const text = (): string => letters(".box .content").text;

(window as unknown as { wordsProbe: unknown }).wordsProbe = {
  boot,
  advance,
  compare,
  follow,
  soundsFrom,
  askAloneWhileGrowing,
  answersWhileHidden,
  shownOnceHidden,
  breakWith,
  giveBack,
  lateStarts: () => lateStarts,
  leave,
  heldMotion,
  watch,
  tryClick,
  withoutPaint,
  text,
  textIn,
  stepBack,
  save,
  loadSave,
};
