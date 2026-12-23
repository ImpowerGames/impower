import { beforeEach, describe, expect, it, vi } from "vitest";
import { SynthBuffer } from "../../../../src/game/modules/audio/classes/helpers/SynthBuffer";
import { AudioSampleRateMessage } from "../../../../src/game/modules/audio/classes/messages/AudioSampleRateMessage";
import type { LoadAudioPlayerParams } from "../../../../src/game/modules/audio/types/LoadAudioPlayerParams";
import { synthesizeSound } from "../../../../src/game/modules/audio/utils/synthesizeSound";
import { createHarness, settle } from "../../../ui/harness/uiTestHarness";

vi.mock("../../../../src/game/modules/audio/utils/synthesizeSound", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("../../../../src/game/modules/audio/utils/synthesizeSound")
    >();
  return { ...original, synthesizeSound: vi.fn(original.synthesizeSound) };
});

const SAMPLE_RATE = 48000;

const LETTERS_20 = "Amber birch cedar d.";
const LETTERS_40 = "Dune ember fern grove heron inlet junip.";
const LETTERS_160 =
  "Juniper kelp lichen marsh nettle osprey pine quartz reed sedge thistle umber vole willow yarrow zinnia amber birch cedar dune ember fern grove heron inlet juni.";

const narration = `scene start
  ${LETTERS_20}

  ${LETTERS_160}

  ${LETTERS_40}
end
`;

const speech = `define character.mia {
  name = "MIA"
}

define synth.mia {
  pitch = { frequency = 340 }
}

scene start
  MIA: ${LETTERS_20}

  MIA: ${LETTERS_160}

  MIA: ${LETTERS_40}
end
`;

interface LineLoad {
  beeps: number;
  synthesised: number;
  load: LoadAudioPlayerParams;
}

async function playLines(source: string): Promise<LineLoad[]> {
  const h = createHarness(source);
  await h.ready;
  h.game.connection.receive(
    AudioSampleRateMessage.type.notification({ sampleRate: SAMPLE_RATE }) as never,
  );
  const lines: LineLoad[] = [];
  for (let line = 0; line < 3; line += 1) {
    h.reset();
    vi.mocked(synthesizeSound).mockClear();
    await h.display(h.nextBeat()!, false);
    await settle(h);
    const synthesised = vi.mocked(synthesizeSound).mock.calls.length;
    const loads = h.messages.filter((m) => m.method === "audio/load" && m.params?.synth);
    expect(loads).toHaveLength(1);
    const load = loads[0].params as LoadAudioPlayerParams;
    lines.push({ beeps: load.tones!.length, synthesised, load });
  }
  return lines;
}

const mismatches = (actual: Float32Array | undefined, expected: Float32Array) => {
  if (!actual || actual.length !== expected.length) {
    return Number.POSITIVE_INFINITY;
  }
  let count = 0;
  for (let i = 0; i < expected.length; i++) {
    if (!Object.is(actual[i], expected[i])) count++;
  }
  return count;
};

describe.each([
  ["a narrated line", narration],
  ["a spoken line", speech],
])("the beeps of %s (#3835)", (_, source) => {
  let lines: LineLoad[];

  beforeEach(async () => {
    lines = await playLines(source);
  }, 120_000);

  it("take no more synthesis for a long line than for a short one", () => {
    const [short, long, middling] = lines as [LineLoad, LineLoad, LineLoad];
    expect(long.beeps).toBeGreaterThan(40);
    expect(short.beeps).toBeLessThan(10);
    expect(short.synthesised).toBeGreaterThan(0);
    expect(long.synthesised).toBeLessThanOrEqual(short.synthesised);
    expect(middling.synthesised).toBeLessThan(short.synthesised);
  }, 120_000);

  it("reach the page with the samples a beep by beep synthesis gives", () => {
    for (const { load } of lines) {
      const expected = new SynthBuffer(load.synth!, load.tones!, SAMPLE_RATE).soundBuffer;
      expect(expected.some((sample) => sample !== 0)).toBe(true);
      expect(mismatches(load.samples, expected)).toBe(0);
    }
  }, 120_000);
});
