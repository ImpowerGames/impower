import { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { SetStartingDisplayModeMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetStartingDisplayModeMessage";
import { BeatPresenter } from "@impower/spark-engine/src/game/core/execution/BeatPresenter";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RouteSearchLog } from "../src/main/workers/RouteSearchLog";
import { searchRouteTo } from "../src/main/workers/searchRouteTo";
import { createPlayerHarness, MAIN_URI, settle } from "./worker/playerHarness";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const BEATS = 60;

const LONG = [
  "store trust = 0",
  "",
  "scene start",
  ...Array.from({ length: BEATS }, (_, i) =>
    i % 3 === 0
      ? [`  Opening action ${i}.`]
      : [`  ${i % 3 === 1 ? "RAFFLES" : "BUNNY"}:`, `    Line ${i} of the talk.`],
  ).flat(),
  "  choose",
  "    * [Trust him.]",
  "      trust += 2",
  "    * [Doubt him.]",
  "      trust -= 1",
  "  end",
  "  He's watching Raffles.",
  "  RAFFLES:",
  "    Bunny.",
  "  Raffles turns to face him.",
  "  RAFFLES:",
  "    (searching his face)",
  "    _Do you understand_? {trust}",
  "  The thunder answers.",
  "end",
  "",
].join("\n");

const lineIn = (text: string, label: string) => {
  const line = text.split("\n").findIndex((l) => l.includes(label));
  expect(line, label).toBeGreaterThanOrEqual(0);
  return line;
};

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  expect(program.chunks, JSON.stringify(program.diagnostics)).toBeTruthy();
  return program;
}

function gameOf(program: unknown) {
  return gameUnderTest({
    program,
    now: () => 0,
    setTimeout: ((fn: Function) => {
      fn();
      return 0;
    }) as never,
  } as never);
}

function select(game: Game, text: string, label: string, log: RouteSearchLog) {
  game.setStartFrom({ file: URI, line: lineIn(text, label) }, "last");
  const to = game.startAddress!;
  const checkpoint = searchRouteTo(game, to, log, {});
  expect(game.simulation).toBe("success");
  return { to, checkpoint: JSON.parse(checkpoint!) };
}

function shownWhile(run: () => void): number {
  const showBeat = vi.spyOn(BeatPresenter.prototype as never, "showBeat" as never);
  try {
    run();
    return showBeat.mock.calls.length;
  } finally {
    showBeat.mockRestore();
  }
}

function selectAfter(text: string, first: string, second: string) {
  const program = compile(text);
  const kept = gameOf(program);
  const log = new RouteSearchLog();
  select(kept, text, first, log);
  let resumed!: ReturnType<typeof select>;
  const shown = shownWhile(() => {
    resumed = select(kept, text, second, log);
  });
  const fresh = select(gameOf(program), text, second, new RouteSearchLog());
  return { resumed, fresh, shown };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a selection on the program the last route was planned on", () => {
  for (const [first, second] of [
    ["He's watching Raffles.", "_Do you understand_?"],
    ["He's watching Raffles.", "Raffles turns to face him."],
    ["_Do you understand_?", "He's watching Raffles."],
    ["The thunder answers.", "Line 31 of the talk."],
  ] as const) {
    test(`replays only the beats after the last route's checkpoint when the caret moves from "${first}" to "${second}"`, () => {
      const { resumed, fresh, shown } = selectAfter(LONG, first, second);
      expect(shown).toBeLessThan(8);
      expect(resumed.to).toBe(fresh.to);
      expect(resumed.checkpoint).toEqual(fresh.checkpoint);
    }, 120_000);
  }

  const cases: Record<string, { text: string[]; first: string; second: string }> = {
    "an earlier line of a linear scene": {
      text: ["scene start", "  Alpha.", "  Beta.", "  Gamma.", "  Delta.", "end", ""],
      first: "Delta.",
      second: "Beta.",
    },
    "an earlier line inside a loop": {
      text: ["store count = 0", "", "scene start", "  Opening.", "  for i = 1, 5 do", "    & count = count + 1", "    First {count}.", "    Second {count}.", "  end", "end", ""],
      first: "Second {count}.",
      second: "First {count}.",
    },
    "a branch tunnelled into twice": {
      text: ["store n = 0", "", "scene start", "  Opening.", "  -> helper ->", "  Middle.", "  -> helper ->", "  done", "  branch helper", "    & n = n + 1", "    Visit {n}.", "    ->->", "  end", "end", ""],
      first: "Middle.",
      second: "Visit {n}.",
    },
    "a branch an earlier condition reaches with fewer forced conditions": {
      text: ["store a = false", "store b = false", 'store who = "none"', "", "scene start", "  if a then", '    & who = "first"', "    -> ending", "  end", "  Middle 1.", "  Middle 2.", "  if a then", "    if b then", '      & who = "second"', "      -> ending", "    end", "  end", "  After.", "  done", "  branch ending", "    Result: {who}.", "  end", "end", ""],
      first: "After.",
      second: "Result: {who}.",
    },
    "a branch an earlier condition reaches without a choice": {
      text: ["store flag = false", "store v = 0", "", "scene start", "  if flag then", "    & v = 1", "    -> ending", "  end", "  Middle 1.", "  Middle 2.", "  choose", "    * [Go]", "      & v = 2", "      if flag then", "        -> ending", "      end", "    * [Stay]", "      Stay.", "  end", "  done", "  branch ending", "    At target {v}.", "  end", "end", ""],
      first: "Middle 2.",
      second: "At target {v}.",
    },
    "a tunnel the scene enters unforced before a forced later call": {
      text: ["store a = false", 'store who = "early"', "", "scene start", "  Opening.", "  -> shared ->", "  Middle.", "  if a then", '    & who = "late"', "    -> shared ->", "  end", "  After.", "  done", "  branch shared", "    Hello {who}.", "    ->->", "  end", "end", ""],
      first: "After.",
      second: "Hello {who}.",
    },
  };
  for (const [name, { text, first, second }] of Object.entries(cases)) {
    test(`stands where a search from the top stands when the caret moves to ${name}`, () => {
      const { resumed, fresh } = selectAfter(text.join("\n"), first, second);
      expect(resumed.to).toBe(fresh.to);
      expect(resumed.checkpoint).toEqual(fresh.checkpoint);
    }, 120_000);
  }

  test("shows the clicked line inside a loop, not the line after it", async () => {
    const source = ["store count = 0", "", "scene start", "  for i = 1, 5 do", "    & count = count + 1", "    First {count}.", "    Second {count}.", "  end", "end", ""].join("\n");
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: source }],
      startFrom: { file: MAIN_URI, line: lineIn(source, "Second {count}.") },
      manualClock: true,
    });
    try {
      const box = () =>
        Array.from(h.overlay.querySelectorAll<HTMLElement>(".screentextbox .textletter"))
          .map((l) => l.textContent)
          .join("");
      await h.compile();
      await h.select(lineIn(source, "Second {count}."));
      await settle(40);
      expect(box()).toContain("Second 1.");
      await h.select(lineIn(source, "First {count}."));
      await settle(40);
      expect(box()).toContain("First 1.");
      expect(box()).not.toContain("Second 1.");
    } finally {
      h.dispose();
    }
  }, 120_000);

  test("is drawn in the starting display mode chosen after the route was planned", async () => {
    const source = ["scene start", "  The train rattles on.", "  Something is wrong.", "  Cold air hits the window.", "  The lamp goes out.", "end", ""].join("\n");
    const h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: source }],
      startFrom: { file: MAIN_URI, line: lineIn(source, "Cold air") },
      manualClock: true,
    });
    try {
      const column = () =>
        Array.from(h.overlay.querySelectorAll<HTMLElement>(".textstreamcolumn > *")).map((el) => el.textContent?.trim() ?? "");
      await h.compile();
      await h.select(lineIn(source, "Cold air"));
      await settle(40);
      expect(column()).toEqual([]);
      await (h.controller as any).handleSetStartingDisplayMode(
        SetStartingDisplayModeMessage.type.request({ mode: "textstream" }),
      );
      await settle(40);
      expect(column()).toEqual(["The train rattles on.", "Something is wrong.", "Cold air hits the window."]);
      await h.select(lineIn(source, "The lamp goes out."));
      await settle(40);
      expect(column()).toEqual(["The train rattles on.", "Something is wrong.", "Cold air hits the window.", "The lamp goes out."]);
    } finally {
      h.dispose();
    }
  }, 120_000);
});
