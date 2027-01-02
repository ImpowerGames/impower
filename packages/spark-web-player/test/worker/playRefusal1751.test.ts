import { GameExitedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameExitedMessage";
import { startSceneDiagnostics } from "@impower/sparkdown/src/compiler/validators";
import { describe, expect, it, vi } from "vitest";
import { createPlayerHarness, holdFirstInit, MAIN_URI, runButton, settle } from "./playerHarness";

const START = "scene start\n  Hello.\nend\n";

const harness = async () => {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: START }],
    startFrom: { file: MAIN_URI, line: 1 },
  });
  const win = h.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
  return h;
};

const NO_STORY = "external message(x)\nscene other\n  Other.\nend\n";

const within = <T>(promise: Promise<T>, ms = 10000) =>
  Promise.race([
    promise,
    new Promise<string>((resolve) => setTimeout(() => resolve(`still waiting after ${ms} ms`), ms)),
  ]);

const coldHarness = async () => {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: NO_STORY }],
    startFrom: { file: MAIN_URI, line: 1 },
  });
  return h;
};

const button = (h: Awaited<ReturnType<typeof harness>>) => {
  const { mode, refusal } = runButton(h);
  return { mode, refusal };
};

describe("PLAY in the player while the story has no start scene", { timeout: 120000 }, () => {
  it("is refused, and the Run button says why, while no scene is named start", async () => {
    const h = await harness();
    try {
      await h.compile();
      await h.edit([{ text: "scene other\n  Other.\nend\n" }]);
      const result = await h.compile();
      expect(result.program.playRefusal).toBe(startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
      expect(button(h)).toEqual({ mode: "run", refusal: startSceneDiagnostics["no-start-scene"].text.replaceAll("`", "") });
      expect(await h.controller.startGameAndApp()).toBe(false);
    } finally {
      h.dispose();
    }
  });

  it("is refused after a compile that produced no story, rather than playing the story before it", async () => {
    const h = await harness();
    try {
      await h.compile();
      await h.edit([{ text: "external message(x)\nscene other\n  Other.\nend\n" }]);
      const result = await h.compile();
      expect(result.program.runnable).toBe(false);
      expect(result.program.playRefusal).toBe(startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
      expect(button(h)).toEqual({ mode: "run", refusal: startSceneDiagnostics["no-start-scene"].text.replaceAll("`", "") });
      expect(await h.controller.startGameAndApp()).toBe(false);
    } finally {
      h.dispose();
    }
  });

  it("is refused, not left waiting, when the first compile produced no story", async () => {
    const h = await coldHarness();
    try {
      const result = await h.compile();
      expect(result.program.runnable).toBe(false);
      expect(result.program.playRefusal).toBe(startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
      expect(await within(h.controller.startGameAndApp())).toBe(false);
      expect(
        await within(h.controller.handleStartGame({ id: 1, params: {} })),
      ).toMatchObject({ error: { message: startSceneDiagnostics["no-start-scene"].text.replaceAll("`", "") } });
    } finally {
      h.dispose();
    }
  });

  it("is refused when PLAY was asked for before the first compile arrived", async () => {
    const h = await coldHarness();
    try {
      const started = within(h.controller.startGameAndApp());
      await h.compile();
      expect(await started).toBe(false);
    } finally {
      h.dispose();
    }
  });

  it("plays again once a start scene compiles", async () => {
    const h = await harness();
    try {
      await h.edit([{ text: "scene other\n  Other.\nend\n" }]);
      await h.compile();
      await h.edit([{ text: START }]);
      await h.compile();
      expect(button(h).refusal).toBeNull();
      expect(await h.controller.startGameAndApp()).toBe(true);
    } finally {
      h.dispose();
    }
  });
});

describe("the player's start and restart gate while the story has no start scene", { timeout: 120000 }, () => {
  const NO_START = "scene other\n  Other.\nend\n";

  const exits = (h: Awaited<ReturnType<typeof harness>>) =>
    h.toEditor.filter((m: unknown) => GameExitedMessage.type.isNotification(m));

  const playing = async () => {
    const h = await harness();
    await h.compile();
    expect(await h.controller.startGameAndApp()).toBe(true);
    expect(h.controller.playing).toBe(true);
    return h;
  };

  it("keeps the running game when an edit leaves the story with no start scene", async () => {
    const h = await playing();
    try {
      await h.edit([{ text: NO_START }]);
      const result = await h.compile();
      expect(result.program.playRefusal).toBe(startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
      await new Promise((resolve) => setTimeout(resolve, 2500));
      expect(exits(h)).toEqual([]);
      expect(h.controller.playing).toBe(true);
    } finally {
      h.dispose();
    }
  });

  it("answers RestartGame with the refusal and tells the host the game ended", async () => {
    const h = await playing();
    try {
      await h.edit([{ text: NO_START }]);
      await h.compile();
      expect(
        await within(h.controller.handleRestartGame({ id: 7, params: {} })),
      ).toMatchObject({ error: { message: startSceneDiagnostics["no-start-scene"].text.replaceAll("`", "") } });
      expect(exits(h)).toHaveLength(1);
      expect(h.controller.playing).toBe(false);
    } finally {
      h.dispose();
    }
  });

  it("refuses a start still under way when the refusal arrives, rather than playing the story before it", async () => {
    const h = await harness();
    try {
      await h.compile();
      await settle(20);
      const { release } = holdFirstInit(h);
      const starting = within(h.controller.handleStartGame({ id: 8, params: {} }));
      await settle(40);
      await h.edit([{ text: NO_STORY }]);
      const result = await h.compile();
      expect(result.program.runnable).toBe(false);
      expect(result.program.playRefusal).toBe(startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
      release();
      expect(await starting).toMatchObject({ error: { message: startSceneDiagnostics["no-start-scene"].text.replaceAll("`", "") } });
      await settle(40);
      expect(h.controller.playing).toBe(false);
    } finally {
      h.dispose();
    }
  });
});

describe("a start the refusal cancels", { timeout: 120000 }, () => {
  const NO_START = "scene other\n  Other.\nend\n";

  const exits = (h: Awaited<ReturnType<typeof harness>>) =>
    h.toEditor.filter((m: unknown) => GameExitedMessage.type.isNotification(m));

  const holdingStart = async () => {
    const h = await harness();
    await h.compile();
    await settle(20);
    const { release } = holdFirstInit(h);
    const starting = within(h.controller.handleStartGame({ id: 9, params: {} }));
    await settle(40);
    return { h, release, starting };
  };

  it("leaves the preview of the story that refused it on screen", async () => {
    const { h, release, starting } = await holdingStart();
    try {
      await h.edit([{ text: NO_START }]);
      await h.compile();
      release();
      expect(await starting).toMatchObject({ error: { message: startSceneDiagnostics["no-start-scene"].text.replaceAll("`", "") } });
      await settle(60);
      await vi.waitFor(() => expect(h.overlay.textContent).toContain("Other."), { timeout: 15000 });
      expect(h.controller.playing).toBe(false);
    } finally {
      h.dispose();
    }
  });

  it("keeps Run and sends no exit when another PLAY is refused meanwhile", async () => {
    const { h, release, starting } = await holdingStart();
    try {
      await h.edit([{ text: NO_STORY }]);
      await h.compile();
      expect(
        await within(h.controller.handleStartGame({ id: 10, params: {} })),
      ).toMatchObject({ error: { message: startSceneDiagnostics["no-start-scene"].text.replaceAll("`", "") } });
      release();
      await starting;
      await settle(60);
      expect(button(h).mode).toBe("run");
      expect(exits(h)).toHaveLength(0);
    } finally {
      h.dispose();
    }
  });

  it("sends one exit when the author stops while the refusal cancels the start", async () => {
    const { h, release, starting } = await holdingStart();
    try {
      await h.edit([{ text: NO_STORY }]);
      await h.compile();
      const stopping = h.controller.stopGame("quit");
      release();
      await starting;
      await stopping;
      await settle(60);
      expect(exits(h)).toHaveLength(1);
      expect(h.controller.playing).toBe(false);
    } finally {
      h.dispose();
    }
  });
});

describe("the start's own check of the refusal", { timeout: 120000 }, () => {
  const exits = (h: Awaited<ReturnType<typeof harness>>) =>
    h.toEditor.filter((m: unknown) => GameExitedMessage.type.isNotification(m));

  it("lets a start go ahead, with its app, when a valid compile clears the refusal before it plays", async () => {
    const h = await harness();
    try {
      await h.compile();
      await settle(20);
      const { apps, release } = holdFirstInit(h);
      const starting = within(h.controller.handleStartGame({ id: 11, params: {} }));
      await settle(40);
      await h.edit([{ text: NO_STORY }]);
      await h.compile();
      await h.edit([{ text: START }]);
      await h.compile();
      expect(h.controller._playRefusal).toBeUndefined();
      release();
      expect(await starting).toMatchObject({ result: { success: true } });
      expect(h.controller.playing).toBe(true);
      expect(apps[0].destroyed).toBeFalsy();
      expect(exits(h)).toHaveLength(0);
    } finally {
      h.dispose();
    }
  });

  it("sends one exit for the one run that began when two restarts overlap the refusal", async () => {
    const h = await harness();
    try {
      await h.compile();
      expect(await h.controller.startGameAndApp()).toBe(true);
      const { release } = holdFirstInit(h);
      const first = h.controller.restartGame();
      await settle(40);
      const second = h.controller.restartGame();
      await settle(40);
      await h.edit([{ text: NO_STORY }]);
      await h.compile();
      release();
      await Promise.all([within(first), within(second)]);
      await settle(60);
      expect(exits(h)).toHaveLength(1);
      expect(exits(h)[0]?.params.reason).toBe("invalidated");
      expect(h.controller.playing).toBe(false);
      expect(button(h).mode).toBe("run");
    } finally {
      h.dispose();
    }
  });
});

describe("the Run button after a refused start", { timeout: 120000 }, () => {
  it("reads Stop for a newer PLAY that started while the refused one recovered", async () => {
    const h = await harness();
    try {
      await h.compile();
      await settle(20);
      let recover!: () => void;
      const recovering = new Promise<void>((resolve) => (recover = resolve));
      const showPreview = h.controller.showPreviewAfterRefusal.bind(h.controller);
      let calls = 0;
      h.controller.showPreviewAfterRefusal = async () => {
        if (++calls === 1) {
          await recovering;
        }
        return showPreview();
      };
      const { release } = holdFirstInit(h);
      const refused = within(h.controller.handleStartGame({ id: 20, params: {} }));
      await settle(40);
      await h.edit([{ text: NO_STORY }]);
      await h.compile();
      release();
      await vi.waitFor(() => expect(calls).toBe(1), { timeout: 15000 });
      await h.edit([{ text: START }]);
      await h.compile();
      const newer = within(h.controller.handleStartGame({ id: 21, params: {} }));
      expect(await newer).toMatchObject({ result: { success: true } });
      recover();
      expect(await refused).toMatchObject({ error: { message: startSceneDiagnostics["no-start-scene"].text.replaceAll("`", "") } });
      await settle(60);
      expect(h.controller.playing).toBe(true);
      expect(button(h).mode).toBe("stop");
    } finally {
      h.dispose();
    }
  });
});
