import { DisableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/DisableGameDebugMessage";
import { EnableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/EnableGameDebugMessage";
import { SetGameBreakpointsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameBreakpointsMessage";
import { SetGameDataBreakpointsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameDataBreakpointsMessage";
import { SetGameFunctionBreakpointsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetGameFunctionBreakpointsMessage";
import { describe, expect, it } from "vitest";
import { PlayMessage } from "../../src/main/workers/messages/PlayMessage";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const SOURCE = `-> start

scene start
  HERO:
    The first line.

  HERO:
    The line after.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((l) => l.includes(text));
const FIRST = lineOf("The first line.");

const displayingGame = (h: any) => h.workerState.gameState.game;

const stopsAt = (game: any, line: number): boolean =>
  (game._breakpoints.addresses as number[]).includes(game.locator.addressAt(MAIN_URI, line));

describe("debugger settings", () => {
  it("gives the game it builds the debugger settings made before it existed", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    try {
      expect(displayingGame(h) == null).toBe(true);
      const breakpoints = [{ file: MAIN_URI, line: FIRST }];
      const answered = await h.controller.handleSetGameBreakpoints(
        SetGameBreakpointsMessage.type.request({ breakpoints }),
      );
      const answeredFunctions = await h.controller.handleSetGameFunctionBreakpoints(
        SetGameFunctionBreakpointsMessage.type.request({
          functionBreakpoints: [{ name: "greet" }],
        }),
      );
      const answeredData = await h.controller.handleSetGameDataBreakpoints(
        SetGameDataBreakpointsMessage.type.request({
          dataBreakpoints: [{ dataId: "mood" }],
        }),
      );
      expect(answered.result).toEqual({ breakpoints: [] });
      expect(answeredFunctions.result).toEqual({ functionBreakpoints: [] });
      expect(answeredData.result).toEqual({ dataBreakpoints: [] });
      const enabled = await h.controller.handleEnableGameDebug(
        EnableGameDebugMessage.type.request({}),
      );
      expect("error" in enabled).toBe(false);

      await h.compile();
      await settle(40);

      const game = displayingGame(h);
      expect(game != null).toBe(true);
      expect(game.context.system.debugging).toBe(true);
      expect(stopsAt(game, FIRST)).toBe(true);
    } finally {
      h.dispose();
    }
  }, 120_000);

  it("shows the preview after STOP with the debugger settings made while PLAY ran", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    try {
      await h.compile();
      await h.select(FIRST);
      await settle(40);
      await h.controller.handleEnableGameDebug(EnableGameDebugMessage.type.request({}));
      await h.controller.handleSetGameBreakpoints(
        SetGameBreakpointsMessage.type.request({
          breakpoints: [{ file: MAIN_URI, line: FIRST }],
        }),
      );
      expect(displayingGame(h).context.system.debugging).toBe(true);

      expect(await h.controller.startGameAndApp()).toBe(true);
      await settle(40);
      await h.controller.handleDisableGameDebug(DisableGameDebugMessage.type.request({}));
      await h.controller.handleSetGameBreakpoints(
        SetGameBreakpointsMessage.type.request({ breakpoints: [] }),
      );
      const win = h.overlay.ownerDocument.defaultView as any;
      win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
      await h.controller.stopGame("quit");
      await h.select(FIRST);
      await settle(40);

      const game = displayingGame(h);
      expect(game.context.system.debugging).toBeFalsy();
      expect(stopsAt(game, FIRST)).toBe(false);
    } finally {
      h.dispose();
    }
  }, 120_000);
});

describe("a worker that cannot be asked, and PLAY that is starting", () => {
  it("answers the editor when the worker cannot be asked", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    try {
      await h.compile();
      (h.link as any).request = async () => {
        throw new Error("the worker is gone");
      };
      const enabled = await h.controller.handleEnableGameDebug(
        EnableGameDebugMessage.type.request({}),
      );
      expect("error" in enabled).toBe(true);
      const disabled = await h.controller.handleDisableGameDebug(
        DisableGameDebugMessage.type.request({}),
      );
      expect("error" in disabled).toBe(true);
    } finally {
      h.dispose();
    }
  }, 120_000);

  it("gives the game PLAY starts the mode the editor asked for meanwhile", async () => {
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: FIRST },
    });
    try {
      await h.compile();
      await h.select(FIRST);

      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const request = h.link.request.bind(h.link);
      (h.link as any).request = async (type: any, params: any) => {
        if (type.method === PlayMessage.method) {
          await held;
        }
        return request(type, params);
      };
      const played = h.controller.startGameAndApp();
      await settle(20);
      const enabled = await h.controller.handleEnableGameDebug(
        EnableGameDebugMessage.type.request({}),
      );
      expect("error" in enabled).toBe(false);
      release();
      expect(await played).toBe(true);
      await settle(40);

      expect(h.playing()?.context?.system?.debugging).toBe(true);
    } finally {
      h.dispose();
    }
  }, 120_000);
});
