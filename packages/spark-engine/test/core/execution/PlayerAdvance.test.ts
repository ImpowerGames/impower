import { describe, expect, test } from "vitest";
import { PlayerAdvance, type AdvanceParts } from "../../../src/game/core/execution/PlayerAdvance";

const MENU = [
  { address: 10, parts: [" Left "] },
  { address: 20, parts: ["Right"] },
];

const advanceOf = (options: { ended?: boolean; behindLatest?: boolean; chosen?: number; menuShown?: boolean; passes?: boolean[]; refusal?: string } = {}) => {
  const calls: string[] = [];
  const passes = [...(options.passes ?? [])];
  const call =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args.map((arg) => JSON.stringify(arg))].join(" "));
  const current = {
    checkpoint: 5,
    chosen: options.chosen,
    shown: { choices: options.menuShown === false ? [] : [{}, {}] },
  };
  const parts = {
    view: { documentLocationOf: (address: number) => ({ uri: `at ${address}` }) },
    runner: { menuShowing: () => MENU, choose: (_: unknown, index: number) => call("choose")(index) },
    beats: {
      ending: options.ended ? { kind: "fin" } : null,
      finishRun: (play: () => void) => {
        calls.push("finish run");
        play();
      },
    },
    history: { history: "history", skipForwardRefusal: options.refusal ?? null, run: { behindLatest: options.behindLatest ?? false, current }, forgetShownChoices: () => {} },
    reporter: {
      autoAdvancedToContinue: call("report auto"),
      clickedToContinue: call("report click"),
      chosePathToContinue: call("report choice"),
    },
  } as unknown as AdvanceParts;
  const advance = new PlayerAdvance(parts, {
    interpreter: { plainText: (text) => text.join("") },
    continue: call("continue"),
    checkpoint: call("checkpoint"),
    forkRun: call("fork"),
    rollForward: call("roll forward"),
    setSkipping: call("skipping"),
    finishShown: call("finish shown"),
    get passesShown() {
      return passes.shift() ?? false;
    },
    stopped: false,
  });
  return { advance, calls, current };
};

const ways: [string, (advance: PlayerAdvance) => void][] = [
  ["a click", (advance) => advance.clicked()],
  ["a click that finishes the run", (advance) => advance.clickedToFinishRun()],
  ["an automatic advance", (advance) => advance.autoAdvanced()],
  ["a choice", (advance) => advance.chose(1)],
];

describe("advancing", () => {
  test.each(ways)("%s does nothing after an ending", (_, act) => {
    const { advance, calls } = advanceOf({ ended: true });
    act(advance);
    expect(calls).toEqual([]);
  });

  test("reports what the player did, then continues", () => {
    const { advance, calls } = advanceOf();
    advance.clicked();
    advance.clickedToFinishRun();
    advance.autoAdvanced();
    expect(calls).toEqual([
      "report click",
      "continue",
      "report click",
      "finish run",
      "continue",
      "report auto",
      "continue",
    ]);
  });

  test("behind the latest beat a click goes forward through the history and an automatic advance waits", () => {
    const { advance, calls } = advanceOf({ behindLatest: true });
    advance.clicked();
    advance.clickedToFinishRun();
    advance.autoAdvanced();
    expect(calls).toEqual(["roll forward", "roll forward"]);
  });
});

describe("skipping ahead", () => {
  test("holds the skip state while it passes every line that waits for nothing, and clears it", () => {
    const { advance, calls } = advanceOf({ passes: [true, true] });
    expect(advance.skip()).toEqual({ moved: true, skipped: true, stopped: false, history: "history" });
    expect(calls).toEqual([
      "skipping true",
      "finish shown",
      "report click",
      "continue",
      "report auto",
      "continue",
      "report auto",
      "continue",
      "skipping false",
    ]);
  });

  test("gives up its press after a hundred lines that never wait", () => {
    const { advance, calls } = advanceOf({ passes: Array(500).fill(true) });
    advance.skip();
    expect(calls.filter((name) => name === "continue")).toHaveLength(101);
    expect(calls.at(-1)).toBe("skipping false");
  });

  test("is refused with the history's reason before anything changes", () => {
    const { advance, calls } = advanceOf({ refusal: "Make a choice to skip on." });
    expect(advance.skip()).toEqual({ moved: false, reason: "Make a choice to skip on.", history: "history" });
    expect(calls).toEqual([]);
  });
});

describe("a choice", () => {
  test("is taken, checkpointed and reported with its text and place before the story continues", () => {
    const { advance, calls, current } = advanceOf();
    advance.chose(0);
    expect(current.chosen).toBe(0);
    expect(calls).toEqual([
      "choose 0",
      "checkpoint",
      'report choice {"uri":"at 10"} {"checkpoint":5,"text":"Left"}',
      "continue",
    ]);
  });

  test("made again on a beat behind the latest goes forward, and another one forks the run", () => {
    const same = advanceOf({ behindLatest: true, chosen: 1 });
    same.advance.chose(1);
    expect(same.calls).toEqual(["roll forward"]);
    const other = advanceOf({ behindLatest: true, chosen: 1 });
    other.advance.chose(0);
    expect(other.calls.slice(0, 2)).toEqual(["fork", "choose 0"]);
  });

  test("out of range is refused before anything changes", () => {
    for (const index of [-1, 2, 0.5]) {
      const { advance, calls } = advanceOf();
      expect(() => advance.chose(index)).toThrow("choice out of range");
      expect(calls).toEqual([]);
    }
  });

  test("of a beat that shows no menu is reported without a text", () => {
    const { advance, calls } = advanceOf({ menuShown: false });
    advance.chose(1);
    expect(calls).toContain('report choice {"uri":"at 20"} null');
  });
});
