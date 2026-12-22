import { EventMessage } from "@impower/spark-engine/src/game/core/classes/messages/EventMessage";
import { afterEach, describe, expect, it } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";
import { createStandInAudio, type StandInAudio } from "./standInAudio";

const SOURCE = `scene start
  Ready.
  Amber birch cedar d.
  The line after.
end
`;

const START = SOURCE.split("\n").findIndex((l) => l.includes("Ready."));

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

let harness: Harness | undefined;

afterEach(() => {
  harness?.dispose();
  harness = undefined;
});

const frames = async (h: Harness, count: number) => {
  await settle(10);
  await h.tick(1000 / 60, count);
  await settle(10);
};

const click = async (h: Harness, count: number) => {
  (h.controller as any)._app.emit(
    EventMessage.type.notification({ type: "pointerdown", button: 0 } as never),
  );
  await frames(h, count);
};

async function playFirstLine(audio: StandInAudio) {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
    startFrom: { file: MAIN_URI, line: START },
    manualClock: true,
    audio,
  });
  harness = h;
  const win = h.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
  await h.compile();
  await h.select(START);
  await settle(40);
  expect(await h.controller.startGameAndApp()).toBe(true);
  await settle(40);
  await frames(h, 120);
  return h;
}

const beepsStarted = (audio: StandInAudio) =>
  audio.sources.filter((s) => s.key.startsWith("synth.") && s.startedAt != null).length;

describe("a click that comes before the next line's beeps are ready (#3835)", () => {
  it("neither skips the line nor its beeps", async () => {
    const audio = createStandInAudio({ synthesises: true });
    const h = await playFirstLine(audio);
    const shown = () => h.overlay.textContent ?? "";
    expect(shown()).toContain("Ready.");
    const before = beepsStarted(audio);

    let release!: () => void;
    audio.holdSynth = new Promise<void>((resolve) => (release = resolve));
    await click(h, 10);
    expect(shown()).toContain("Ready.");
    await click(h, 10);
    expect(shown()).toContain("Ready.");
    expect(beepsStarted(audio)).toBe(before);

    release();
    await frames(h, 10);
    expect(shown()).toContain("Amber birch");
    expect(beepsStarted(audio)).toBe(before + 1);

    await click(h, 10);
    expect(shown()).toContain("Amber birch");
    await click(h, 10);
    expect(shown()).toContain("The line after.");
    expect(beepsStarted(audio)).toBe(before + 2);
  }, 120_000);
});
