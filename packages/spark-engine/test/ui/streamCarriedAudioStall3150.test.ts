import { describe, expect, test, vi } from "vitest";
import {
  click,
  coordinator,
  release,
  startHeld,
  updateGame,
  wroteText,
} from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

type Harness = ReturnType<typeof createHarness>;

const LONG = "The first message has plenty of words to type slowly.";
const FINAL = "The final message.";

const source = ({ before = "", carried = "  ((play music chime loop))", final = "" } = {}) => `define ui as config with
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

define theme as audio with
  src = "https://example.com/theme.wav"
end

define duo as layered_audio with
  assets = { chime, bell }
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
      template.dialogue.bubble #variant=message { text }
    }
  }
}

stream handset {
  advance = auto
}

scene start
${before}
  JO: Ready to go.
  JO [message]: ${LONG}
${carried}
  JO [message]: The following message.
${final}
  [[show backdrop painting]] JO [message]: ${FINAL}
end
`;

const start = (lines?: Parameters<typeof source>[0]) => startHeld(source(lines));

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

function holdChimeLoad(h: Harness, name = "chime") {
  const audio = h.game.module.audio as any;
  const load = audio.loadAudio.bind(audio);
  let settle = () => {};
  const loaded = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const held = { count: 0 };
  vi.spyOn(audio, "loadAudio").mockImplementation((data: any) => {
    if (data?.name === name) {
      held.count += 1;
      return loaded.then(() => load(data));
    }
    return load(data);
  });
  return { held, settle: () => settle() };
}

const loops = (h: Harness) =>
  [...h.game.module.audio.loopsPlaying()].map(([channel, sounds]) => [channel, [...sounds.keys()].sort()]);

const savedLoops = (h: Harness, channel: string) =>
  (((h.game.module.audio as any)._state.channels?.[channel]?.looping ?? []) as { key: string }[])
    .map((loop) => loop.key)
    .sort();

function failChimeLoad(h: Harness) {
  const connection = h.game.connection as any;
  const emit = connection.emit.bind(connection);
  vi.spyOn(connection, "emit").mockImplementation((msg: any, transfer: any) =>
    msg?.method === "audio/load" && msg.params?.name === "chime"
      ? Promise.reject({ code: -32000, message: "chime.wav could not be decoded" })
      : emit(msg, transfer),
  );
}

const shownText = (h: Harness) =>
  (coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("");

async function settleTicks(h: Harness, stepMS = 100) {
  for (let count = 0; count < 12; count++) {
    await release(h);
    await updateGame(h, stepMS);
  }
}

async function clickToFinishRun(h: Harness) {
  await click(h);
  expect(coordinator(h)?._instructions?.auto).toBe(true);
  await click(h);
}

const finalStarted = (h: Harness) =>
  shownText(h) === FINAL && coordinator(h)?._startedExecution === true;

async function finishRun(h: Harness, stepMS = 100) {
  await clickToFinishRun(h);
  await settleTicks(h, stepMS);
  expect(shownText(h)).toBe(FINAL);
  expect(coordinator(h)?._startedExecution).toBe(true);
  expect(wroteText(h, FINAL)).toBe(true);
  expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
}

async function settle(h: Harness, chime: ReturnType<typeof holdChimeLoad>) {
  chime.settle();
  await flushMicrotasks(20);
  await updateGame(h, 10);
}

describe("a click that finishes a gathered stream run while music carried from a skipped line is still loading (#3150)", () => {
  test("presents the final line with its picture, and the music that loads afterwards does not start", async () => {
    const h = await start();
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([]);
    expect(savedLoops(h, "music")).toEqual([]);
    await settle(h, chime);
    expect(loops(h)).toEqual([]);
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

  test("plays the final line's own sound on a stacking channel beside a carried loop that has not loaded", async () => {
    const h = await start({ carried: "  ((play ambient chime loop))", final: "  ((play ambient bell loop))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([["ambient", ["audio.bell"]]]);
    expect(savedLoops(h, "ambient")).toEqual(["audio.bell"]);
    await settle(h, chime);
    expect(loops(h)).toEqual([["ambient", ["audio.bell"]]]);
  });

  test("still stops music that was playing before the run when the carried lines that replaced it are left out", async () => {
    const h = await start({
      before: "  ((play music theme loop))",
      carried: "  ((play music chime loop))\n  ((stop music chime))",
      final: "  ((play music bell loop))",
    });
    expect(loops(h)).toEqual([["music", ["audio.theme"]]]);
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([["music", ["audio.bell"]]]);
    expect(savedLoops(h, "music")).toEqual(["audio.bell"]);
  });

  test("presents a final line that stops the carried sound by name while that sound is still loading", async () => {
    const h = await start({ final: "  ((stop music chime))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([]);
  });

  test("presents a final line that stops a sound by name while that sound is still loading", async () => {
    const h = await start({ carried: "  ((play ambient bell loop))", final: "  ((stop music chime))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBe(0);
    expect(loops(h)).toEqual([["ambient", ["audio.bell"]]]);
  });

  test("plays the loaded sound of a carried directive whose other sound is still loading", async () => {
    const h = await start({ carried: "  ((play ambient chime+bell loop))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([["ambient", ["audio.bell"]]]);
    expect(savedLoops(h, "ambient")).toEqual(["audio.bell"]);
  });

  test("keeps the final line's checkpoint in step with the audio the player received", async () => {
    const h = await start({ before: "  ((play music theme loop))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([["music", ["audio.theme"]]]);
    const checkpoint = JSON.parse(h.game.checkpoints.at(-1)!);
    const checkpointLoops = (checkpoint.modules.audio.channels?.music?.looping ?? []).map((l: any) => l.key);
    expect(checkpointLoops).toEqual(["audio.theme"]);
  });

  test("presents a final line that fades the carried sound by name while that sound is still loading", async () => {
    const h = await start({ final: "  ((fade music chime to 0.5 over 1))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([]);
    expect(savedLoops(h, "music")).toEqual([]);
  });

  test("leaves no saved loop behind for a channel named like an Object property when its carried loop is left out", async () => {
    const h = await start({ carried: "  ((play constructor chime loop))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    expect(loops(h)).toEqual([]);
    expect(savedLoops(h, "constructor")).toEqual([]);
    expect(Object.hasOwn(Object, "looping")).toBe(false);
  });

  test("leaves out a carried sound whose load failed, so the music playing before the run keeps playing", async () => {
    const h = await start({ before: "  ((play music theme loop))" });
    expect(loops(h)).toEqual([["music", ["audio.theme"]]]);
    failChimeLoad(h);
    await finishRun(h, 10);
    expect(loops(h)).toEqual([["music", ["audio.theme"]]]);
    expect(savedLoops(h, "music")).toEqual(["audio.theme"]);
  });

  test("presents the final line at once when the player reports that a carried sound failed to load", async () => {
    const h = await start();
    failChimeLoad(h);
    await clickToFinishRun(h);
    for (let count = 0; count < 3 && !finalStarted(h); count++) {
      await release(h);
      await updateGame(h, 10);
    }
    expect(finalStarted(h)).toBe(true);
    expect(loops(h)).toEqual([]);
  });

  test("ends the wait at once when one carried sound fails while another is still loading", async () => {
    const h = await start({
      carried: "  ((play ambient chime loop))\n  ((play ambient bell loop))\n  ((play ambient theme loop))",
    });
    failChimeLoad(h);
    const bell = holdChimeLoad(h, "bell");
    await clickToFinishRun(h);
    for (let count = 0; count < 3 && !finalStarted(h); count++) {
      await release(h);
      await updateGame(h, 10);
    }
    expect(bell.held.count).toBeGreaterThan(0);
    expect(finalStarted(h)).toBe(true);
    expect(loops(h)).toEqual([["ambient", ["audio.theme"]]]);
  });

  test("leaves out a carried sound that loads after the wait ended while the final picture was still loading", async () => {
    const h = await start();
    const chime = holdChimeLoad(h);
    const painting = holdPaintingReadiness(h);
    await clickToFinishRun(h);
    for (let count = 0; count < 12; count++) {
      await release(h);
      await updateGame(h, 100);
    }
    expect(chime.held.count).toBeGreaterThan(0);
    expect(finalStarted(h)).toBe(false);
    chime.settle();
    await flushMicrotasks(20);
    await updateGame(h, 10);
    painting.ready = true;
    await settleTicks(h, 10);
    expect(finalStarted(h)).toBe(true);
    expect(loops(h)).toEqual([]);
    expect(savedLoops(h, "music")).toEqual([]);
  });

  test("plays the loaded layer of a carried layered sound whose other layer is still loading", async () => {
    const h = await start({ carried: "  ((play ambient duo loop))" });
    const chime = holdChimeLoad(h);
    await finishRun(h);
    expect(chime.held.count).toBeGreaterThan(0);
    const playing = loops(h);
    expect(playing.map(([channel]) => channel)).toEqual(["ambient"]);
    expect((playing[0]![1] as string[]).some((key) => key.includes("bell"))).toBe(true);
    expect((playing[0]![1] as string[]).some((key) => key.includes("chime"))).toBe(false);
  });

  test("waits about one second for a carried sound that does not load, then presents the final line without it", async () => {
    const h = await start();
    const chime = holdChimeLoad(h);
    await clickToFinishRun(h);
    for (let count = 0; count < 9; count++) {
      await release(h);
      await updateGame(h, 100);
    }
    expect(chime.held.count).toBeGreaterThan(0);
    expect(finalStarted(h)).toBe(false);
    for (let count = 0; count < 3; count++) {
      await release(h);
      await updateGame(h, 100);
    }
    expect(finalStarted(h)).toBe(true);
    expect(wroteText(h, FINAL)).toBe(true);
    expect(loops(h)).toEqual([]);
  });

  test("plays a carried sound that loads within the wait with the final line, in written order", async () => {
    const h = await start({ carried: "  ((play ambient chime loop))", final: "  ((play ambient bell loop))" });
    const chime = holdChimeLoad(h);
    const audio = h.game.module.audio as any;
    const update = audio.update.bind(audio);
    const requests: string[][] = [];
    vi.spyOn(audio, "update").mockImplementation((channel: any, updates: any, time: any) => {
      if (channel === "ambient") {
        requests.push(updates.map((u: any) => u.control === "start" ? u.key ?? "" : u.control));
      }
      return update(channel, updates, time);
    });
    await clickToFinishRun(h);
    for (let count = 0; count < 4; count++) {
      await release(h);
      await updateGame(h, 100);
    }
    expect(chime.held.count).toBeGreaterThan(0);
    expect(finalStarted(h)).toBe(false);
    chime.settle();
    await flushMicrotasks(20);
    await settleTicks(h, 10);
    expect(finalStarted(h)).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.filter((key) => key.startsWith("audio."))).toEqual(["audio.chime", "audio.bell"]);
    expect(loops(h)).toEqual([["ambient", ["audio.bell", "audio.chime"]]]);
  });

  test("sends loaded carried audio and the final line's own audio on a channel as one request, carried first", async () => {
    const h = await start({ carried: "  ((play ambient chime loop))", final: "  ((play ambient bell loop))" });
    const audio = h.game.module.audio as any;
    const update = audio.update.bind(audio);
    const requests: string[][] = [];
    vi.spyOn(audio, "update").mockImplementation((channel: any, updates: any, time: any) => {
      if (channel === "ambient") {
        requests.push(updates.map((u: any) => u.control === "start" ? u.key ?? "" : u.control));
      }
      return update(channel, updates, time);
    });
    await finishRun(h);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.filter((key) => key.startsWith("audio."))).toEqual(["audio.chime", "audio.bell"]);
    expect(loops(h)).toEqual([["ambient", ["audio.bell", "audio.chime"]]]);
  });
});
