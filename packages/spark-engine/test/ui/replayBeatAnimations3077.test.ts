import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import type { Game } from "../../src/game/core/classes/Game";
import { BEAT_LEAD_MS } from "../../src/game/core/utils/sharedClock";
import { createHarness, flushMicrotasks, MAIN_URI, type UIHarness } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const PICTURES = ["hero", "villain", "bg"].map((name) => ({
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
  Again. [[open hud using fade over 60s]]
  Five.
  [[show backdrop bg at right]]
  Backdrop.
  [[animate backdrop to left over 2s]]
  Travel.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((line) => line.trim().startsWith(text));

const PLAYED = "game/playedBeat";

const SHAKE_MS = 300;

interface Replay {
  h: UIHarness;
  advance: (ms: number) => Promise<void>;
}

async function replay(text: string): Promise<Replay> {
  let now = 0;
  const line = lineOf(text);
  const h = createHarness(SOURCE, line, {
    reactive: true,
    autoOpenAll: false,
    connect: false,
    assets: PICTURES as never,
    beforeConnect: (game: Game) => {
      game.context.system.now = () => now;
    },
  });
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await flushMicrotasks(30);
  h.reset();
  const shown = await h.game.preview(MAIN_URI, line, undefined, undefined, { playId: 3 });
  expect(shown).not.toBeNull();
  await flushMicrotasks(30);
  expect(h.game.playingBeat).toBe(true);
  const advance = async (ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 20) {
      const deltaMS = Math.min(20, ms - elapsed);
      now += deltaMS;
      h.game.update({ deltaMS } as Clock);
      await flushMicrotasks(5);
    }
  };
  return { h, advance };
}

const settled = (h: UIHarness) => h.messages.some((m) => m?.method === PLAYED);

const pictureTimings = (h: UIHarness, target: string) =>
  wire(h.messages)
    .filter((m) => m?.method === "ui/write-image" && m.params.target === target && !m.params.instant)
    .flatMap((m) => m.params.instructions)
    .flatMap((i: any) => [...(i.content?.enterAnimations ?? []), ...(i.animations ?? [])])
    .map((a: any) => ({ name: a.$name, delay: a.timing?.delay, duration: a.timing?.duration }));

const travels = (h: UIHarness, target: string) =>
  wire(h.messages)
    .filter((m) => m?.method === "ui/write-image" && m.params.target === target && !m.params.instant)
    .flatMap((m) => m.params.instructions)
    .flatMap((i: any) => (i.travel ? [i.travel.timing] : []));

const screenDurations = (h: UIHarness) =>
  wire(h.messages)
    .filter((m) => m?.method === "ui/animate")
    .flatMap((m) => m.params.effects)
    .flatMap((effect: any) => effect.animations)
    .map((a: any) => a.timing?.duration);

describe("Replay beat runs each animation of the beat with its own timing (#3077)", () => {
  test("a 2s transition keeps the beat playing until it has run, though the line is typed long before", async () => {
    const { h, advance } = await replay("One.");
    await advance(BEAT_LEAD_MS + 80);
    const sent = pictureTimings(h, "portrait");
    expect(sent.some((a) => a.duration === "2s")).toBe(true);
    expect(sent.find((a) => a.name === "shake")?.duration).toBe(`${SHAKE_MS}ms`);
    await advance(1420);
    expect(h.game.playingBeat).toBe(true);
    expect(settled(h)).toBe(false);
    await advance(700);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });

  test("a default animation runs its own length before the beat settles", async () => {
    const { h, advance } = await replay("Two.");
    await advance(BEAT_LEAD_MS + 80);
    expect(pictureTimings(h, "portrait").find((a) => a.name === "shake")?.duration).toBe(`${SHAKE_MS}ms`);
    await advance(SHAKE_MS - 160);
    expect(h.game.playingBeat).toBe(true);
    await advance(400);
    expect(h.game.playingBeat).toBe(false);
  });

  test("an animation's after delays the settle by its delay", async () => {
    const { h, advance } = await replay("Three.");
    await advance(BEAT_LEAD_MS + 80);
    expect(pictureTimings(h, "portrait").find((a) => a.name === "shake")).toMatchObject({
      delay: "1s",
      duration: `${SHAKE_MS}ms`,
    });
    await advance(1000 + SHAKE_MS - 160);
    expect(h.game.playingBeat).toBe(true);
    await advance(400);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a picture's travel keeps the beat playing until it has arrived", async () => {
    const { h, advance } = await replay("Travel.");
    await advance(BEAT_LEAD_MS + 80);
    expect(travels(h, "backdrop").map((t: any) => t.duration)).toContain("2s");
    await advance(1420);
    expect(h.game.playingBeat).toBe(true);
    await advance(700);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a screen line's transition keeps the beat playing until it has run", async () => {
    const { h, advance } = await replay("Four.");
    await advance(BEAT_LEAD_MS + 1300);
    expect(screenDurations(h)).toContain("1.5s");
    expect(h.game.playingBeat).toBe(true);
    await advance(500);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a screen line that changes nothing does not hold the beat", async () => {
    const { h, advance } = await replay("Again.");
    await advance(BEAT_LEAD_MS + 600);
    expect(screenDurations(h)).toEqual([]);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });

  test("a beat without animations still settles once its line is typed", async () => {
    const { h, advance } = await replay("Five.");
    await advance(BEAT_LEAD_MS + 600);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });
});
