import { describe, expect, it } from "vitest";
import { stepStarts } from "../../src/game/core/utils/programSteps";
import { playThrough, recordGame, type Played } from "../harness/runRecords";
import {
  CALLBACKS,
  CALLBACK_ERROR,
  CLOSURES,
  DEFAULT_CHOICE,
  MENUS,
  PLAIN_ERROR,
  SCENES,
  THREADS,
} from "../harness/runScripts";

const HELD = "  & held(t, function(a, b) return b < a end)\n";

const SCRIPTS: Record<string, string> = {
  CALLBACKS: CALLBACKS.replace(HELD, ""),
  CALLBACK_ERROR,
  CLOSURES,
  DEFAULT_CHOICE,
  MENUS,
  PLAIN_ERROR,
  SCENES,
  THREADS,
};

const play = (source: string, stepping: "batched" | "single"): Played => {
  const played = recordGame(source, { stepping });
  playThrough(played);
  return played;
};

describe("stepStarts", () => {
  it.each(Object.entries(SCRIPTS))(
    "splits what a batch executed into the instructions of %s, each with what it called back",
    (_, source) => {
      const batched = play(source, "batched");
      const root = batched.game.program.chunks!;
      const split = batched.results.flatMap(({ executed, standing }) => {
        const starts = stepStarts(root, executed, standing.at);
        return starts.map((start, i) => executed.slice(start, starts[i + 1]));
      });
      const ran = play(source, "single")
        .results.map(({ executed }) => executed)
        .filter((executed) => executed.length > 0);
      expect(split).toEqual(ran);
      expect(batched.results.length).toBeLessThan(ran.length);
    },
  );

  it("keeps a library function called through a variable with what it called back, when it ran last", () => {
    expect(CALLBACKS).toContain(HELD);
    const { game, results } = play(CALLBACKS, "single");
    const root = game.program.chunks!;
    const calls = results.filter(({ executed }) => executed.length > 1);
    expect(calls.length).toBeGreaterThan(5);
    for (const { executed, standing } of calls) {
      expect(stepStarts(root, executed, standing.at)).toEqual([0]);
    }
  });
});
