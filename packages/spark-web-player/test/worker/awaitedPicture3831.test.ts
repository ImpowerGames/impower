import { StartGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/StartGameMessage";
import { RestartGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/RestartGameMessage";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AWAITED_PICTURE_LIMIT_MS } from "../../src/utils/AwaitedPicture";
import { PlayMessage } from "../../src/main/workers/messages/PlayMessage";
import { createPlayerHarness, MAIN_URI, runButton, settle } from "./playerHarness";

const SOURCE = `scene start
  HERO:
    The first line.

  HERO:
    The second line.

  HERO:
    The third line.
end
`;

const lineOf = (text: string, source = SOURCE) =>
  source.split("\n").findIndex((line) => line.includes(text));
const FIRST = lineOf("The first line.");
const SECOND = lineOf("The second line.");

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

interface Change {
  value: string | null;
  text: string;
}

let open: Harness[] = [];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const h of open.splice(0)) {
    h.dispose();
  }
});

const until = async (read: () => boolean, why: string) => {
  for (let i = 0; i < 400 && !read(); i++) {
    await settle(2);
  }
  expect(read(), why).toBe(true);
};

const gate = () => {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => (release = resolve));
  return { opened, release };
};

const awaiting = (h: Harness): string | null =>
  h.controller.getGameState().awaitingPicture;

const player = async (options: { source?: string; line?: number } = {}) => {
  const line = options.line ?? FIRST;
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: options.source ?? SOURCE }],
    startFrom: { file: MAIN_URI, line },
  });
  open.push(h);
  const win = h.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
  h.workspace.selectTextDocument = async (params: any) => {
    h.workspace.selections.push(params);
    await h.select(params.selectedRange.start.line, params.textDocument.uri);
  };
  await h.compile();
  await h.select(line);
  expect(awaiting(h)).toBeNull();
  const changes: Change[] = [];
  let last: string | null = null;
  const record = (e: any) => {
    const message = e.detail;
    if (message.method === "preview/didChangeGameState") {
      const value = message.params.awaitingPicture;
      if (value !== last) {
        last = value;
        changes.push({ value, text: h.overlay.textContent ?? "" });
      }
    }
  };
  h.controller.host.addEventListener("jsonrpc", record);
  return { h, changes };
};

const values = (changes: Change[]) => changes.map(({ value }) => value);

const playing = async (options: { source?: string; line?: number } = {}) => {
  const made = await player(options);
  await made.h.controller.run();
  await until(() => awaiting(made.h) === null, "the first line never came");
  made.changes.splice(0);
  return made;
};

const holdPlay = (h: Harness) => {
  const held = gate();
  const request = h.link.request.bind(h.link);
  const state = { asked: false };
  (h.link as any).request = async (type: any, params: any) => {
    if (type.method === PlayMessage.method && !state.asked) {
      state.asked = true;
      await held.opened;
    }
    return request(type, params);
  };
  return { ...held, state };
};

const refusePlay = (h: Harness) => {
  const request = h.link.request.bind(h.link);
  (h.link as any).request = async (type: any, params: any) =>
    type.method === PlayMessage.method
      ? { run: 7, built: false, refusal: "The story cannot start here." }
      : request(type, params);
};

describe("the picture a start is waiting for", () => {
  const starts: [string, (h: Harness) => Promise<unknown>][] = [
    ["Run", (h) => h.controller.run()],
    ["a host's start request", (h) => h.controller.handleStartGame(StartGameMessage.type.request({}))],
  ];
  it.each(starts)("is awaited from the press of %s until the first line is on the page", async (_name, start) => {
    const { h, changes } = await player();
    const started = start(h);
    expect(awaiting(h)).toBe("play");
    expect(runButton(h).mode).toBe("stop");
    await started;
    await until(() => awaiting(h) === null, "the first line never came");
    expect(values(changes)).toEqual(["play", null]);
    expect(changes[1]!.text).toContain("The first line.");
    expect(runButton(h).mode).toBe("stop");
  }, 120_000);

  it("stays until the frame that shows the first line has been painted", async () => {
    const { h, changes } = await player();
    const win = h.overlay.ownerDocument.defaultView as any;
    Object.defineProperty(h.overlay.ownerDocument, "visibilityState", { value: "visible", configurable: true });
    const frame = win.requestAnimationFrame;
    const held: (() => void)[] = [];
    let fired = false;
    const spy = vi.fn((callback: () => void) => {
      if (fired) {
        held.push(callback);
        return held.length;
      }
      return frame.call(win, callback);
    });
    win.requestAnimationFrame = spy;
    vi.stubGlobal("requestAnimationFrame", spy);
    const started = h.controller.run();
    await until(() => !!h.controller._app?.ui && !!h.controller._appPlay, "the game was never built");
    const marks = h.controller._app.ui._batchMarks;
    const report = marks.onFired;
    marks.onFired = () => {
      fired = true;
      report();
    };
    await until(() => fired, "the first line never fired");
    await settle(20);
    expect(h.overlay.textContent).toContain("The first line.");
    expect(awaiting(h)).toBe("play");
    fired = false;
    for (const callback of held.splice(0)) {
      callback();
    }
    await started;
    await until(() => awaiting(h) === null, "the painted line never ended the wait");
    expect(values(changes)).toEqual(["play", null]);
    win.requestAnimationFrame = frame;
  }, 120_000);

  const restarts: [string, (h: Harness) => Promise<unknown>][] = [
    ["Restart", (h) => h.controller.restart()],
    ["a host's restart request", (h) => h.controller.handleRestartGame(RestartGameMessage.type.request({}))],
  ];
  it.each(restarts)("is awaited again from the press of %s, whatever the old run still draws", async (_name, restart) => {
    const { h, changes } = await playing();
    const old = h.controller._app;
    const restarted = restart(h);
    expect(awaiting(h)).toBe("play");
    old.ui._batchMarks.onFired();
    expect(awaiting(h)).toBe("play");
    await restarted;
    await until(() => awaiting(h) === null, "the first line never came back");
    expect(h.controller._app).not.toBe(old);
    expect(values(changes)).toEqual(["play", null]);
    expect(changes[1]!.text).toContain("The first line.");
  }, 120_000);

  it("ends when the start is refused without leaving the preview", async () => {
    const { h, changes } = await player();
    h.controller.refusePlay("The program cannot run.");
    await h.controller.run();
    expect(values(changes)).toEqual(["play", null]);
    expect(runButton(h).mode).toBe("run");
    expect(h.overlay.textContent).toContain("The first line.");
  }, 120_000);

  it("ends when the start leaves no game", async () => {
    const { h, changes } = await player();
    h.controller.startWorkerPlay = async () => false;
    await h.controller.run();
    expect(values(changes)).toEqual(["play", null]);
    expect(runButton(h).mode).toBe("run");
  }, 120_000);

  it("turns into the preview's when the worker refuses the start, until the preview is back", async () => {
    const { h, changes } = await player();
    refusePlay(h);
    await h.controller.run();
    await until(() => awaiting(h) === null, "the preview never came back");
    expect(values(changes)).toEqual(["play", "preview", null]);
    expect(changes[2]!.text).toContain("The first line.");
    expect(runButton(h).mode).toBe("run");
  }, 120_000);

  it("ends when a breakpoint holds the first line before it draws", async () => {
    const { h } = await player();
    h.controller._options.debugging = true;
    await h.controller.handleEnableGameDebug({ id: 1 });
    await h.controller.handleSetGameBreakpoints({
      id: 2,
      params: { breakpoints: [{ file: MAIN_URI, line: FIRST }] },
    });
    await h.controller.run();
    await until(() => awaiting(h) === null, "a held start waits forever");
  }, 120_000);

  it("ends when the story is over before it shows a line", async () => {
    const source = "scene start\n  & x = 1\nend\n";
    const { h } = await player({ source, line: 1 });
    await h.controller.run();
    await until(() => awaiting(h) === null, "an empty story waits forever");
  }, 120_000);
});

describe("the picture a stop is waiting for", () => {
  it("is awaited from the press until the preview's line is on the page", async () => {
    const { h, changes } = await playing();
    const stopped = h.controller.stop();
    expect(awaiting(h)).toBe("preview");
    expect(runButton(h).mode).toBe("run");
    await stopped;
    await until(() => awaiting(h) === null, "the preview never came back");
    expect(values(changes)).toEqual(["preview", null]);
    expect(changes[1]!.text).toContain("The first line.");
    expect(runButton(h).mode).toBe("run");
  }, 120_000);

  it("ends when there is no line to show", async () => {
    const { h, changes } = await playing();
    h.controller.endWorkerPlay = async () => {
      h.controller._workerPlay = undefined;
      return null;
    };
    h.controller._options.startFrom = undefined;
    await h.controller.stop();
    expect(values(changes)).toEqual(["preview", null]);
  }, 120_000);

  it("ends when the stop asks for no line", async () => {
    const { h, changes } = await playing();
    await h.controller.stopGame("error", undefined, { select: false });
    expect(values(changes)).toEqual(["preview", null]);
  }, 120_000);

  it("ends when the stop opens a definition panel", async () => {
    const { h, changes } = await playing();
    const drawn = vi.fn();
    h.controller.updatePreview = drawn;
    h.controller._inspectorCaret = { uri: MAIN_URI, line: 0, character: 0 };
    h.controller._inspectorFollowsCursor = true;
    h.controller._inspectorVisible = true;
    h.controller.inspectStoppedDefinition = async () => true;
    Object.defineProperty(h.overlay.ownerDocument, "visibilityState", { value: "visible", configurable: true });
    await h.controller.stop();
    expect(drawn).not.toHaveBeenCalled();
    expect(values(changes)).toEqual(["preview", null]);
  }, 120_000);

  it("ends when the preview's update draws nothing", async () => {
    const { h, changes } = await playing();
    h.controller.drawPreview = async () => {
      h.controller._previewUpdates += 1;
      return false;
    };
    await h.controller.stop();
    expect(values(changes)).toEqual(["preview", null]);
  }, 120_000);
});

describe("a stop during a start", () => {
  const comesBack = async (h: Harness) => {
    await until(() => awaiting(h) === null, "the preview never came back");
    expect(h.controller.playing).toBe(false);
    expect(runButton(h).mode).toBe("run");
    expect(h.overlay.textContent).toContain("The first line.");
  };

  it("brings the preview back while Run still waits for the audio context", async () => {
    const { h, changes } = await player();
    const audio = gate();
    h.controller.ensureAudioContext = () => audio.opened;
    const started = h.controller.run();
    expect(runButton(h).mode).toBe("stop");
    const stopped = h.controller.stop();
    audio.release();
    await Promise.all([started, stopped]);
    await comesBack(h);
    expect(values(changes)).toEqual(["play", "preview", null]);
  }, 120_000);

  it("brings the preview back before the game exists, and the older start leaves the stop's wait alone", async () => {
    const { h, changes } = await player();
    const held = holdPlay(h);
    const started = h.controller.run();
    await until(() => held.state.asked, "Run never asked for the game");
    const drawing = gate();
    const drawPreview = h.controller.drawPreview.bind(h.controller);
    let asked = false;
    h.controller.drawPreview = async (...args: unknown[]) => {
      asked = true;
      await drawing.opened;
      return drawPreview(...args);
    };
    const stopped = h.controller.stop();
    await until(() => asked, "Stop never drew the preview");
    held.release();
    await started;
    expect(awaiting(h)).toBe("preview");
    drawing.release();
    await stopped;
    await comesBack(h);
    expect(values(changes)).toEqual(["play", "preview", null]);
  }, 120_000);

  it("brings the preview back while a restart takes the old run down", async () => {
    const { h, changes } = await playing();
    const down = gate();
    const destroy = h.controller.destroyGameAndApp.bind(h.controller);
    let first = true;
    h.controller.destroyGameAndApp = async () => {
      if (first) {
        first = false;
        await destroy();
        await down.opened;
        return;
      }
      await destroy();
    };
    const restarted = h.controller.restart();
    await settle(5);
    const stopped = h.controller.stop();
    down.release();
    await Promise.all([restarted, stopped]);
    await comesBack(h);
    expect(values(changes)).toEqual(["play", "preview", null]);
  }, 120_000);

  it("gives way to a newer start", async () => {
    const { h, changes } = await playing();
    const stopped = h.controller.stop();
    expect(runButton(h).mode).toBe("run");
    const started = h.controller.run();
    expect(runButton(h).mode).toBe("stop");
    await Promise.all([stopped, started]);
    await until(() => awaiting(h) === null, "the first line never came");
    expect(h.controller.playing).toBe(true);
    expect(values(changes)).toEqual(["preview", "play", null]);
    expect(changes[2]!.text).toContain("The first line.");
  }, 120_000);
});

describe("a picture that never comes", () => {
  it("is given up after 15 seconds, and the button starts a game again", async () => {
    const { h, changes } = await player();
    const audio = gate();
    h.controller.ensureAudioContext = () => audio.opened;
    vi.useFakeTimers();
    const started = h.controller.run();
    vi.advanceTimersByTime(AWAITED_PICTURE_LIMIT_MS - 1);
    expect(awaiting(h)).toBe("play");
    vi.advanceTimersByTime(1);
    expect(awaiting(h)).toBeNull();
    expect(runButton(h).mode).toBe("run");
    expect(values(changes)).toEqual(["play", null]);
    vi.useRealTimers();
    h.controller._stops += 1;
    audio.release();
    await started;
  }, 120_000);

  it("is given up when the player goes away", async () => {
    const { h, changes } = await player();
    h.controller.ensureAudioContext = () => new Promise(() => {});
    void h.controller.run();
    expect(awaiting(h)).toBe("play");
    h.controller.dispose();
    expect(values(changes)).toEqual(["play", null]);
  }, 120_000);
});

describe("the second line", () => {
  it("is not awaited: the wait ended with the first", async () => {
    const { h, changes } = await playing({ line: SECOND });
    await h.select(FIRST);
    expect(changes).toEqual([]);
  }, 120_000);
});
