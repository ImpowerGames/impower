import { describe, expect, it } from "vitest";
import { GameExecutedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameExecutedMessage";
import { DisableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/DisableGameDebugMessage";
import { EnableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/EnableGameDebugMessage";
import { GetGamePossibleBreakpointLocationsMessage } from "@impower/spark-engine/src/game/core/classes/messages/GetGamePossibleBreakpointLocationsMessage";
import { planPreviewHint } from "../../src/main/utils/previewHint";
import { PreviewHintMessage } from "../../src/main/workers/messages/PreviewHintMessage";
import { createPlayerHarness, MAIN_URI } from "./playerHarness";

const SOURCE = `define image.SPRITE_A {
  src = "https://example.com/a.png"
}

define image.SPRITE_B {
  src = "https://example.com/b.png"
}



scene start
  HERO:
    [[SPRITE_A]]
    The first line.

  HERO:
    [[SPRITE_B]]
    The line after.

  -> END

  HERO:
    A line no route reaches.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((l) => l.includes(text));
const FIRST = lineOf("The first line.");
const UNREACHED = lineOf("A line no route reaches.");
const AFTER = lineOf("The line after.");

async function reads() {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
    startFrom: { file: MAIN_URI, line: FIRST },
  });
  try {
    const compiled = await h.compile();
    const labels = () => ({
      failed: h.bar("#location-items").classList.contains("error"),
      title: h.bar("#location-items").getAttribute("title"),
      launch: h.bar("#launch-label").textContent,
      connection: h.bar("#connection-label").textContent,
      executed: h.bar("#executed-label").textContent,
      executionShown: !h.bar("#execution-info").hidden,
    });
    const executedSent = () =>
      h.toEditor
        .filter((m) => m.method === GameExecutedMessage.method)
        .map((m) => ({
          executedLines: m.params.executedLines,
          firstLocation: m.params.firstLocation,
          lastLocation: m.params.lastLocation,
          simulation: m.params.simulation,
        }));

    h.toEditor.length = 0;
    await h.select(AFTER);
    const reached = { labels: labels(), executed: executedSent() };

    h.toEditor.length = 0;
    await h.select(UNREACHED);
    const unreached = { labels: labels(), executed: executedSent() };

    const breakpoints = await h.controller.handleGetGamePossibleBreakpointLocations(
      GetGamePossibleBreakpointLocationsMessage.type.request({
        search: {
          uri: MAIN_URI,
          range: { start: { line: 0, character: 0 }, end: { line: 40, character: 0 } },
        },
      }),
    );

    const debugging = () => h.workerState.gameState.game?.context?.system?.debugging;
    const enabled = await h.controller.handleEnableGameDebug(
      EnableGameDebugMessage.type.request({}),
    );
    const debug = { answer: "error" in enabled, on: debugging() };
    const disabled = await h.controller.handleDisableGameDebug(
      DisableGameDebugMessage.type.request({}),
    );
    const undebug = { answer: "error" in disabled, on: debugging() };

    const prefetches = h.toPage
      .filter((m) => PreviewHintMessage.type.isNotification(m))
      .map((m) => m.params);
    return {
      reached,
      unreached,
      debug,
      undebug,
      breakpoints: breakpoints.result,
      prefetches,
      summary: compiled.program,
      program: h.workerState.gameState.game!.program,
    };
  } finally {
    h.dispose();
  }
}

describe("the preview's reads", () => {
  it("label, highlight and list breakpoints", async () => {
    const on = await reads();

    expect(on.summary.summary).toBe(true);
    const beatA = lineOf("[[SPRITE_A]]");
    const beatB = lineOf("[[SPRITE_B]]");
    expect(on.reached.executed.at(-1)?.executedLines).toEqual({
      [MAIN_URI]: { ranges: [beatA, beatA + 2, beatB, beatB + 2], last: beatB + 2 },
    });
    expect(on.unreached.executed.at(-1)?.executedLines).toEqual({
      [MAIN_URI]: { ranges: [UNREACHED, UNREACHED], last: UNREACHED },
    });
    expect(on.unreached.labels.failed).toBe(true);
    expect(on.unreached.labels.connection).toContain("🞪");
    expect(on.unreached.labels.executed).toMatch(/main : \d+/);
    expect(on.reached.executed.at(-1)?.firstLocation?.range.start.line).toBe(lineOf("[[SPRITE_A]]"));
    expect(on.reached.executed.at(-1)?.lastLocation?.range.start.line).toBe(lineOf("[[SPRITE_B]]"));
    expect(on.reached.labels.launch).toBe(`main : ${lineOf("[[SPRITE_A]]") + 1}`);
    expect(on.unreached.labels.launch).toBe(`main : ${lineOf("scene start") + 1}`);
    expect(on.unreached.labels.title).toMatch(/No path through this scene reaches this line/);
    for (const line of [lineOf("[[SPRITE_A]]"), lineOf("[[SPRITE_B]]"), UNREACHED]) {
      expect(on.breakpoints.lines).toContain(line);
    }
    expect(on.breakpoints.lines.length).toBeGreaterThan(0);
    expect(on.debug).toEqual({ answer: false, on: true });
    expect(on.undebug).toEqual({ answer: false, on: false });
  }, 120_000);

  it("send the files planned from the whole program once while they stay the same", async () => {
    const on = await reads();
    const first = planPreviewHint(on.program, MAIN_URI, AFTER, undefined, false)!;
    const second = planPreviewHint(on.program, MAIN_URI, UNREACHED, first.state, false);
    expect([first, second].map((plan) => plan?.predicted)).toEqual(
      Array(2).fill({ next: [], scene: [], successors: [], lines: { next: [], scene: [], successors: [] } }),
    );
    expect(second!.cursor).toEqual(first.cursor);
    expect(on.prefetches).toEqual([{ cursor: first.cursor, predicted: first.predicted }]);
    expect(on.prefetches[0]!.cursor.map((item: any) => item.src).join(" ")).toContain("b.png");
  }, 120_000);
});
