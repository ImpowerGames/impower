import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GamePlayerController, setWorkspace } from "../src/GamePlayerController";
import { getSharedAssetCache } from "../src/main/assets/sharedAssetCache";
import { PlayMessage } from "../src/main/workers/messages/PlayMessage";

let host: HTMLElement;

const displayed = () => ["font:raffles-face"];

const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
};

const releasesOf = (controller: any) => {
  const runs: Promise<void>[] = [];
  const release = controller.releaseGames.bind(controller);
  controller.releaseGames = () => {
    const run = release();
    runs.push(run);
    return run;
  };
  return runs;
};

beforeEach(() => {
  setWorkspace({ gameLink: { detach() {}, attach() {}, request: async () => ({}) }, programHeld: async () => {} } as any);
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  host.remove();
  setWorkspace(undefined as any);
  getSharedAssetCache().setDerivedPins(() => []);
});

describe("a disposed player lets go of what its apps last displayed (#3748)", () => {
  it("once its app's teardown hands it off, however late in the teardown that is", async () => {
    const controller: any = new GamePlayerController(host, { game: host, viewport: host } as any);
    const cache: any = getSharedAssetCache();
    cache.setDerivedPins(displayed);
    let handedOff = false;
    controller._app = {
      initializing: Promise.resolve(),
      destroyed: false,
      destroy: async () => {
        for (let i = 0; i < 5; i += 1) {
          await Promise.resolve();
        }
        cache.handOffDerivedPins(displayed);
        handedOff = true;
      },
    };
    const releases = releasesOf(controller);

    controller.dispose();
    await Promise.all(releases);

    expect(handedOff).toBe(true);
    expect([...cache._derivedPins()]).toEqual([]);
  });

  it("when it is disposed while a preview app is still being built", async () => {
    const controller: any = new GamePlayerController(host, { game: host, viewport: host } as any);
    const cache: any = getSharedAssetCache();
    const init = gate();
    const initStarted = gate();
    let handedOff = false;
    controller.createApp = () => {
      const app: any = {
        destroyed: false,
        initializing: init.opened,
        init: async () => {
          initStarted.open();
          await init.opened;
          cache.setDerivedPins(displayed);
        },
        destroy: async () => {
          app.destroyed = true;
          cache.handOffDerivedPins(displayed);
          handedOff = true;
        },
        audio: { pausePlayers() {}, discardHeldMovies() {}, setNewSourcesHeld() {}, setPlaysAudio() {}, setOutputOpen() {} },
        ui: { _batchMarks: {}, cutscenes: { beginReplay() {}, clearReplays() {} }, holdDrawingAhead() {}, releaseDrawingAhead() {} },
      };
      return app;
    };
    controller.ensureAudioContext = async () => {};
    controller.listenToWorker = () => () => {};
    const releases = releasesOf(controller);

    const preview = controller.updatePreview(
      { scripts: { "file:///main.sd": "" }, uri: "file:///main.sd", version: 1 } as any,
      "file:///main.sd",
      0,
    );
    await initStarted.opened;
    controller.dispose();
    await Promise.all(releases);
    init.open();
    await controller._workerAppSettling;
    await preview;

    expect(handedOff).toBe(true);
    expect([...cache._derivedPins()]).toEqual([]);
  });

  it("when it is disposed while Play is still creating its app", async () => {
    setWorkspace({
      gameLink: {
        detach() {},
        attach() {},
        attachPlay: () => "channel",
        receive() {},
        request: async (type: any) =>
          type.method === PlayMessage.method ? { built: true, compiled: true, run: 1, errors: [] } : {},
      },
      programHeld: async () => {},
    } as any);
    const controller: any = new GamePlayerController(host, { game: host, viewport: host } as any);
    controller._program = { scripts: { "file:///main.sd": "" }, uri: "file:///main.sd", version: 1, compiled: true };
    const cache: any = getSharedAssetCache();
    const audio = gate();
    const audioStarted = gate();
    controller.ensureAudioContext = async () => {
      audioStarted.open();
      await audio.opened;
    };
    controller.listenToWorker = () => () => {};
    let handedOff = false;
    controller.createApp = () => {
      const app: any = {
        destroyed: false,
        initializing: Promise.resolve(),
        paused: false,
        init: async () => {
          cache.setDerivedPins(displayed);
        },
        destroy: async () => {
          app.destroyed = true;
          cache.handOffDerivedPins(displayed);
          handedOff = true;
        },
      };
      return app;
    };
    const releases = releasesOf(controller);

    const play = controller.startGameAndApp();
    await audioStarted.opened;
    controller.dispose();
    await Promise.all(releases);
    audio.open();

    expect(await play).toBe(false);
    expect(handedOff).toBe(true);
    expect([...cache._derivedPins()]).toEqual([]);
  });
});
