import { EventMessage } from "../../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { BEAT_LEAD_MS } from "../../../../spark-engine/src/game/core/utils/sharedClock";
import { bootPlayer, type BootedPlayer, flush, uiScale } from "./playerBoot";
import { callInStory } from "@impower/spark-engine/test/harness/gameUnderTest";

interface Rect {
  top: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
}

interface EntrySample {
  text: string;
  left: number;
  width: number;
  classes: string[];
  inner: string[];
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
  marks: Record<string, Rect[]>;
  entries: EntrySample[];
}

let game: any;
let ui: any;
let router: BootedPlayer["router"];

const coordinator = () => game?._coordinator;

const shown = (): string =>
  (coordinator()?._instructions?.text?.["dialogue"] ?? []).map((event: any) => event.text).join("");

let activeAnimationFrame: number | null = null;
let onAnimationFrameStart: ((time: number) => void) | undefined;
const requestFrame = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = ((callback: FrameRequestCallback) =>
  requestFrame((time) => {
    onAnimationFrameStart?.(time);
    const previous = activeAnimationFrame;
    activeAnimationFrame = time;
    try {
      callback(time);
    } finally {
      activeAnimationFrame = previous;
    }
  })) as typeof window.requestAnimationFrame;

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function tick(ms: number) {
  coordinator()?.onUpdate({ deltaMS: ms });
  await flush();
  ui.flushPendingBatch();
  await frame();
}

const dueClock = () => Math.max(performance.now(), Number(document.timeline.currentTime ?? 0)) - BEAT_LEAD_MS;

async function start(source: string, css: string, frame: string, replace = false) {
  const connected = (booted: any) => {
    ui = booted;
    watchMotion();
  };
  ({ game, ui, router } = await bootPlayer(
    source,
    css,
    frame,
    connected,
    dueClock,
    undefined,
    undefined,
    replace ? { game, ui, router } : undefined,
  ));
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

const textOf = (entry: Element) =>
  (entry.querySelector(":scope > .text") ?? entry.querySelector(".content > .text") ?? entry.querySelector(".text"))
    ?.textContent ?? "";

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

let begun: Set<Animation> | undefined;

const recorded = new WeakSet<Animation>();

function watchMotion() {
  const motion = ui._layoutMotion;
  const play = motion.play.bind(motion);
  motion.play = (boxes: unknown, starts?: unknown) => {
    const started = play(boxes, starts);
    const moving = entriesOf().flatMap((entry) =>
      entry.getAnimations().filter((animation) => isLayoutMotion(animation) && animation.playState !== "finished" && !recorded.has(animation)),
    );
    if (recording && moving.length > 0) {
      moving.forEach((animation) => recorded.add(animation));
      begun = new Set(moving);
      recording.moves.push(framesOf(moving, () => motion.update()));
      begun = undefined;
    }
    return started;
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

async function across(text: string) {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    await tick(20);
  }
  await finish();
  recording = { moves: [] };
  const record = recording;
  const frames: Sample[] = [sample()];
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  for (let i = 0; i < 400; i += 1) {
    await tick(20);
    frames.push(sample());
    const entry = entriesOf().find((el) => textOf(el) === text);
    if (
      shown() === text &&
      entry &&
      getComputedStyle(entry).visibility === "visible" &&
      Number(getComputedStyle(entry).opacity) === 1 &&
      entriesOf().every((el) =>
        el.getAnimations().every((animation) => animation.playState !== "running"),
      )
    ) {
      break;
    }
  }
  recording = undefined;
  const settled = await finish();
  return { frames, moves: record.moves, settled };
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
  const scale = uiScale();
  const stream = document.querySelector<HTMLElement>("#game-ui .stream");
  const box = stream?.getBoundingClientRect() ?? { top: 0, bottom: 0, height: 0 };
  return {
    shown: shown(),
    stream: { top: box.top / scale, bottom: box.bottom / scale, height: box.height / scale },
    marks: Object.fromEntries(
      ["draft", "spot"].map((name) => [
        name,
        Array.from(document.querySelectorAll<HTMLElement>(`#game-ui .${name}`)).flatMap((el) => {
          if (el.getClientRects().length === 0) {
            return [];
          }
          const rect = el.getBoundingClientRect();
          return [
            {
              top: rect.top / scale,
              bottom: rect.bottom / scale,
              left: rect.left / scale,
              width: rect.width / scale,
              height: rect.height / scale,
            },
          ];
        }),
      ]),
    ),
    entries: entriesOf().map((entry) => {
      const rect = entry.getBoundingClientRect();
      const style = getComputedStyle(entry);
      return {
        text: textOf(entry),
        left: rect.left / scale,
        width: rect.width / scale,
        classes: [...entry.classList],
        inner: [...entry.querySelectorAll("*")].flatMap((el) => [...el.classList]),
        top: rect.top / scale,
        bottom: rect.bottom / scale,
        height: rect.height / scale,
        visibility: style.visibility,
        opacity: Number(style.opacity),
        translate: style.translate,
        color: style.color,
        order: style.order,
        reserved: entry.hasAttribute("data-stream-reserved"),
        transitions: entry
          .getAnimations()
          .flatMap((animation) => (animation instanceof CSSTransition ? [animation.transitionProperty] : [])),
        layoutMoving: entry.getAnimations().some((animation) => isLayoutMotion(animation) && (!begun || begun.has(animation))),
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

async function hurry(text: string, step = 200) {
  for (let elapsed = 0; elapsed < 600000 && shown() !== text; elapsed += step) {
    for (const animation of document.getAnimations()) {
      if (Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))) {
        animation.finish();
      }
    }
    await tick(step);
  }
  if (shown() !== text) {
    throw new Error(`never reached "${text}", at "${shown()}"`);
  }
  return finish();
}

async function clickStaged() {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    await tick(20);
  }
  const before = entriesOf().filter((el) => getComputedStyle(el).visibility === "visible");
  const last = before[before.length - 1];
  const stream = document.querySelector<HTMLElement>("#game-ui .stream");
  const backgroundBefore = stream ? getComputedStyle(stream).backgroundColor : "";
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  for (let i = 0; i < 10; i += 1) {
    coordinator()?.onUpdate({ deltaMS: 0 });
    await flush();
    await frame();
  }
  const added = entriesOf().filter((el) => !before.includes(el));
  return {
    leaving: before.map((el) => el.getAttribute("data-presence")),
    lastIsLast: last?.matches(":last-child") ?? false,
    added: added.map(textOf),
    addedShown: added.filter((el) => getComputedStyle(el).visibility === "visible").map(textOf),
    addedPseudoPaused: added.every(
      (el) => getComputedStyle(el, "::before").animationPlayState === "paused" && getComputedStyle(el, "::after").animationPlayState === "paused",
    ),
    addedVisible: added
      .flatMap((el) => [el, ...Array.from(el.querySelectorAll("*"))])
      .filter((node) => getComputedStyle(node).visibility === "visible")
      .map((node) => node.className),
    addedTransitions: added.flatMap(transitionsOf),
    backgroundBefore,
    backgroundDuring: stream ? getComputedStyle(stream).backgroundColor : "",
  };
}

const transitionsOf = (el: Element) =>
  el.getAnimations({ subtree: true }).flatMap((animation) => (animation instanceof CSSTransition ? [animation.transitionProperty] : []));

async function afterReveal(text: string, wait: number) {
  const leaving = entriesOf().filter((el) => el.getAttribute("data-presence") === "hide");
  let reveal: { presence: string | null; transitions: string[] } | undefined;
  for (const end = performance.now() + 5000; performance.now() < end; ) {
    await frame();
    const entry = entriesOf().find((el) => textOf(el) === text && !el.hasAttribute("data-sd-staged"));
    if (entry && leaving.every((el) => !el.isConnected)) {
      reveal = { presence: entry.getAttribute("data-presence"), transitions: transitionsOf(entry) };
      break;
    }
  }
  await new Promise((resolve) => setTimeout(resolve, wait));
  await frame();
  const entry = entriesOf().find((el) => textOf(el) === text);
  const style = entry ? getComputedStyle(entry) : undefined;
  return {
    reveal,
    presence: entry?.getAttribute("data-presence") ?? null,
    background: style?.backgroundColor ?? "",
    marginTop: style?.marginTop ?? "",
    transitions: entry ? transitionsOf(entry) : [],
  };
}

async function evaluate(fn: string) {
  callInStory(game, fn);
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
  const scale = uiScale();
  const result = {
    measured: Boolean(boxes?.has(card)),
    animations: animations.length,
    left: (card.getBoundingClientRect().left - holder.getBoundingClientRect().left) / scale,
  };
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
  const scale = uiScale();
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
        top: (rect.top - box.top) / scale,
        bottom: (rect.bottom - box.top) / scale,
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
  const scale = uiScale();
  const el = scrollerOf();
  const stream = document.querySelectorAll<HTMLElement>("#game-ui .stream")[index]!;
  const entry = Array.from(stream.children).find((child) => textOf(child) === text);
  return {
    scrollTop: el.scrollTop,
    top: entry ? (entry.getBoundingClientRect().top - el.getBoundingClientRect().top) / scale : null,
    visibility: entry ? getComputedStyle(entry).visibility : null,
    reserved: stream.querySelectorAll(":scope > [data-stream-reserved]").length,
  };
}

function box(selector: string) {
  const scale = uiScale();
  const el = scrollerOf();
  const target = document.querySelector<HTMLElement>(`#game-ui ${selector}`);
  return {
    scrollTop: el.scrollTop,
    atEnd: el.scrollHeight - el.scrollTop - el.clientHeight <= 1,
    top: target ? (target.getBoundingClientRect().top - el.getBoundingClientRect().top) / scale : null,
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

const releaseListeners = new Map<string, Set<unknown>>([
  ["pointerup", new Set()],
  ["pointercancel", new Set()],
]);
const addDocumentListener = document.addEventListener.bind(document);
const removeDocumentListener = document.removeEventListener.bind(document);
document.addEventListener = ((type: string, listener: EventListener, options?: AddEventListenerOptions) => {
  releaseListeners.get(type)?.add(listener);
  addDocumentListener(type, listener, options);
}) as typeof document.addEventListener;
document.removeEventListener = ((type: string, listener: EventListener, options?: EventListenerOptions) => {
  releaseListeners.get(type)?.delete(listener);
  removeDocumentListener(type, listener, options);
}) as typeof document.removeEventListener;

const documentReleases = () => [...releaseListeners.values()].reduce((count, set) => count + set.size, 0);

function pressScrollbar() {
  const el = scrollerOf();
  const rect = el.getBoundingClientRect();
  const scaleX = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1;
  const clientX = rect.left + (el.clientLeft + el.clientWidth + 1) * scaleX;
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX, clientY: rect.top + 10 }));
  return documentReleases();
}

function releasePress() {
  scrollerOf().dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  return documentReleases();
}

async function wheelThenReserve(deltaY: number, room: number) {
  const el = scrollerOf();
  const stream = document.querySelector<HTMLElement>("#game-ui .stream")!;
  const before = el.scrollTop;
  el.dispatchEvent(new WheelEvent("wheel", { deltaY }));
  const reserved = document.createElement("div");
  reserved.setAttribute("data-stream-reserved", "");
  reserved.style.flex = `0 0 ${room}px`;
  reserved.style.visibility = "hidden";
  stream.append(reserved);
  const settled = await still();
  reserved.remove();
  return { before, settled };
}

async function readThen(top: number, then: "host" | "resize", value: number) {
  const el = scrollerOf();
  const started = performance.now();
  el.dispatchEvent(new WheelEvent("wheel", { deltaY: top - el.scrollTop }));
  el.scrollTo({ top, behavior: "instant" });
  await frame();
  const read = el.scrollTop;
  if (then === "host") {
    el.scrollTo({ top: value, behavior: "instant" });
  } else {
    const rule = document.createElement("style");
    rule.textContent = `#game-ui .thread { height: ${value}px !important; }`;
    document.head.append(rule);
  }
  await frame();
  const elapsed = performance.now() - started;
  return { read, elapsed, settled: await still() };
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
  do {
    await tick(0);
  } while (ui.batchWaiting);
  await finish();
  samples.push(await still());
  return samples;
}

async function ride(text: string, held = false) {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    await tick(20);
  }
  await finish();
  const samples: ScrollSample[] = [scrolled()];
  coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  const arrived = () => {
    const entry = entriesOf().find((el) => textOf(el) === text);
    return (
      entry != null &&
      getComputedStyle(entry).visibility === "visible" &&
      !ui.batchWaiting &&
      !ui._hold.gated &&
      entriesOf().every((el) => el.getAnimations({ subtree: true }).every((animation) => animation.playState !== "running"))
    );
  };
  for (let elapsed = 0; elapsed < 20000 && !arrived(); elapsed += 20) {
    await tick(20);
    if (held) {
      (scrollerOf() as any).__sdFollow.hold();
    }
    samples.push(scrolled());
  }
  if (!arrived()) {
    throw new Error(`never landed "${text}", at "${shown()}"`);
  }
  samples.push(await still());
  return samples;
}

const pressPage = () => coordinator().onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));

const layoutMoving = () =>
  entriesOf().flatMap((el) => el.getAnimations().filter(isLayoutMotion)).some((animation) => animation.playState === "running");

async function pressUntilMoving(text: string) {
  for (let i = 0; i < 500 && !coordinator()?._finishedExecution; i += 1) {
    await tick(20);
  }
  await finish();
  pressPage();
  for (let i = 0; i < 500 && !(layoutMoving() && shown() === text); i += 1) {
    await tick(20);
  }
  return layoutMoving();
}

async function skip(text: string) {
  const moved = await pressUntilMoving(text);
  pressPage();
  let ticks = 0;
  for (; ticks < 500 && layoutMoving(); ticks += 1) {
    await tick(0);
  }
  return { moved, ticks, rest: await still() };
}

async function readWhileMoving(text: string, top: number) {
  await pressUntilMoving(text);
  const reached = await read(top);
  const moved = layoutMoving();
  for (let i = 0; i < 500 && layoutMoving(); i += 1) {
    await tick(20);
  }
  return { moved, read: reached, rest: await still() };
}

const OFFSET_GETTERS = ["offsetWidth", "offsetHeight", "offsetLeft", "offsetTop", "offsetParent"];

const CLIENT_GETTERS = ["clientWidth", "clientHeight", "clientLeft", "clientTop", "scrollWidth", "scrollHeight"];

function watchLayoutReads(note: (el: Element, read: string, geometry: boolean) => void, clientGetters = CLIENT_GETTERS) {
  const proto = Element.prototype;
  const rect = proto.getBoundingClientRect;
  const rects = proto.getClientRects;
  const style = window.getComputedStyle;
  proto.getBoundingClientRect = function (this: Element) {
    note(this, "getBoundingClientRect", true);
    return rect.call(this);
  };
  proto.getClientRects = function (this: Element) {
    note(this, "getClientRects", true);
    return rects.call(this);
  };
  window.getComputedStyle = (el: Element, pseudo?: string | null) => {
    note(el, "getComputedStyle", false);
    return style.call(window, el, pseudo);
  };
  const getters: [object, string, PropertyDescriptor][] = [];
  for (const [owner, names] of [
    [HTMLElement.prototype, OFFSET_GETTERS],
    [proto, clientGetters],
  ] as const) {
    for (const name of names) {
      const descriptor = Object.getOwnPropertyDescriptor(owner, name);
      const get = descriptor?.get;
      if (!descriptor || !get) {
        continue;
      }
      getters.push([owner, name, descriptor]);
      Object.defineProperty(owner, name, {
        ...descriptor,
        get(this: Element) {
          note(this, name, true);
          return get.call(this);
        },
      });
    }
  }
  return {
    style: (el: Element) => style.call(window, el),
    restore: () => {
      proto.getBoundingClientRect = rect;
      proto.getClientRects = rects;
      window.getComputedStyle = style;
      for (const [owner, name, descriptor] of getters) {
        Object.defineProperty(owner, name, descriptor);
      }
    },
  };
}

function measureReads() {
  const stream = document.querySelector<HTMLElement>("#game-ui .stream")!;
  const typewritten = ["textline", "textspace", "textword", "textletter"];
  const reads = { entries: 0, inside: 0, typewriterGeometry: 0 };
  const watch = watchLayoutReads((el, _read, geometry) => {
    if (el.parentElement === stream) {
      reads.entries += 1;
    } else if (stream.contains(el)) {
      reads.inside += 1;
    }
    if (geometry && typewritten.some((name) => el.classList.contains(name))) {
      reads.typewriterGeometry += 1;
    }
  });
  let boxes: Map<HTMLElement, unknown> | undefined;
  try {
    boxes = ui.measureLayouts({ time: 0 }, []);
  } finally {
    watch.restore();
  }
  const settled = Array.from(stream.children).filter((child) => !child.hasAttribute("data-stream-reserved")).length;
  return {
    ...reads,
    settled,
    boxes: boxes?.size ?? 0,
  };
}

async function readsAfterFire(text: string) {
  const reads: string[] = [];
  const scrolling: string[] = [];
  let fires = 0;
  let deferred = 0;
  let moved = 0;
  let firing = false;
  let firedFrame: number | null = null;
  let firedAt: CSSNumberish | null = null;
  let fireToken = 0;
  let applying = false;
  let prepared = false;
  const note = (name: string) => {
    if (firing && document.timeline.currentTime !== firedAt) {
      firing = false;
      firedFrame = null;
    }
    if (firing) {
      (window.event?.type === "scroll" ? scrolling : reads).push(name);
    }
  };
  onAnimationFrameStart = (time) => {
    if (firing && firedFrame !== time) {
      firing = false;
      firedFrame = null;
    }
  };
  const marks = ui._batchMarks;
  const fired = marks.fired;
  marks.fired = function (this: unknown, ...args: unknown[]) {
    fired.apply(this, args);
    fires += 1;
    prepared = false;
    if (!applying) {
      deferred += 1;
    }
    firing = true;
    firedFrame = activeAnimationFrame;
    firedAt = document.timeline.currentTime;
    const token = ++fireToken;
    setTimeout(() => {
      if (fireToken === token) {
        firing = false;
        firedFrame = null;
      }
    }, 0);
  };
  const applyBatch = ui.applyBatch;
  ui.applyBatch = function (this: unknown, ...args: unknown[]) {
    firing = false;
    firedFrame = null;
    applying = true;
    prepared = true;
    try {
      return applyBatch.apply(this, args);
    } finally {
      applying = false;
    }
  };
  const motion = ui._layoutMotion;
  const measure = motion.measure;
  motion.measure = function (this: unknown, ...args: unknown[]) {
    note("LayoutMotion.measure");
    return measure.apply(this, args);
  };
  const play = motion.play;
  motion.play = function (this: unknown, ...args: unknown[]) {
    const started = play.apply(this, args);
    if (started) {
      moved += 1;
    }
    return started;
  };
  const watch = watchLayoutReads((_el, read) => note(read), [...CLIENT_GETTERS, "scrollTop"]);
  try {
    const landed = () => !prepared && entriesOf().some((el) => textOf(el) === text && watch.style(el).visibility === "visible");
    for (let elapsed = 0; elapsed < 60000 && !landed(); elapsed += 20) {
      await tick(20);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    onAnimationFrameStart = undefined;
    marks.fired = fired;
    ui.applyBatch = applyBatch;
    motion.measure = measure;
    motion.play = play;
    watch.restore();
  }
  const count = (names: string[]) => {
    const counts: Record<string, number> = {};
    for (const name of names) {
      counts[name] = (counts[name] ?? 0) + 1;
    }
    return counts;
  };
  return { fires, deferred, moved, reads: count(reads), scrollEventReads: count(scrolling) };
}

function originHeld(selector: string) {
  const el = document.querySelector<HTMLElement>(`#game-ui ${selector}`);
  return el ? ui._originBoxes.has(el) : null;
}

(window as unknown as { stackProbe: unknown }).stackProbe = {
  clickStaged,
  afterReveal,
  originHeld,
  readsAfterFire,
  measureReads,
  across,
  streamEntry,
  documentReleases,
  pressScrollbar,
  releasePress,
  wheelThenReserve,
  readThen,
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
  ride,
  skip,
  readWhileMoving,
  hiddenMove,
  evaluate,
  until,
  hurry,
  start,
  tick,
  line,
  click,
  settle,
  finish,
  sample,
};
