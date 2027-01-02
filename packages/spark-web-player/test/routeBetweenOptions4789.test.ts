import { afterEach, describe, expect, test, vi } from "vitest";
import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import {
  Preview,
  URI,
  fromTheTop,
  lineOf,
  quiet,
  watchReplays,
} from "./harness/previewClicks";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("clicking back and forth between lines that need different options of earlier menus", () => {
  const OPTIONS = [
    "store side = 0",
    "store mood = 0",
    "",
    "scene start",
    "  Opening beat.",
    "  choose",
    "    + [Left]",
    "      side = 1",
    "    + [Right]",
    "      side = 2",
    "    + [Middle]",
    "      side = 3",
    "  end",
    ...Array.from({ length: 12 }, (_, i) => `  Shared ${i} {side}.`),
    "  choose",
    "    + [Calm]",
    "      mood = 1",
    "    + [Angry]",
    "      mood = 2",
    "  end",
    ...Array.from({ length: 12 }, (_, i) => `  Late ${i} {side} {mood}.`),
    "  if side == 2 then",
    "    Right only {side} {mood}.",
    "  end",
    "  if side == 3 then",
    "    Middle only {side} {mood}.",
    "  end",
    "  if mood == 2 then",
    "    Angry only {side} {mood}.",
    "  end",
    "end",
    "",
  ].join("\n");

  const LEFT = "Late 11 {side} {mood}.";
  const RIGHT = "Right only";
  const MIDDLE = "Middle only";
  const ANGRY = "Angry only";
  const BEAT_STEPS = 20;

  for (const lines of [
    [LEFT, RIGHT],
    [LEFT, ANGRY],
    [RIGHT, ANGRY],
    [LEFT, RIGHT, MIDDLE],
    [LEFT, ANGRY, RIGHT],
    [LEFT, "Shared 3 {side}.", RIGHT, "Opening beat.", ANGRY],
  ]) {
    test(`replays only a line's last steps once each of ${lines.join(", ")} was shown`, () => {
      const preview = new Preview(OPTIONS);
      const first = new Map(
        lines.map((label) => [label, preview.click(label)]),
      );
      const fromTop = new Map(
        lines.map((label) => [label, fromTheTop(preview, label)]),
      );
      const long: string[] = [];
      for (const label of [...lines, ...lines, ...lines.toReversed()]) {
        const replays = watchReplays();
        const returned = preview.click(label);
        vi.restoreAllMocks();
        expect(returned, label).toEqual(first.get(label));
        expect(returned, label).toEqual(fromTop.get(label));
        const { fromStep, steps } = replays[0]!;
        if (steps - fromStep > BEAT_STEPS) {
          long.push(`${label} from step ${fromStep} of ${steps}`);
        }
      }
      expect(long).toEqual([]);
      expect(preview.game!.checkpoints.kept.length).toBeLessThanOrEqual(
        lines.length,
      );
    }, 120_000);
  }

  for (const [change, configure] of [
    [
      "a pin",
      (game: Game) =>
        game.setRoutePins([
          { uri: URI, line: lineOf(OPTIONS, "+ [Calm]"), offer: 1 },
        ]),
    ],
    [
      "the starting values",
      (game: Game) =>
        game.setStartingValues({ start: { "store:mood": "1" } }),
    ],
    [
      "the starting display mode",
      (game: Game) => game.setStartingDisplayMode("textstream"),
    ],
  ] as const) {
    test(`drops every option's checkpoints when ${change} changes`, () => {
      const preview = new Preview(OPTIONS);
      for (const label of [LEFT, RIGHT, "Opening beat."]) {
        preview.click(label);
      }
      expect(preview.game!.checkpoints.kept).toHaveLength(2);
      configure(preview.game!);
      const returned = preview.click(LEFT);
      expect(preview.game!.checkpoints.kept).toEqual([]);
      expect(returned).toEqual(fromTheTop(preview, LEFT, configure));
    }, 120_000);
  }

  test("drops every option's checkpoints when PLAY starts", () => {
    const preview = new Preview(OPTIONS);
    for (const label of [LEFT, RIGHT, "Opening beat."]) {
      preview.click(label);
    }
    expect(preview.game!.checkpoints.kept).toHaveLength(2);
    quiet(() => preview.game!.start());
    expect(preview.game!.checkpoints.kept).toEqual([]);
  }, 120_000);

  test("answers as a route from the top does after an edit before the menus", () => {
    const preview = new Preview(OPTIONS);
    preview.click(LEFT);
    preview.click(RIGHT);
    preview.edit("  Opening beat.", "  Opening beat, edited.");
    for (const label of [LEFT, RIGHT, LEFT]) {
      expect(preview.click(label), label).toEqual(fromTheTop(preview, label));
    }
  }, 120_000);
});
