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
