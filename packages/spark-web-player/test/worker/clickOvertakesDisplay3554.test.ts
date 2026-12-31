import { GameExecutedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameExecutedMessage";
import { GamePreviewedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GamePreviewedMessage";
import { GameWorkerRestartedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameWorkerRestartedMessage";
import { DidChangeGameStateMessage } from "@impower/spark-editor-protocol/src/protocols/preview/GameStateMessage";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WORKER_HANG_AFTER_MS } from "../../src/main/workers/WorkerWatchdog";
import { REPORT_HOLD_LIMIT_MS } from "../../src/utils/HeldReports";
import { atRest, createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const SOURCE = `define image.SPRITE_A {
  src = "https://example.com/a.png"
}

define image.SPRITE_B {
  src = "https://example.com/b.png"
}

replace layout stage {
  portrait #clear {
    image
  }
}
replace layout main {
  talkbox {
    speakername #clear {
      text
    }
    content #kind=dialogue #clear {
      text
    }
  }
}

scene start
  HERO:
    [[SPRITE_B]]
    The line on screen.

  HERO:
    [[SPRITE_A]]
    The line that waits for its picture.

  HERO:
    [[SPRITE_B]]
    The line that overtakes it.

  HERO: The line after.

  HERO: The last line.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((l) => l.includes(text));
const STANDING = lineOf("The line on screen.");
const WAITING = lineOf("The line that waits for its picture.");
const OVERTAKING = lineOf("The line that overtakes it.");
const AFTER = lineOf("The line after.");
const LAST = lineOf("The last line.");

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

const harnesses: Harness[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const h of harnesses.splice(0)) {
    h.dispose();
  }
});

async function standing(): Promise<{ h: Harness; showPicture: () => void }> {
  let showPicture!: () => void;
  const loaded = new Promise<void>((resolve) => (showPicture = resolve));
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
    startFrom: { file: MAIN_URI, line: STANDING },
    holdImage: (src) => (src.includes("a.png") ? loaded : undefined),
  });
  harnesses.push(h);
  await h.compile();
  await h.select(STANDING);
  await settle(40);
  return { h, showPicture };
}

const pathOf = (h: Harness) => {
  const path = (h.workerState.player as any).lastDisplayPath?.();
  return path?.beatOnly ? "beat" : path?.refused;
};

const executedLines = (h: Harness) =>
  h.toEditor
    .filter((message) => GameExecutedMessage.type.isNotification(message))
    .map((message) => message.params.lastLocation?.range.start.line);

const previewedCount = (h: Harness) =>
  h.toEditor.filter((message) => GamePreviewedMessage.type.isNotification(message)).length;

const quiet = async (h: Harness) => {
  await new Promise((resolve) => setTimeout(resolve, REPORT_HOLD_LIMIT_MS + 50));
  await settle(40);
  h.toEditor.length = 0;
};

const holdReports = async (h: Harness) => {
  await quiet(h);
  const setTimer = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number, ...rest: unknown[]) =>
    ms === REPORT_HOLD_LIMIT_MS ? undefined : setTimer(run, ms, ...rest)) as typeof setTimeout);
  Object.defineProperty(h.controller._app.ui, "batchWaiting", { configurable: true, get: () => true });
  await h.select(OVERTAKING);
  await settle(40);
  expect(executedLines(h)).toEqual([]);
};

const sentBefore = (h: Harness, first: string, then: string) => {
  const methods = h.toEditor.map((message) => message.method);
  expect(methods).toContain(first);
  expect(methods).toContain(then);
  expect(methods.lastIndexOf(first)).toBeLessThan(methods.lastIndexOf(then));
};

describe("a click that overtakes an unfinished display of the scene (I-3554)", () => {
  it("sends the held reports before the preview is torn down", async () => {
    const { h } = await standing();
    await holdReports(h);
    harnesses.splice(harnesses.indexOf(h), 1);
    h.dispose();
    await settle(40);
    sentBefore(h, GameExecutedMessage.method, DidChangeGameStateMessage.method);
    sentBefore(h, GamePreviewedMessage.method, DidChangeGameStateMessage.method);
  }, 240_000);

  it("sends the held reports before the worker restarts", async () => {
    const { h } = await standing();
    await holdReports(h);
    await h.hang({ busyMs: WORKER_HANG_AFTER_MS, location: null, routingTo: null });
    await settle(40);
    sentBefore(h, GameExecutedMessage.method, GameWorkerRestartedMessage.method);
    sentBefore(h, GamePreviewedMessage.method, GameWorkerRestartedMessage.method);
  }, 240_000);

  it("shows what a lone click shows, and only the overtaking display is built again", async () => {
    const lone = await standing();
    await lone.h.select(OVERTAKING);
    await settle(40);
    expect(pathOf(lone.h)).toBe("beat");
    const alone = atRest(lone.h.snapshotDOM());
    harnesses.splice(harnesses.indexOf(lone.h), 1);
    lone.h.dispose();

    const { h, showPicture } = await standing();
    const waiting = await h.selectWithoutWaiting(WAITING);
    await settle(40);
    expect(h.overlay.textContent).not.toContain("The line that waits for its picture.");

    await h.select(OVERTAKING);
    showPicture();
    await waiting.previewed;
    await settle(40);
    expect(pathOf(h)).toBe("unshown");
    expect(atRest(h.snapshotDOM())).toEqual(alone);

    await h.select(AFTER);
    await settle(40);
    expect(pathOf(h)).toBe("beat");
    expect(h.overlay.textContent).toContain("The line after.");
  }, 240_000);

  it("ends on the last of several quick clicks, then keeps the screen again", async () => {
    const { h, showPicture } = await standing();
    const clicks = [WAITING, AFTER, WAITING, OVERTAKING, LAST];
    const displays: Promise<void>[] = [];
    for (const line of clicks) {
      displays.push((await h.selectWithoutWaiting(line)).previewed);
    }
    showPicture();
    await Promise.all(displays);
    await settle(40);
    expect(h.overlay.textContent).toContain("The last line.");
    expect(h.controller.getGameState().position).toEqual({ uri: MAIN_URI, line: LAST });
    const quick = atRest(h.snapshotDOM());

    await h.select(AFTER);
    await settle(40);
    expect(pathOf(h)).toBe("beat");
    await h.select(LAST);
    await settle(40);
    expect(pathOf(h)).toBe("beat");
    expect(atRest(h.snapshotDOM())).toEqual(quick);
  }, 240_000);

  it("reports the line to the editor once its beat is shown", async () => {
    const { h } = await standing();
    await quiet(h);
    const setTimer = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number, ...rest: unknown[]) =>
      ms === REPORT_HOLD_LIMIT_MS ? undefined : setTimer(run, ms, ...rest)) as typeof setTimeout);
    let batchWaiting = true;
    Object.defineProperty(h.controller._app.ui, "batchWaiting", { configurable: true, get: () => batchWaiting });
    await h.select(OVERTAKING);
    await settle(40);
    expect(h.overlay.textContent).toContain("The line that overtakes it.");
    expect(executedLines(h)).toEqual([]);
    expect(previewedCount(h)).toBe(0);

    batchWaiting = false;
    await settle(40);
    expect(executedLines(h)).toHaveLength(1);
    expect(previewedCount(h)).toBe(1);
  }, 240_000);

  it("ends the editor's reports on the overtaking line", async () => {
    const { h, showPicture } = await standing();
    await quiet(h);
    await h.select(OVERTAKING);
    await quiet(h);
    await h.select(STANDING);
    await h.select(OVERTAKING);
    await new Promise((resolve) => setTimeout(resolve, REPORT_HOLD_LIMIT_MS + 50));
    const lone = executedLines(h).at(-1);
    expect(lone).toBeDefined();

    await h.select(STANDING);
    await quiet(h);
    const waiting = await h.selectWithoutWaiting(WAITING);
    await settle(20);
    await h.select(OVERTAKING);
    showPicture();
    await waiting.previewed;
    await new Promise((resolve) => setTimeout(resolve, REPORT_HOLD_LIMIT_MS + 50));
    expect(executedLines(h).at(-1)).toBe(lone);
  }, 240_000);
});
