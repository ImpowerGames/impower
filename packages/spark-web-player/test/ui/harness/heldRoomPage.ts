import { Game } from "../../../../spark-engine/src/game/core/classes/Game";
import { AssetCache } from "../../../src/app/assets/AssetCache";
import { AudioClock } from "../../../src/app/AudioClock";
import { Manager } from "../../../src/app/Manager";
import { MessageRouter } from "../../../src/app/MessageRouter";
import AssetManager from "../../../src/app/managers/AssetManager";
import UIManager from "../../../src/app/managers/UIManager";
import { SparkdownCompiler } from "../../../../sparkdown/src/compiler/classes/SparkdownCompiler";

const MAIN_URI = "inmemory:///main.sd";

class SilentManager extends Manager {
  override async onReceiveRequest(msg: { method: string }) {
    return msg.method.startsWith("audio/") || msg.method.startsWith("world/")
      ? { result: null }
      : undefined;
  }
}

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
  messages: (Box & { text: string })[];
}

let game: any;
let ui: any;

const flush = async (rounds = 10) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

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

function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN_URI } }).program;
}

async function start(source: string, css: string, frameStyle: string) {
  const program = compile(source);
  document.body.innerHTML = `<style>${css}</style><spark-web-player><div id="game" style="${frameStyle}"><div id="game-ui" style="position: absolute; inset: 0;"></div></div></spark-web-player>`;
  const overlay = document.getElementById("game-ui") as HTMLElement;
  game = new Game({
    program,
    previewFrom: { file: MAIN_URI, line: 0 },
    composeBeats: true,
    now: () => 0,
    setTimeout: ((fn: Function, ms?: number, ...args: unknown[]) => {
      if (ms != null && ms > 0) {
        return 0;
      }
      fn(...args);
      return 0;
    }) as never,
  } as never);
  game.module.ui._reactive = true;
  let router: MessageRouter;
  const app: any = {
    overlay,
    emit: (message: unknown) => game.connection.receive(structuredClone(message)),
    assetCache: new AssetCache({
      createImage: () => {
        const target: any = { onload: null, onerror: null, naturalWidth: 10, naturalHeight: 10 };
        let src = "";
        Object.defineProperty(target, "src", {
          get: () => src,
          set: (value: string) => {
            src = value;
            queueMicrotask(() => target.onload?.call(target, {}));
          },
        });
        return target;
      },
    }),
    audioClock: new AudioClock(0, () => 0),
    audio: { decodeAudioBuffer: async () => null, playingKeys: () => [] },
  };
  app.answer = (message: unknown, work: Promise<unknown>) => router.answer(message as never, work as never);
  ui = new UIManager(app);
  const assets = new AssetManager(app);
  void assets.onInit();
  const silent = new SilentManager(app);
  router = new MessageRouter(
    () => [ui, assets, silent] as never,
    (message) => game.connection.receive(structuredClone(message)),
  );
  await game.connect((msg: unknown) => router.receive(structuredClone(msg) as never));
  await flush(30);
  game.module.ui.sweepReconcile();
  await flush(30);
  game.context.system.previewing = undefined;
  game.start();
  await flush(30);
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
  untilDraftShows,
  finish,
};
