import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { BEAT_LEAD_MS } from "../../src/game/core/utils/sharedClock";
import { createHarness, flushMicrotasks, MAIN_URI, type UIHarness } from "./harness/uiTestHarness";

const PICTURES = ["hero", "villain"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const SOURCE = `layout hud {
  text "HUD"
}

scene start
  [[show portrait villain]]
  Setup.
  [[show portrait hero using fade over 2s with shake]]
  One.
  [[show portrait hero with shake]]
  Two.
  [[show portrait hero with shake after 1s]]
  Three.
  Four. [[open hud using fade over 1.5s]]
  Five.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((line) => line.trim().startsWith(text));

const tick = (deltaMS: number) => ({ deltaMS }) as Clock;

const PLAYED = "game/playedBeat";

async function replay(text: string): Promise<UIHarness> {
  const line = lineOf(text);
  const h = createHarness(SOURCE, line, { reactive: true, connect: false, assets: PICTURES as never });
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await flushMicrotasks(10);
  h.reset();
  const shown = await h.game.preview(MAIN_URI, line, undefined, undefined, { playId: 3 });
  expect(shown).not.toBeNull();
  await flushMicrotasks(30);
  expect(h.game.playingBeat).toBe(true);
  return h;
}

async function advance(h: UIHarness, ms: number, step = 20) {
  for (let elapsed = 0; elapsed < ms; elapsed += step) {
    h.game.update(tick(Math.min(step, ms - elapsed)));
    await flushMicrotasks(5);
  }
}

const settled = (h: UIHarness) => h.messages.some((m) => m?.method === PLAYED);

const SHAKE_MS = 300;

describe("Replay beat runs each animation of the beat with its own timing (#3077)", () => {
  test("a 2s transition keeps the beat playing until it has run, though the line is typed long before", async () => {
    const h = await replay("One.");
    await advance(h, BEAT_LEAD_MS + 1500);
    expect(h.game.playingBeat).toBe(true);
    expect(settled(h)).toBe(false);
    await advance(h, 700);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });

  test("a default animation runs its own length before the beat settles", async () => {
    const h = await replay("Two.");
    await advance(h, BEAT_LEAD_MS + SHAKE_MS - 80);
    expect(h.game.playingBeat).toBe(true);
    await advance(h, 400);
    expect(h.game.playingBeat).toBe(false);
  });

  test("an animation's after delays the settle by its delay", async () => {
    const h = await replay("Three.");
    await advance(h, BEAT_LEAD_MS + 1000 + SHAKE_MS - 80);
    expect(h.game.playingBeat).toBe(true);
    await advance(h, 400);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a screen line's transition keeps the beat playing until it has run", async () => {
    const h = await replay("Four.");
    await advance(h, BEAT_LEAD_MS + 1300);
    expect(h.game.playingBeat).toBe(true);
    await advance(h, 500);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a beat without animations still settles once its line is typed", async () => {
    const h = await replay("Five.");
    await advance(h, BEAT_LEAD_MS + 600);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });
});
