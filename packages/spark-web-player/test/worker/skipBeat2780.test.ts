import { EventMessage } from "@impower/spark-engine/src/game/core/classes/messages/EventMessage";
import { SkipBeatMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SkipBeatMessage";
import { expect, it, vi } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const SOURCE = [
  "scene start",
  "  The first line.",
  "  The second line.",
  "  The third line.",
  "  choose",
  "    * [Go left.]",
  "      Went left.",
  "    * [Go right.]",
  "      Went right.",
  "  end",
  "end",
  "",
].join("\n");

const ENDING = [
  "scene start",
  "  The first line.",
  "  The second line.",
  "  The third line.",
  "end",
  "",
].join("\n");

const playing = async () => {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: ENDING }],
    startFrom: { file: MAIN_URI, line: 1 },
    manualClock: true,
  });
  const c = h.controller as any;
  await h.compile();
  await h.select(1);
  await settle(40);
  expect(await c.startGameAndApp()).toBe(true);
  await settle(40);
  await h.tick(1000 / 60, 120);
  const skip = async (direction: -1 | 1) => {
    expect(await c.skipBeat(direction)).toEqual({ moved: true });
    await settle(20);
  };
  const tap = async () => {
    c._app.emit(
      EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
    );
    await settle(10);
    await h.tick(1000 / 60, 120);
  };
  const state = () => c.getGameState().launchState;
  return { h, c, skip, tap, state };
};

it("plays on after skipping back from the end of the story", async () => {
  const { h, c, skip, tap, state } = await playing();
  try {
    for (let i = 0; i < 10 && state() !== "ended"; i += 1) {
      await skip(1);
    }
    expect(state()).toBe("ended");
    await skip(-1);
    expect(state()).toBe("play");
    expect(c.getGameState().paused).toBe(false);
    for (let i = 0; i < 4 && state() !== "ended"; i += 1) {
      await tap();
    }
    expect(state()).toBe("ended");
  } finally {
    h.dispose();
  }
}, 120_000);

it("keeps a paused game paused in both directions", async () => {
  const { h, c, skip, state } = await playing();
  try {
    await c.pauseGame();
    expect(state()).toBe("pause");
    await skip(1);
    expect(state()).toBe("pause");
    await skip(-1);
    expect(state()).toBe("pause");
  } finally {
    h.dispose();
  }
}, 120_000);

it("plays on through new lines, stops at a choice and goes back a line, asking the host nothing while a story plays", async () => {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
    startFrom: { file: MAIN_URI, line: 1 },
    manualClock: true,
  });
  const c = h.controller as any;
  try {
    await h.compile();
    await h.select(1);
    await settle(40);
    const asked = vi.spyOn(c, "requestHost").mockResolvedValue({ moved: false });
    await c.skipBeat(1);
    expect(asked).toHaveBeenCalledWith(SkipBeatMessage.type, { direction: 1 });
    asked.mockClear();
    expect(await c.startGameAndApp()).toBe(true);
    await settle(40);
    await h.tick(1000 / 60, 120);
    const refusal = () => c._bar.runHistory.history?.skipForwardRefusal;
    expect(refusal()).toBeNull();
    let presses = 0;
    while (presses < 10 && refusal() === null) {
      expect(await c.skipBeat(1)).toEqual({ moved: true });
      await settle(20);
      presses += 1;
    }
    expect(refusal()).toBe("Make a choice to skip on.");
    expect(h.overlay.textContent).toContain("Go left.");
    expect(await c.skipBeat(1)).toEqual({ moved: false });
    expect(await c.skipBeat(-1)).toEqual({ moved: true });
    await settle(20);
    expect(refusal()).toBeNull();
    expect(asked).not.toHaveBeenCalledWith(SkipBeatMessage.type, expect.anything());
  } finally {
    h.dispose();
  }
}, 120_000);
