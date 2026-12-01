import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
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

screen menu {}

layout panel in menu {
  text "Panel"
}

animation repeatpulse {
  target = layer.self
  keyframes {
    { opacity = "0" }
    { opacity = "1" }
  }
  timing {
    duration = "400ms"
    iterations = 3
    easing = "linear"
  }
}

layout ticker {
  text "Ticker"
}

animation quickflash {
  target = layer.screen
  keyframes {
    { opacity = "1" }
    { opacity = "0" }
  }
  timing {
    duration = "1s"
  }
}

define bothfade as transition with
  on_hide = animation.fadeout
  on_show = animation.fadein
  screen = animation.quickflash
end

scene start
  [[show portrait villain]]
  Setup.
  [[show portrait hero using fade over 2s with shake]]
  One.
  [[show portrait hero with shake]]
  Two.
  [[show portrait hero with shake after 1s]]
  Three.
  [[show portrait hero with repeatpulse]]
  Pulse.
  [[animate portrait with repeatpulse]]
  Isolated.
  [[hide portrait using bothfade over 1s]]
  Hide.
  [[show portrait hero]]
  Shown.
  Loop. [[open ticker with shake loop]]
  Four. [[open hud using fade over 1.5s]]
  Again. [[open hud using fade over 60s]]
  Five.
  [[animate backdrop to left over 60s]]
  Nowhere.
  [[show backdrop bg at right]]
  Backdrop.
  [[animate backdrop to left over 2s]]
  Travel.
  Open. [[open panel]]
  Same. [[navigate menu to panel using fade over 60s]]
  Close. [[close menu using fade over 2s]]
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((line) => line.trim().startsWith(text));

const PLAYED = "game/playedBeat";

const SHAKE_MS = 300;

interface Replay {
  h: UIHarness;
  advance: (ms: number) => Promise<void>;
}

async function replay(text: string, options?: { holdAnimations?: boolean }): Promise<Replay> {
  let now = 0;
  const line = lineOf(text);
  const h = createHarness(SOURCE, line, {
    reactive: true,
    autoOpenAll: false,
    connect: false,
    holdAnimations: options?.holdAnimations,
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

const timedPictureWrites = (h: UIHarness, target: string) =>
  wire(h.messages).filter((m) => m?.method === "ui/write-image" && m.params.target === target && !m.params.instant);

const pictureTimings = (h: UIHarness, target: string) =>
  timedPictureWrites(h, target)
    .flatMap((m) => m.params.instructions)
    .flatMap((i: any) => [...(i.content?.enterAnimations ?? []), ...(i.targetAnimations ?? [])])
    .map((a: any) => ({ name: a.$name, delay: a.timing?.delay, duration: a.timing?.duration, iterations: a.timing?.iterations }));

const travels = (h: UIHarness, target: string) =>
  timedPictureWrites(h, target)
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

  test("an animation that repeats a set number of times plays every pass", async () => {
    const { h, advance } = await replay("Pulse.");
    await advance(BEAT_LEAD_MS + 80);
    expect(pictureTimings(h, "portrait").filter((a) => a.name === "repeatpulse")).toContainEqual(
      expect.objectContaining({ duration: "400ms", iterations: 3 }),
    );
    await advance(1000);
    expect(h.game.playingBeat).toBe(true);
    await advance(400);
    expect(h.game.playingBeat).toBe(false);
  });

  test("an animation that repeats with no picture change plays every pass", async () => {
    const { h, advance } = await replay("Isolated.");
    await advance(BEAT_LEAD_MS + 80);
    expect(pictureTimings(h, "portrait").filter((a) => a.name === "repeatpulse")).toContainEqual(
      expect.objectContaining({ duration: "400ms", iterations: 3 }),
    );
    await advance(1000);
    expect(h.game.playingBeat).toBe(true);
    await advance(400);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a transition's arm that the player starts after the picture's own animation keeps the beat playing", async () => {
    const { h, advance } = await replay("Hide.");
    await advance(BEAT_LEAD_MS + 80);
    const armed = timedPictureWrites(h, "portrait")
      .flatMap((m) => m.params.instructions)
      .flatMap((i: any) => i.targetAnimations ?? [])
      .filter((a: any) => a.arm != null);
    expect(armed.map((a: any) => a.timing?.duration)).toContain("1s");
    await advance(1300);
    expect(h.game.playingBeat).toBe(true);
    await advance(400);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a screen animation that repeats forever holds the beat for one pass", async () => {
    const { h, advance } = await replay("Loop.", { holdAnimations: true });
    await advance(BEAT_LEAD_MS + 80);
    const looping = wire(h.messages)
      .filter((m) => m?.method === "ui/animate")
      .flatMap((m) => m.params.effects)
      .flatMap((effect: any) => effect.animations)
      .filter((a: any) => a.timing?.iterations === "infinite");
    expect(looping.map((a: any) => a.timing?.duration)).toContain(`${SHAKE_MS}ms`);
    await advance(600);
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

  test("a travel with no picture to move does not hold the beat", async () => {
    const { h, advance } = await replay("Nowhere.");
    await advance(BEAT_LEAD_MS + 600);
    expect(travels(h, "backdrop")).toEqual([]);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a screen line's transition keeps the beat playing until the player has run it", async () => {
    const { h, advance } = await replay("Four.", { holdAnimations: true });
    await advance(BEAT_LEAD_MS + 1300);
    expect(screenDurations(h)).toContain("1.5s");
    expect(h.game.playingBeat).toBe(true);
    expect(h.releaseAnimations()).toBeGreaterThan(0);
    await flushMicrotasks(10);
    await advance(40);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a screen line that changes nothing does not hold the beat", async () => {
    const { h, advance } = await replay("Again.", { holdAnimations: true });
    await advance(BEAT_LEAD_MS + 600);
    expect(screenDurations(h)).toEqual([]);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });

  test("a navigate to the layout its screen already shows does not hold the beat", async () => {
    const { h, advance } = await replay("Same.", { holdAnimations: true });
    await advance(BEAT_LEAD_MS + 600);
    expect(screenDurations(h)).toEqual([]);
    expect(h.game.playingBeat).toBe(false);
  });

  test("closing a screen keeps the beat playing until its layouts have left", async () => {
    const { h, advance } = await replay("Close.", { holdAnimations: true });
    await advance(BEAT_LEAD_MS + 1500);
    expect(screenDurations(h)).toContain("2s");
    expect(h.game.playingBeat).toBe(true);
    expect(h.releaseAnimations()).toBeGreaterThan(0);
    await flushMicrotasks(10);
    await advance(40);
    expect(h.game.playingBeat).toBe(false);
  });

  test("a beat without animations still settles once its line is typed", async () => {
    const { h, advance } = await replay("Five.");
    await advance(BEAT_LEAD_MS + 600);
    expect(h.game.playingBeat).toBe(false);
    expect(settled(h)).toBe(true);
  });
});

describe("Replay beat in composed playback (#3077)", () => {
  const COMPOSED = `layout main {
  portrait { image }
  textbox { dialogue { text } }
}

layout hud {
  text "HUD"
}

scene start
  Setup.
  Hi. [[close hud using fade over 1.5s]] [[show portrait hero using fade over 2s]]
end
`;

  test("a picture held back while a screen leaves runs its full length from when it starts", async () => {
    const h = createHarness(COMPOSED, 0, {
      reactive: true,
      autoOpenAll: false,
      holdAnimations: true,
      assets: PICTURES as never,
    });
    await h.ready;
    await h.game.module.ui.openLayout("hud", undefined, true);
    h.jumpToFlow("start");
    expect(h.nextBeat()).toBeTruthy();
    const instructions = h.nextBeat();
    expect(instructions?.layout?.["hud"]?.[0]?.control).toBe("close");
    h.game.markPreviewing();
    h.game.context.system.composeBeats = true;
    let now = 0;
    h.game.context.system.now = () => now;
    h.reset();
    let played = false;
    const coordinator = new Coordinator(h.game, instructions!, {
      played: () => {
        played = true;
      },
    });
    const advance = async (ms: number) => {
      for (let elapsed = 0; elapsed < ms; elapsed += 20) {
        const deltaMS = Math.min(20, ms - elapsed);
        now += deltaMS;
        coordinator.onUpdate({ deltaMS } as Clock);
        await flushMicrotasks(8);
      }
    };
    await flushMicrotasks(60);
    const exit = wire(h.messages).find(
      (m) =>
        m?.method === "ui/animate" &&
        m.params.effects.some((effect: any) => effect.animations.some((a: any) => a.timing?.duration === "1.5s")),
    );
    expect(exit?.id).toBeDefined();
    expect(timedPictureWrites(h, "portrait")).toEqual([]);
    await advance(BEAT_LEAD_MS + 1500);
    expect(played).toBe(false);
    h.game.connection.receive({ jsonrpc: "2.0", id: exit.id, result: [0] } as any);
    await flushMicrotasks(60);
    const [fade] = timedPictureWrites(h, "portrait");
    expect(fade?.params.time).toBe(now + BEAT_LEAD_MS);
    await advance(BEAT_LEAD_MS + 1000);
    expect(played).toBe(false);
    await advance(1200);
    expect(played).toBe(true);
  });
});
