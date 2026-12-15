import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import type { Game } from "../../src/game/core/classes/Game";
import { BEAT_LEAD_MS } from "../../src/game/core/utils/sharedClock";
import { createHarness, flushMicrotasks, MAIN_URI, type UIHarness } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const PICTURES = ["hero", "villain"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const SOURCE = `scene start
  [[show portrait villain]]
  Setup.
  [[show portrait hero using fade over 2s with shake]]
  One.
  Two.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((line) => line.trim().startsWith(text));

const PLAYED = "game/playedBeat";
const BEGIN = "ui/motion-begin";
const ENDED = "ui/motion-ended";

interface Replay {
  h: UIHarness;
  advance: (ms: number) => Promise<void>;
}

async function replay(text: string, options?: { play?: boolean; holdMotionEnded?: boolean }): Promise<Replay> {
  let now = 0;
  const line = lineOf(text);
  const h = createHarness(SOURCE, line, {
    reactive: true,
    autoOpenAll: false,
    connect: false,
    holdMotionEnded: options?.holdMotionEnded ?? true,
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
  const shown = await h.game.preview(
    MAIN_URI,
    line,
    undefined,
    undefined,
    options?.play === false ? undefined : { playId: 3 },
  );
  expect(shown).not.toBeNull();
  await flushMicrotasks(30);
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

const sent = (h: UIHarness, method: string) => wire(h.messages).filter((m) => m?.method === method);

const settled = (h: UIHarness) => h.messages.some((m) => m?.method === PLAYED);

const pointerDown = {
  jsonrpc: "2.0",
  method: "event",
  params: { type: "pointerdown", button: 0 },
} as any;

describe("Replay beat runs each animation of the beat with its own timing (#3077)", () => {
  test("the player is told when the play begins, before the beat's timed writes", async () => {
    const { h } = await replay("One.");
    const methods = wire(h.messages).map((m) => m?.method);
    const begin = methods.indexOf(BEGIN);
    expect(begin).toBeGreaterThanOrEqual(0);
    const timedWrite = wire(h.messages).findIndex(
      (m) => m?.method === "ui/write-image" && m.params.target === "portrait" && !m.params.instant,
    );
    expect(timedWrite).toBeGreaterThan(begin);
    const durations = wire(h.messages)
      [timedWrite].params.instructions.flatMap((i: any) => [
        ...(i.content?.enterAnimations ?? []),
        ...(i.targetAnimations ?? []),
      ])
      .map((a: any) => [a.$name, a.timing?.duration]);
    expect(durations).toContainEqual(["shake", "300ms"]);
    expect(durations.map(([, duration]: [string, string]) => duration)).toContain("2s");
    expect(sent(h, ENDED)).toEqual([]);
  });

  test("the beat keeps playing after its line is typed until the player says its motion has ended", async () => {
    const { h, advance } = await replay("One.");
    expect(h.game.playingBeat).toBe(true);
    await advance(BEAT_LEAD_MS + 3000);
    expect(h.game.playingBeat).toBe(true);
    expect(settled(h)).toBe(false);
    expect(sent(h, ENDED)).toHaveLength(1);
    expect(h.releaseMotionEnded()).toBe(1);
    await flushMicrotasks(10);
    await advance(20);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });

  test("the player is asked only once the beat's execution has finished", async () => {
    const { h, advance } = await replay("One.");
    await advance(BEAT_LEAD_MS + 40);
    expect(sent(h, ENDED)).toEqual([]);
    await advance(400);
    expect(sent(h, ENDED)).toHaveLength(1);
  });

  test("a beat with nothing moving settles as soon as the player answers", async () => {
    const { h, advance } = await replay("Two.", { holdMotionEnded: false });
    await advance(BEAT_LEAD_MS + 600);
    expect(sent(h, ENDED)).toHaveLength(1);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });

  test("a click while the beat waits for its motion finishes it at once", async () => {
    const { h, advance } = await replay("One.");
    await advance(BEAT_LEAD_MS + 600);
    expect(h.game.playingBeat).toBe(true);
    h.game.connection.receive(pointerDown);
    await flushMicrotasks(10);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });

  test("the still shown without playing asks the player nothing", async () => {
    const { h, advance } = await replay("One.", { play: false });
    await advance(BEAT_LEAD_MS + 600);
    expect(h.game.playingBeat).toBe(false);
    expect(sent(h, BEGIN)).toEqual([]);
    expect(sent(h, ENDED)).toEqual([]);
  });
});
