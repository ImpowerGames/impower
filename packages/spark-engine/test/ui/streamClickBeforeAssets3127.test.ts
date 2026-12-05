import { describe, expect, test, vi } from "vitest";
import { createHarness } from "./harness/uiTestHarness";
import { click, coordinator, firstBubble, release, startHeld, updateGame } from "./harness/reactiveDrivers";
import { wire } from "./harness/wireMessages";

const LONG = "The first message has plenty of words to type slowly.";
const FINAL = "The final message.";

const source = (line: string) => `define ui as config with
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

const wroteText = (h: Harness, text: string) =>
  wire(h.messages).some(
    (m: any) =>
      m?.method === "ui/write-text" &&
      !m.params?.held &&
      (m.params?.instructions ?? []).map((i: any) => i.text).join("") === text,
  );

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
