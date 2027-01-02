import { AssetCache } from "../../../src/app/assets/AssetCache";
import { AudioClock } from "../../../src/app/AudioClock";
import { Manager } from "../../../src/app/Manager";
import { MessageRouter } from "../../../src/app/MessageRouter";
import AssetManager from "../../../src/app/managers/AssetManager";
import UIManager from "../../../src/app/managers/UIManager";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";

const MAIN_URI = "inmemory:///main.sd";

class SilentManager extends Manager {
  override async onReceiveRequest(msg: { method: string }) {
    return msg.method.startsWith("audio/") || msg.method.startsWith("world/")
      ? { result: null }
      : undefined;
  }
}

export const flush = async (rounds = 10) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

export const assetFiles: { src?: string; [field: string]: unknown }[] = [];

const PICTURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNIKJgAAAKUAWFhZJVqAAAAAElFTkSuQmCC";

const withPicturesInPage = (text: string): string =>
  text.replace(/https:\/\/example\.com\/[\w-]+\.png/g, (address) => `${PICTURE}#${address}`);

function compile(source: string) {
  const compiler = new SparkdownCompiler(vmBackendUnderTest);
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: withPicturesInPage(source),
        version: 1,
        languageId: "sparkdown",
      },
      ...assetFiles.map((file) => (file.src === undefined ? file : { ...file, src: withPicturesInPage(file.src) })),
    ] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN_URI } }).program;
}

export interface BootedPlayer {
  game: any;
  ui: any;
  router: MessageRouter;
}

export function letGo({ router, ui }: BootedPlayer): void {
  router.disconnect();
  ui.onDispose();
}

export function uiScale(): number {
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

export async function bootPlayer(
  source: string,
  css: string,
  frameStyle: string,
  connected: (ui: any) => void = () => {},
  now: () => number = () => 0,
  play = true,
  beforeConnect: (game: any) => void = () => {},
  replaces?: BootedPlayer,
): Promise<BootedPlayer> {
  const program = compile(source);
  if (replaces) {
    letGo(replaces);
    replaces.game.destroy();
  } else {
    document.body.innerHTML = `<style>${css}</style><spark-web-player><div id="game" style="${frameStyle}"><div id="game-ui" style="position: absolute; inset: 0;"></div></div></spark-web-player>`;
  }
  const overlay = document.getElementById("game-ui") as HTMLElement;
  const pending: Function[] = [];
  const game: any = gameUnderTest({
    program,
    previewFrom: { file: MAIN_URI, line: 0 },
    composeBeats: true,
    now,
    setTimeout: ((fn: Function, ms?: number, ...args: unknown[]) => {
      if (ms != null && ms > 0) {
        pending.push(() => fn(...args));
        return pending.length;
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
  const ui = new UIManager(app);
  const assets = new AssetManager(app);
  void assets.onInit();
  await ui.onInit();
  const silent = new SilentManager(app);
  router = new MessageRouter(
    () => [ui, assets, silent] as never,
    (message) => game.connection.receive(structuredClone(message)),
  );
  beforeConnect(game);
  if (replaces) {
    game.context.system.previewing = undefined;
  }
  await game.connect((msg: unknown) => router.receive(structuredClone(msg) as never), {
    holdForFirstBeat: replaces !== undefined,
  });
  await flush(30);
  connected(ui);
  if (!replaces) {
    game.module.ui.sweepReconcile();
    await flush(30);
  }
  if (play) {
    game.context.system.previewing = undefined;
    game.start();
    await flush(30);
  }
  return { game, ui, router };
}
