import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { globalOf, runLines } from "@impower/sparkdown/test/vmReads";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  Preview,
  URI,
  comparableCheckpoint,
  fromTheTop,
  lineOf,
  quiet,
  stepOfLine,
  watchReplays,
} from "./harness/previewClicks";

const TAIL = 30;

const LINES = [
  "store total = 0",
  "store visits = 0",
  "",
  "scene start",
  "  Opening beat.",
  "  for i = 1, 3 do",
  "    Loop beat {i}.",
  "  end",
  "  -> visit ->",
  "  Between the visits.",
  "  -> visit ->",
  "  After the visits {visits}.",
  "  choose",
  "    + [Left]",
  "      total += 1",
  "      Left beat {total}.",
  "    + [Right]",
  "      total += 2",
  "      Right beat {total}.",
  "  end",
  ...Array.from({ length: TAIL }, (_, i) => `  Tail ${i} {total}.`),
  "  Target beat {total} {visits}.",
  "end",
  "",
  "scene visit",
  "  visits += 1",
  "  Visit beat {visits}.",
  "  ->->",
  "end",
  "",
];

const TEXT = LINES.join("\n");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("returning to a line after a click on an earlier line of the scene", () => {
  for (const back of [
    "Opening beat.",
    "Loop beat {i}.",
    "Between the visits.",
    "After the visits {visits}.",
    "Tail 3 {total}.",
  ]) {
    test(`replays only from where the earlier click left the route, and answers as a route from the top does (back to "${back}")`, () => {
      const preview = new Preview(TEXT);
      const first = preview.click("Target beat");
      expect(first.simulation).toBe("success");
      const targetStep = preview.game!.plannedRoute!.steps.length - 1;
      preview.click(back);
      expect(preview.game!.simulation).toBe("success");
      const backStep = stepOfLine(preview.game!, lineOf(TEXT, back));
      expect(backStep).toBeGreaterThanOrEqual(0);

      const replays = watchReplays();
      const returned = preview.click("Target beat");

      expect(returned).toEqual(fromTheTop(preview, "Target beat"));
      expect(returned).toEqual(first);
      const own = replays[0]!;
      expect(own.steps).toBe(targetStep + 1);
      expect(own.fromStep).toBeGreaterThan(backStep);
      expect(own.fromStep).toBeGreaterThanOrEqual(targetStep - 2);
    }, 120_000);
  }

  test("answers as a route from the top does after looking back twice", () => {
    const preview = new Preview(TEXT);
    const first = preview.click("Target beat");
    preview.click("Tail 20 {total}.");
    preview.click("Between the visits.");
    const replays = watchReplays();
    const returned = preview.click("Target beat");
    expect(returned).toEqual(first);
    expect(replays[0]!.fromStep).toBeGreaterThanOrEqual(replays[0]!.steps - 3);
    expect(preview.click("Tail 20 {total}.")).toEqual(
      fromTheTop(preview, "Tail 20 {total}."),
    );
  }, 120_000);

  for (const before of [
    ["Between the visits."],
    ["Between the visits.", "Tail 10 {total}."],
    ["Between the visits.", "Tail 10 {total}.", "Tail 20 {total}."],
  ]) {
    test(`replays only the target's last steps when the lines clicked before the target were ${before.join(", ")}`, () => {
      const preview = new Preview(TEXT);
      for (const label of before) {
        preview.click(label);
      }
      const first = preview.click("Target beat");
      const targetStep = preview.game!.plannedRoute!.steps.length - 1;
      for (let visit = 0; visit < 2; visit += 1) {
        preview.click("Between the visits.");
        const replays = watchReplays();
        const returned = preview.click("Target beat");
        expect(returned).toEqual(first);
        expect(replays[0]!.fromStep).toBeGreaterThanOrEqual(targetStep - 2);
        vi.restoreAllMocks();
      }
      expect(first).toEqual(fromTheTop(preview, "Target beat"));
    }, 120_000);
  }

  for (const between of [
    ["Between the visits.", "Tail 10 {total}."],
    ["Between the visits.", "Tail 10 {total}.", "Between the visits."],
    ["Between the visits.", "Tail 10 {total}.", "Tail 5 {total}."],
    ["Opening beat.", "Opening beat."],
    ["Opening beat.", "Opening beat.", "Between the visits."],
  ]) {
    test(`replays only the target's last steps when the lines clicked since the target were ${between.join(", ")}`, () => {
      const preview = new Preview(TEXT);
      const first = preview.click("Target beat");
      const targetStep = preview.game!.plannedRoute!.steps.length - 1;
      for (const label of between) {
        preview.click(label);
      }
      const replays = watchReplays();
      const returned = preview.click("Target beat");
      expect(returned).toEqual(first);
      expect(returned).toEqual(fromTheTop(preview, "Target beat"));
      expect(replays[0]!.fromStep).toBeGreaterThanOrEqual(targetStep - 2);
    }, 120_000);
  }

  test("answers as a route from the top does when the next click goes forward past the earlier target", () => {
    const preview = new Preview(TEXT);
    preview.click("Tail 10 {total}.");
    preview.click("Between the visits.");
    expect(preview.click("Target beat")).toEqual(
      fromTheTop(preview, "Target beat"),
    );
  }, 120_000);

  test("uses nothing kept past the choice when the next route takes the other option", () => {
    const preview = new Preview(TEXT);
    preview.click("Target beat");
    preview.click("After the visits {visits}.");
    const right = preview.click("Right beat {total}.");
    expect(right).toEqual(fromTheTop(preview, "Right beat {total}."));
    expect(right.total).toBe(2);
    expect(preview.click("Target beat")).toEqual(
      fromTheTop(preview, "Target beat"),
    );
  }, 120_000);
});

describe("a look-back to the menu of a choice the route went past", () => {
  const MENU = [
    "store side = 0",
    "",
    "scene start",
    "  Opening beat.",
    "  Between.",
    "  choose",
    "    + [Left]",
    "      side = 2",
    "      Left beat {side}.",
    "    + [Right]",
    "      side = 3",
    "      Right beat {side}.",
    "  end",
    "  Tail {side}.",
    "  choose",
    "    + [Again]",
    "      Again beat.",
    "    + [Enough]",
    "      Enough beat.",
    "  end",
    "  Last {side}.",
    "end",
    "",
  ].join("\n");

  const checkpointsOf = (game: Game) =>
    Array.from({ length: game.checkpoints.length }, (_, i) =>
      comparableCheckpoint(game.checkpoints.getJson(i) ?? undefined),
    );

  const fresh = (preview: Preview, label: string) => {
    let game: Game | undefined;
    const outcome = fromTheTop(preview, label, (made) => {
      game = made;
    });
    return { outcome, checkpoints: checkpointsOf(game!) };
  };

  for (const clicks of [
    ["Tail {side}.", "choose", "Tail {side}."],
    ["Tail {side}.", "choose", "Tail {side}.", "choose", "Tail {side}."],
    ["Left beat {side}.", "choose", "Left beat {side}."],
    ["Right beat {side}.", "choose", "Tail {side}.", "choose", "Right beat {side}."],
    ["Tail {side}.", "+ [Left]", "Tail {side}.", "+ [Right]", "Tail {side}."],
    ["Last {side}.", "choose", "Last {side}.", "Tail {side}.", "Last {side}."],
    ["Last {side}.", "Between.", "Last {side}.", "choose", "Last {side}."],
    ["Enough beat.", "choose", "Again beat.", "+ [Again]", "Last {side}."],
  ]) {
    test(`every checkpoint is that of a route from the top at each click of ${clicks.join(", ")}`, () => {
      const preview = new Preview(MENU);
      for (const label of clicks) {
        const outcome = preview.click(label);
        const top = fresh(preview, label);
        expect(outcome).toEqual(top.outcome);
        expect(checkpointsOf(preview.game!)).toEqual(top.checkpoints);
      }
    }, 120_000);
  }
});

describe("a checkpoint saved in PLAY after a preview", () => {
  test("keeps the choice made at its beat", () => {
    const preview = new Preview(TEXT);
    preview.click("After the visits {visits}.");
    const game = preview.game!;
    const checkpoint = game.newestCheckpoint()!;
    const decisions = () =>
      JSON.parse(JSON.parse(game.checkpointJson(checkpoint)!).story).beats[0]
        .decisions;
    runLines(game.vm);
    expect(game.vm.choose(1).ok).toBe(true);
    expect(decisions()).toEqual([]);
    quiet(() => game.start());
    expect(decisions()).toHaveLength(1);
  }, 120_000);
});

describe("what was kept after a click on an earlier line", () => {
  const lookBack = (
    preview: Preview,
    change: () => void,
    configure: (game: Game) => void,
  ) => {
    preview.click("Target beat");
    preview.click("Between the visits.");
    const backStep = stepOfLine(
      preview.game!,
      lineOf(preview.text, "Between the visits."),
    );
    change();
    const replays = watchReplays();
    const returned = preview.click("Target beat");
    const own = replays.at(-1)!;
    expect(own.fromStep).toBeLessThanOrEqual(backStep);
    expect(returned).toEqual(fromTheTop(preview, "Target beat", configure));
  };

  test("is not used after an edit to a line on the way", () => {
    const preview = new Preview(TEXT);
    lookBack(
      preview,
      () => preview.edit("  Tail 12 {total}.", "  Tail 12 edited {total}."),
      () => {},
    );
  }, 120_000);

  test("is not used after a pin changes", () => {
    const preview = new Preview(TEXT);
    const pin = (game: Game) =>
      game.setRoutePins([
        { uri: URI, line: lineOf(TEXT, "+ [Left]"), offer: 1 },
      ]);
    lookBack(
      preview,
      () => {
        pin(preview.game!);
        expect(preview.game!.pinnedOptions.key).not.toBe("");
      },
      pin,
    );
  }, 120_000);

  test("is not used after the starting values change", () => {
    const preview = new Preview(TEXT);
    const values = (game: Game) =>
      game.setStartingValues({ start: { "store:visits": "0" } });
    lookBack(preview, () => values(preview.game!), values);
  }, 120_000);

  test("is not used after the starting display mode changes", () => {
    const preview = new Preview(TEXT);
    const mode = (game: Game) => game.setStartingDisplayMode("textstream");
    lookBack(preview, () => mode(preview.game!), mode);
  }, 120_000);
});

describe("a look-back on the other option's branch", () => {
  const BRANCHES = [
    "store side = 0",
    "",
    "scene start",
    "  Opening beat.",
    "  choose",
    "    + [Left]",
    "      side = 1",
    ...Array.from({ length: 15 }, (_, i) => `      Left ${i} {side}.`),
    "    + [Right]",
    "      side = 2",
    ...Array.from({ length: 15 }, (_, i) => `      Right ${i} {side}.`),
    "  end",
    "end",
    "",
  ].join("\n");

  test("keeps that branch's checkpoints in place of the first branch's, so the return replays only its last steps", () => {
    const preview = new Preview(BRANCHES);
    preview.click("Left 14 {side}.");
    const deep = preview.click("Right 14 {side}.");
    const deepStep = preview.game!.plannedRoute!.steps.length - 1;
    preview.click("Right 3 {side}.");
    const backStep = stepOfLine(
      preview.game!,
      lineOf(BRANCHES, "Right 3 {side}."),
    );
    const replays = watchReplays();
    const returned = preview.click("Right 14 {side}.");
    expect(returned).toEqual(deep);
    expect(returned).toEqual(fromTheTop(preview, "Right 14 {side}."));
    expect(globalOf(preview.game!.vm, "side")).toBe(2);
    expect(replays[0]!.fromStep).toBeGreaterThan(backStep);
    expect(replays[0]!.fromStep).toBeGreaterThanOrEqual(deepStep - 2);
  }, 120_000);
});

describe("a look-back to a line with no beat before it, or none after it", () => {
  const SETUP = [
    "store side = 0",
    "",
    "scene start",
    "  side = 1",
    "  Opening beat.",
    "  choose",
    "    + [Dead]",
    "      side = 99",
    "      -> END",
    "    + [Long]",
    "      side = 2",
    ...Array.from({ length: 15 }, (_, i) => `      Long ${i} {side}.`),
    "      Target beat {side}.",
    "  end",
    "end",
    "",
  ].join("\n");

  for (const between of [["Opening beat.", "side = 1"], ["side = 99"]]) {
    test(`leaves what was kept for the return after clicks on ${between.join(", ")}`, () => {
      const preview = new Preview(SETUP);
      const first = preview.click("Target beat");
      const targetStep = preview.game!.plannedRoute!.steps.length - 1;
      for (const label of between) {
        expect(preview.click(label)).toEqual(fromTheTop(preview, label));
      }
      const replays = watchReplays();
      const returned = preview.click("Target beat");
      expect(returned).toEqual(first);
      expect(returned).toEqual(fromTheTop(preview, "Target beat"));
      expect(replays[0]!.fromStep).toBeGreaterThanOrEqual(targetStep - 2);
    }, 120_000);
  }
});

describe("the route errors after a return", () => {
  const WARNINGS = [
    "store x = 0",
    "",
    "scene start",
    "  A",
    "  & x = 1",
    "  .. B",
    ...Array.from({ length: 12 }, (_, i) => `  Early ${i}.`),
    "  C",
    "  & x = 2",
    "  .. D",
    ...Array.from({ length: 12 }, (_, i) => `  Late ${i}.`),
    "end",
    "",
  ].join("\n");

  const errorsOf = (game: Game) =>
    game.routeErrors.map((e) => ({
      message: e.message,
      line: e.location?.range.start.line,
    }));

  test("are those of the first visit, raised before and after the line looked back to", () => {
    const preview = new Preview(WARNINGS);
    preview.click("Late 10.");
    const first = errorsOf(preview.game!);
    expect(first.map((e) => e.line)).toEqual([
      lineOf(WARNINGS, ".. B"),
      lineOf(WARNINGS, ".. D"),
    ]);
    preview.click("Early 4.");
    expect(errorsOf(preview.game!).map((e) => e.line)).toEqual([
      lineOf(WARNINGS, ".. B"),
    ]);
    const backStep = stepOfLine(preview.game!, lineOf(WARNINGS, "Early 4."));
    const replays = watchReplays();
    preview.click("Late 10.");
    expect(replays[0]!.fromStep).toBeGreaterThan(backStep);
    expect(errorsOf(preview.game!)).toEqual(first);
  }, 120_000);
});

describe("starting PLAY", () => {
  test("drops the checkpoints a look-back kept", () => {
    const preview = new Preview(TEXT);
    preview.click("Target beat");
    preview.click("Between the visits.");
    expect(preview.game!.checkpoints.kept).not.toEqual([]);
    quiet(() => preview.game!.start());
    expect(preview.game!.checkpoints.kept).toEqual([]);
  }, 120_000);
});
