import { describe, expect, test, vi } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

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

async function start() {
  const h = createHarness(source, 0, {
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

function holdChimeLoad(h: Harness) {
  const audio = h.game.module.audio as any;
  const load = audio.loadAudio.bind(audio);
  let settle = () => {};
  const loaded = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const held = { count: 0 };
  vi.spyOn(audio, "loadAudio").mockImplementation((data: any) => {
    if (data?.name === "chime") {
      held.count += 1;
      return loaded.then(() => load(data));
    }
    return load(data);
  });
  return { held, settle: () => settle() };
}

const wroteText = (h: Harness, text: string) =>
  wire(h.messages).some(
    (m: any) =>
      m?.method === "ui/write-text" &&
      !m.params?.held &&
      (m.params?.instructions ?? []).map((i: any) => i.text).join("") === text,
  );

const loops = (h: Harness) =>
  [...h.game.module.audio.loopsPlaying()].map(([channel, sounds]) => [channel, [...sounds.keys()]]);

describe("a click that finishes a gathered stream run while music carried from a skipped line is still loading (#3150)", () => {
  test("presents the final line with its picture, then plays the music once it loads", async () => {
    const h = await start();
    const chime = holdChimeLoad(h);
    await click(h);
    expect(current(h)?._instructions?.auto).toBe(true);
    await click(h);
    for (let count = 0; count < 12; count++) {
      await release(h);
      await tick(h, 10);
    }
    expect(chime.held.count).toBeGreaterThan(0);
    expect((current(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("")).toBe(FINAL);
    expect(current(h)?._startedExecution).toBe(true);
    expect(wroteText(h, FINAL)).toBe(true);
    expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
    expect(loops(h)).toEqual([]);
    chime.settle();
    await flushMicrotasks(20);
    await tick(h, 10);
    expect(loops(h)).toEqual([["music", ["audio.chime"]]]);
  });
});
