import { describe, expect, test, vi } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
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

const current = (h: Harness) => (h.game as any)._coordinator;

async function tick(h: Harness, deltaMS = 0) {
  h.game.update({ deltaMS } as never);
  await flushMicrotasks(20);
}

async function click(h: Harness) {
  await h.game.onReceive(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  await tick(h);
}

async function release(h: Harness) {
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(20);
}

async function start(line: string) {
  const h = createHarness(source(line), 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  await flushMicrotasks(20);
  for (let count = 0; count < 80 && !current(h)?._finishedExecution; count++) {
    await release(h);
    await tick(h, 100);
  }
  expect(current(h)?._finishedExecution).toBe(true);
  return h;
}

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

const firstBubble = (h: Harness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/write-text" && /dialogue_bubble-0$/.test(m.params?.target ?? "") && !m.params.held)
    .at(-1)?.params;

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
    const waiting = current(h);
    expect(waiting?._instructions?.auto).toBe(true);
    expect(waiting?._startedExecution).toBe(false);
    await click(h);
    await tick(h, 10);
    const heldUntilReady = current(h) === waiting;
    expect(h.game.module.ui.image.shown("backdrop")).toBeUndefined();
    gate.ready = true;
    for (let count = 0; count < 12; count++) {
      await release(h);
      await tick(h, 10);
    }
    expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
    expect(backdropShows(h)).toHaveLength(1);
    const first = firstBubble(h);
    expect(first?.instructions.map((i: any) => i.text).join("")).toBe(LONG);
    expect(first?.instant).toBe(true);
    expect(heldUntilReady).toBe(true);
    expect(current(h) === waiting).toBe(false);
    expect((current(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("")).toBe(FINAL);
    expect(current(h)?._startedExecution).toBe(true);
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
    const waiting = current(h);
    expect(waiting?._instructions?.auto).toBe(true);
    expect(waiting?._startedExecution).toBe(false);
    expect(stalled.size).toBeGreaterThan(0);
    await click(h);
    for (let count = 0; count < 12; count++) {
      await release(h);
      await tick(h, 10);
    }
    expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
    expect(backdropShows(h)).toHaveLength(1);
    const first = firstBubble(h);
    expect(first?.instructions.map((i: any) => i.text).join("")).toBe(LONG);
    expect(first?.instant).toBe(true);
    expect(current(h) === waiting).toBe(false);
    expect((current(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("")).toBe(FINAL);
    expect(current(h)?._startedExecution).toBe(true);
    expect(wroteText(h, FINAL)).toBe(true);
  });
});
