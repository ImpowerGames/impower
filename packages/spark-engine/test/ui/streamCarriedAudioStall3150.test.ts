import { describe, expect, test, vi } from "vitest";
import { click, current, type Harness, release, startPlaying, tick, wroteText } from "./harness/streamRunSteps";
import { flushMicrotasks } from "./harness/uiTestHarness";

const LONG = "The first message has plenty of words to type slowly.";
const FINAL = "The final message.";

const source = ({ carried = "  ((play music chime loop))", final = "", after = "" } = {}) => `define ui as config with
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

define bell as audio with
  src = "https://example.com/bell.wav"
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
${carried}
  JO [message]: The following message.
${final}
  [[show backdrop painting]] JO [message]: ${FINAL}
${after}
end
`;

const start = (lines?: Parameters<typeof source>[0]) => startPlaying(source(lines));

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

const loops = (h: Harness) =>
  [...h.game.module.audio.loopsPlaying()].map(([channel, sounds]) => [channel, [...sounds.keys()].sort()]);

const shownText = (h: Harness) =>
  (current(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("");

async function settleTicks(h: Harness) {
  for (let count = 0; count < 12; count++) {
    await release(h);
    await tick(h, 10);
  }
}

async function finishRun(h: Harness) {
  await click(h);
  expect(current(h)?._instructions?.auto).toBe(true);
  await click(h);
  await settleTicks(h);
  expect(shownText(h)).toBe(FINAL);
  expect(current(h)?._startedExecution).toBe(true);
  expect(wroteText(h, FINAL)).toBe(true);
  expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
}

async function settle(h: Harness, chime: ReturnType<typeof holdChimeLoad>) {
  chime.settle();
  await flushMicrotasks(20);
  await tick(h, 10);
}

describe("a click that finishes a gathered stream run while music carried from a skipped line is still loading (#3150)", () => {
  test("presents the final line with its picture, then plays the music once it loads", async () => {
    const h = await start();
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([]);
    await settle(h, chime);
    expect(loops(h)).toEqual([["music", ["audio.chime"]]]);
  });

  test("plays the final line's own music on the same channel at once and drops the carried music it replaced", async () => {
    const h = await start({ final: "  ((play music bell loop))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([["music", ["audio.bell"]]]);
    await settle(h, chime);
    expect(loops(h)).toEqual([["music", ["audio.bell"]]]);
  });

  test("plays a carried cue that has loaded even when an earlier carried cue it replaced has not", async () => {
    const h = await start({ carried: "  ((play music chime loop))\n  ((play music bell loop))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([["music", ["audio.bell"]]]);
    await settle(h, chime);
    expect(loops(h)).toEqual([["music", ["audio.bell"]]]);
  });

  test("still starts a carried loop on a stacking channel when the final line plays another sound there", async () => {
    const h = await start({ carried: "  ((play ambient chime loop))", final: "  ((play ambient bell loop))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([["ambient", ["audio.bell"]]]);
    await settle(h, chime);
    expect(loops(h)).toEqual([["ambient", ["audio.bell", "audio.chime"]]]);
  });

  test("does not start a carried sound that loads after a later line stopped the sound channel", async () => {
    const h = await start({ carried: "  ((play sound chime loop))", after: "  JO: After the run." });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    for (let count = 0; count < 6 && shownText(h) !== "After the run."; count++) {
      await click(h);
      await settleTicks(h);
    }
    expect(shownText(h)).toBe("After the run.");
    expect(current(h)?._startedExecution).toBe(true);
    await settle(h, chime);
    expect(loops(h)).toEqual([]);
  });

  test("leaves no ready trigger behind for a carried cue that was replaced before it loaded", async () => {
    const h = await start({ final: "  ((play music bell loop))" });
    const chime = holdChimeLoad(h);
    const audio = h.game.module.audio as any;
    const scheduleCarried = audio.scheduleCarried.bind(audio);
    const carriedIds: number[] = [];
    vi.spyOn(audio, "scheduleCarried").mockImplementation((channel: any, sequence: any) => {
      const ids = scheduleCarried(channel, sequence);
      carriedIds.push(...ids);
      return ids;
    });
    await finishRun(h);
    await settle(h, chime);
    expect(carriedIds).toHaveLength(1);
    expect(carriedIds.filter((id) => audio._triggerReady.has(id) || audio._carried.has(id))).toEqual([]);
    expect(audio._triggerOnLoad.size).toBe(0);
  });
});
