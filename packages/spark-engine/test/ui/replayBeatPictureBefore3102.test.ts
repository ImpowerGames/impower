import { describe, expect, test } from "vitest";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const PICTURES = ["hero", "villain"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const scene = (...lines: string[]) => ["scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");

async function preview(source: string, text: string, play = true) {
  const line = source.split("\n").findIndex((l) => l.trim().startsWith(text));
  const h = createHarness(source, line, {
    reactive: true,
    autoOpenAll: false,
    connect: false,
    holdMotionEnded: true,
    assets: PICTURES as never,
    beforeConnect: (game: Game) => {
      game.context.system.now = () => 0;
    },
  });
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await flushMicrotasks(30);
  h.reset();
  expect(await h.game.preview(MAIN_URI, line, undefined, undefined, play ? { playId: 3 } : undefined)).not.toBeNull();
  await flushMicrotasks(30);
  return wire(h.messages)
    .filter((m) => m?.method === "ui/write-image" && m.params.target === "portrait")
    .map(({ params }) => ({
      instant: Boolean(params.instant),
      writes: params.instructions.map((i: any) => [i.control, i.content?.imageNames].filter(Boolean).join(" ")),
    }));
}

const SHOW = scene(
  "[[show portrait villain]]",
  "Setup.",
  "[[show portrait hero using fade over 2s with shake]]",
  "One.",
);
const HIDE = scene("[[show portrait hero]]", "Setup.", "[[hide portrait after 1s with spin over 1s once]]", "Four.");

describe("Replay beat starts from the pictures the beat before left (#3102)", () => {
  test.each(["[[show portrait hero", "One."])("a show replays over the picture it replaces, from %s", async (at) => {
    expect(await preview(SHOW, at)).toEqual([
      { instant: true, writes: ["show villain"] },
      { instant: false, writes: ["show hero"] },
    ]);
  });

  test.each(["[[hide portrait", "Four."])("a hide replays on the picture it hides, from %s", async (at) => {
    expect(await preview(HIDE, at)).toEqual([
      { instant: true, writes: ["show hero"] },
      { instant: false, writes: ["hide"] },
    ]);
  });

  test("the still shown without playing never shows the replaced picture", async () => {
    const writes = await preview(SHOW, "One.", false);
    expect(writes.flatMap((w) => w.writes)).not.toContain("show villain");
    expect(writes.at(-1)).toEqual({ instant: true, writes: ["show hero"] });
  });
});
