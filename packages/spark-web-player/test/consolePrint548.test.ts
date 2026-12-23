import { GamePrintedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GamePrintedMessage";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./worker/playerHarness";

const SOURCE = [
  "scene start",
  "  First.",
  "  Second.",
  '  & print("pockets", 2)',
  '  & warn("too heavy")',
  "  Third.",
  "end",
  "",
].join("\n");

describe("print() and warn() in the player (I-548)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("send a print to the host during PLAY and not from a scrubbed preview, and a warning's diagnostic from both", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: 5 },
    });
    const win = h.overlay.ownerDocument.defaultView as any;
    win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
    const printed = () =>
      h.toEditor
        .filter((m) => m.method === GamePrintedMessage.method)
        .map((m) => [m.params.message, m.params.location.range.start.line]);
    const diagnostics = () =>
      (
        h.toEditor.filter((m) => m.method === "sparkdown/runtimeDiagnostics").at(-1)?.params
          .diagnostics[MAIN_URI] ?? []
      ).map((d: any) => [d.message, d.severity, d.range.start.line]);
    try {
      await h.compile();
      await h.select(5);
      await settle(20);
      expect(printed()).toEqual([]);
      expect(diagnostics()).toEqual([["too heavy", 2, 4]]);
      await h.select(1);
      expect(await h.controller.startGameAndApp()).toBe(true);
      await settle(20);
      for (let i = 0; i < 5 && !printed().length; i += 1) {
        h.playing()?.continue();
        await settle(10);
      }
      expect(printed()).toEqual([["pockets 2", 3]]);
      expect(diagnostics()).toEqual([["too heavy", 2, 4]]);
    } finally {
      h.workerState.gameState.running?.destroy();
      h.dispose();
    }
  }, 120_000);
});
