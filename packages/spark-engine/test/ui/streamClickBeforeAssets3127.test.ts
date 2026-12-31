import { describe, expect, test, vi } from "vitest";
import { createHarness } from "./harness/uiTestHarness";
import { click, coordinator, firstBubble, release, startHeld, updateGame, wroteText } from "./harness/reactiveDrivers";

const LONG = "The first message has plenty of words to type slowly.";
const FINAL = "The final message.";

const source = (line: string) => `override config.ui {
  layouts_initial = { }
}

define character.jo {
  name = "JO"
}

define image.painting {
  src = "https://example.com/painting.png"
}

define audio.chime {
  src = "https://example.com/chime.wav"
}

replace layout textbox {
  panel {
    illustration { image }
    slot { dialogue | action | title | heading | transitional | exchange | handset }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

layout handset {
  thread {
    stream #advance=auto {
      template.bubble #kind=dialogue #variant=message { text }
    }
  }
}

scene start
  JO: Ready to go.
${line}
  JO [message]: The following message.
  JO [message]: ${FINAL}
end
`;

type Harness = ReturnType<typeof createHarness>;

const start = (line: string) => startHeld(source(line));

function holdPaintingReadiness(h: Harness) {
  const assets = h.game.module.assets;
  const prepare = assets.prepareBeat.bind(assets);
  const isReady = assets.isReady.bind(assets);
  const held = Number.MAX_SAFE_INTEGER;
  const gate = { ready: false };
  vi.spyOn(assets, "prepareBeat").mockImplementation((beat) =>
    beat.image?.["backdrop"]?.some((event) => event.assets?.includes("painting")) ? held : prepare(beat),
  );
  vi.spyOn(assets, "isReady").mockImplementation((id) => (id === held ? gate.ready : isReady(id)));
  return gate;
}

const backdropShows = (h: Harness) =>
  (h.game.module.ui.state.image?.["backdrop"] ?? []).filter((state) => state.control === "show");


describe("a click while a gathered stream run's first line waits for its images (#3127)", () => {
  test("keeps the line's picture and still finishes the run once the line presents", async () => {
    const h = await start(`  [[show backdrop painting]] JO [message]: ${LONG}`);
    const gate = holdPaintingReadiness(h);
    await click(h);
    const waiting = coordinator(h);
    expect(waiting?._instructions?.auto).toBe(true);
    expect(waiting?._startedExecution).toBe(false);
    await click(h);
    await updateGame(h, 10);
    const heldUntilReady = coordinator(h) === waiting;
    expect(h.game.module.ui.image.shown("backdrop")).toBeUndefined();
    gate.ready = true;
    for (let count = 0; count < 12; count++) {
      await release(h);
      await updateGame(h, 10);
    }
    expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
    expect(backdropShows(h)).toHaveLength(1);
    const first = firstBubble(h);
    expect(first?.instructions.map((i: any) => i.text).join("")).toBe(LONG);
    expect(first?.instant).toBe(true);
    expect(heldUntilReady).toBe(true);
    expect(coordinator(h) === waiting).toBe(false);
    expect((coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("")).toBe(FINAL);
    expect(coordinator(h)?._startedExecution).toBe(true);
    expect(wroteText(h, FINAL)).toBe(true);
  });

  test("finishes the run with the line's picture when the line's sound never loads", async () => {
    const h = await start(`  ((play music chime))
  [[show backdrop painting]] JO [message]: ${LONG}`);
    const audio = h.game.module.audio;
    const schedule = audio.schedule.bind(audio);
    const isReady = audio.isReady.bind(audio);
    const stalled = new Set<number>();
    vi.spyOn(audio, "schedule").mockImplementation((channel, sequence, autoTrigger) => {
      const id = schedule(channel, sequence, autoTrigger);
      if (JSON.stringify(sequence).includes("chime")) {
        stalled.add(id);
      }
      return id;
    });
    vi.spyOn(audio, "isReady").mockImplementation((id) => !stalled.has(id) && isReady(id));
    await click(h);
    const waiting = coordinator(h);
    expect(waiting?._instructions?.auto).toBe(true);
    expect(waiting?._startedExecution).toBe(false);
    expect(stalled.size).toBeGreaterThan(0);
    await click(h);
    for (let count = 0; count < 12; count++) {
      await release(h);
      await updateGame(h, 10);
    }
    expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
    expect(backdropShows(h)).toHaveLength(1);
    const first = firstBubble(h);
    expect(first?.instructions.map((i: any) => i.text).join("")).toBe(LONG);
    expect(first?.instant).toBe(true);
    expect(coordinator(h) === waiting).toBe(false);
    expect((coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("")).toBe(FINAL);
    expect(coordinator(h)?._startedExecution).toBe(true);
    expect(wroteText(h, FINAL)).toBe(true);
  });
});
