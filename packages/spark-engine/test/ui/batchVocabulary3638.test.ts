import { describe, expect, test } from "vitest";
import { type Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { type Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const STORY = `define character.HERO {
  name = "HERO"
}

define audio.beep {
  src = "https://example.com/beep.wav"
}

replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
  }
}


scene start
  HERO: The first line.

  ((play sound beep))
  HERO: The second line.
end
`;

const composing = (game: Game) => {
  game.context.system.composeBeats = true;
};

const playing = (game: Game) => {
  composing(game);
  game.context.system.previewing = undefined;
};

const tick = (deltaMS = 0) => ({ deltaMS }) as Clock;

const methods = (messages: any[]) => new Set(messages.map((m) => m.method));

const batches = (messages: any[]) =>
  messages.filter((m) => m.method === "ui/batch").map((m) => m.params);

async function playNext(h: ReturnType<typeof createHarness>) {
  const beat = h.nextBeat();
  expect(beat).toBeTruthy();
  const coordinator = new Coordinator(h.game, beat!);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks();
    coordinator.onUpdate(tick());
  }
  await flushMicrotasks(10);
}

describe("every module sends its group of changes as <module>/batch (#3638)", () => {
  test("a preview's display reaches the page as one ui/batch that sweeps", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: composing });
    await h.ready;
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(10);

    const sent = methods(h.messages);
    expect(sent.has("ui/beat")).toBe(false);
    const swept = batches(h.messages).filter((b) => b.sweep === true);
    expect(swept).toHaveLength(1);
    expect(swept[0].time).toBeUndefined();
    expect(typeof swept[0].beat).toBe("number");
  });

  test("a played beat reaches the page as ui/batch stamped with its start and numbered by its beat", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    h.jumpToFlow("start");
    h.reset();

    await playNext(h);

    expect(methods(h.messages).has("ui/beat")).toBe(false);
    const timed = batches(h.messages).filter((b) => typeof b.time === "number");
    expect(timed.length).toBeGreaterThan(0);
    for (const batch of timed) {
      expect(typeof batch.beat).toBe("number");
      expect(batch).not.toHaveProperty("line");
    }
    expect(new Set(timed.map((b) => b.beat)).size).toBe(1);
  });

  test("the next beat's batches carry a later beat number than the first beat's", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    h.jumpToFlow("start");
    h.reset();

    await playNext(h);
    const first = batches(h.messages).filter((b) => typeof b.time === "number")[0];
    h.reset();
    await playNext(h);
    const second = batches(h.messages).filter((b) => typeof b.time === "number")[0];

    expect(first.beat).toBeLessThan(second.beat);
  });

  test("a sound's changes reach the audio side as one audio/batch, never audio/update", async () => {
    const h = createHarness(STORY, 0, { beforeConnect: playing });
    await h.ready;
    h.jumpToFlow("start");
    h.reset();
    await playNext(h);
    h.reset();

    await playNext(h);

    const sent = methods(h.messages);
    expect(sent.has("audio/update")).toBe(false);
    const sound = h.messages.filter(
      (m) => m.method === "audio/batch" && m.params?.channel === "sound",
    );
    expect(sound.length).toBeGreaterThan(0);
    expect(sound.some((m) => m.params.updates.length > 0)).toBe(true);
  });
});
