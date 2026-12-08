import { describe, expect, test, vi } from "vitest";
import {
  click,
  coordinator,
  release,
  startHeld,
  updateGame,
  wroteText,
} from "./harness/reactiveDrivers";
import { wire } from "./harness/wireMessages";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

type Harness = ReturnType<typeof createHarness>;

const LONG = "The first message has plenty of words to type slowly.";
const FINAL = "The final message.";

const source = `define ui as config with
  layouts_initial = { "textbox" }
end

define jo as character with
  name = "JO"
end

define painting as image with
  src = "https://example.com/painting.png"
end

define chime as audio with
  src = "https://example.com/chime.wav"
end

screen textbox {
  panel {
    illustration { image }
    slot
  }
}

layout dialogue in textbox {
  character_name #clear { text }
  dialogue #clear { text }
}

layout handset in textbox {
  thread {
    stream {
      dialogue.bubble #variant=message { text }
    }
  }
}

stream handset {
  advance = auto
}

scene start
  JO: Ready to go.
  JO [message]: ${LONG}
  ((play music chime loop))
  JO [message]: The following message.
  [[show backdrop painting]] JO [message]: ${FINAL}
end
`;

function slowPlayerLoad(h: Harness, name = "chime") {
  const audio = h.game.module.audio as any;
  const load = audio.loadAudio.bind(audio);
  const waiting: (() => void)[] = [];
  const state = { requests: 0, loaded: false };
  vi.spyOn(audio, "loadAudio").mockImplementation((data: any) => {
    if (data?.name !== name || state.loaded) {
      return load(data);
    }
    state.requests += 1;
    return new Promise<void>((resolve) => waiting.push(resolve)).then(() => load(data));
  });
  return {
    state,
    finishLoading: async () => {
      if (waiting.length > 0) {
        state.loaded = true;
        waiting.splice(0).forEach((resolve) => resolve());
      }
      await flushMicrotasks(20);
    },
  };
}

const shownText = (h: Harness) =>
  (coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("");

const finalStarted = (h: Harness) =>
  shownText(h) === FINAL && coordinator(h)?._startedExecution === true;

const loops = (h: Harness) =>
  [...h.game.module.audio.loopsPlaying()].map(([channel, sounds]) => [channel, [...sounds.keys()].sort()]);

const prefetched = (h: Harness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "assets/prefetch")
    .flatMap((m: any) => m.params.items.map((item: any) => item.src ?? item.params?.src));

describe("a gathered stream run starts loading its lines' sounds and pictures when it is gathered (#3227)", () => {
  test("asks the player to load the run's music and pictures before the run's first line shows", async () => {
    const h = await startHeld(source);
    const chime = slowPlayerLoad(h);
    const before = prefetched(h).length;
    await click(h);
    expect(shownText(h)).toBe(LONG);
    expect(coordinator(h)?._startedExecution).toBe(false);
    expect(chime.state.requests).toBeGreaterThan(0);
    expect(prefetched(h).slice(before)).toEqual(
      expect.arrayContaining(["https://example.com/painting.png", "https://example.com/chime.wav"]),
    );
  });

  test("presents the final line at once when a click finishes the run after the skipped line's music loaded", async () => {
    const h = await startHeld(source);
    const chime = slowPlayerLoad(h);
    await click(h);
    await chime.finishLoading();
    expect(coordinator(h)?._instructions?.auto).toBe(true);
    await click(h);
    for (let count = 0; count < 2 && !finalStarted(h); count++) {
      await release(h);
      await updateGame(h, 10);
    }
    expect(finalStarted(h)).toBe(true);
    expect(wroteText(h, FINAL)).toBe(true);
    expect(loops(h)).toEqual([["music", ["audio.chime"]]]);
  });

  test("starts the music and shows the picture only when their own lines start", async () => {
    const h = await startHeld(source);
    const chime = slowPlayerLoad(h);
    await click(h);
    await chime.finishLoading();
    for (let count = 0; count < 3; count++) {
      await release(h);
      await updateGame(h, 10);
    }
    expect(shownText(h)).toBe(LONG);
    expect(loops(h)).toEqual([]);
    expect(h.game.module.ui.image.shown("backdrop")).toBeUndefined();
    await click(h);
    for (let count = 0; count < 12 && !finalStarted(h); count++) {
      await release(h);
      await updateGame(h, 10);
    }
    expect(finalStarted(h)).toBe(true);
    expect(loops(h)).toEqual([["music", ["audio.chime"]]]);
    expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
  });
});
