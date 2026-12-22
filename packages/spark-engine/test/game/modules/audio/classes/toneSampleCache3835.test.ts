import { beforeEach, describe, expect, it, vi } from "vitest";
import { SynthBuffer } from "../../../../../src/game/modules/audio/classes/helpers/SynthBuffer";
import { ToneSampleCache } from "../../../../../src/game/modules/audio/classes/helpers/ToneSampleCache";
import type { Synth } from "../../../../../src/game/modules/audio/types/Synth";
import type { Tone } from "../../../../../src/game/modules/audio/types/Tone";
import { synthesizeSound } from "../../../../../src/game/modules/audio/utils/synthesizeSound";
import { preludeContext } from "../../../../harness/compilePrelude";

vi.mock("../../../../../src/game/modules/audio/utils/synthesizeSound", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("../../../../../src/game/modules/audio/utils/synthesizeSound")
    >();
  return { ...original, synthesizeSound: vi.fn(original.synthesizeSound) };
});

const voices = preludeContext()["synth"] as Record<string, Synth>;

const voice = (edit: (synth: Synth) => void = () => {}): Synth => {
  const synth = structuredClone(voices["$default"]!);
  edit(synth);
  return synth;
};

const VOICES: [string, Synth][] = [
  ["the typewriter's own voice", structuredClone(voices["typewriter"]!)],
  ["a character's voice", structuredClone(voices["character"]!)],
  ["a silent voice", structuredClone(voices["none"]!)],
  ["noise with noisy harmonics", voice((s) => {
    s.shape = "pinknoise";
    s.harmonics.on = true;
  })],
  ["a voice whose echoes overlap the next beep", voice((s) => {
    s.delay.on = true;
    s.reverb.on = true;
    s.bitcrush.on = true;
  })],
  ["a voice with filters and an envelope of points", voice((s) => {
    s.lowpass.on = true;
    s.highpass.on = true;
    s.bandpass!.on = true;
    s.envelope.points = [{ time: 0, level: 0.2 }, { time: 0.03, level: 1 }];
  })],
];

const TONES: Tone[] = [
  { time: 0, speed: 1, bend: 0 },
  { time: 0.0301, speed: 1, bend: 0 },
  { time: 0.0777, speed: 1, bend: 1.5 },
  { time: 0.11113, speed: 2, bend: 0 },
  { time: 0.14, velocity: 0.25 },
  { time: 0.17, velocity: 0 },
  { time: 0.2, duration: 0.02, pitch: "C4" },
  { time: 0.21, duration: 0.02, pitch: 220 },
  { time: 0.3003, speed: 1, bend: 0 },
  { time: 0.35, speed: 1, bend: 1.5 },
];

const synthesised = () => vi.mocked(synthesizeSound).mock.calls.length;

const mismatches = (actual: Float32Array, expected: Float32Array) => {
  if (actual.length !== expected.length) {
    return Number.POSITIVE_INFINITY;
  }
  let count = 0;
  for (let i = 0; i < expected.length; i++) {
    if (!Object.is(actual[i], expected[i])) count++;
  }
  return count;
};

beforeEach(() => {
  vi.mocked(synthesizeSound).mockClear();
});

describe("samples of beeps heard before (#3835)", () => {
  it.each(VOICES)("are the same, sample for sample, for %s", (_, synth) => {
    const cache = new ToneSampleCache();
    for (const sampleRate of [44100, 48000, 44100]) {
      const expected = new SynthBuffer(synth, TONES, sampleRate).soundBuffer;
      expect(mismatches(cache.render(synth, TONES, sampleRate), expected)).toBe(0);
      expect(mismatches(cache.render(synth, TONES, sampleRate), expected)).toBe(0);
    }
  });

  it("follow a voice the story changes in place", () => {
    const cache = new ToneSampleCache();
    const synth = voice();
    const before = cache.render(synth, [{}], 48000);
    synth.pitch.frequency = 880;
    const after = cache.render(synth, [{}], 48000);
    expect(mismatches(after, new SynthBuffer(synth, [{}], 48000).soundBuffer)).toBe(0);
    expect(mismatches(after, before)).toBeGreaterThan(0);
  });

  it("are not changed by what is done to the samples handed over", () => {
    const cache = new ToneSampleCache();
    const synth = voice();
    const first = cache.render(synth, [{}], 48000);
    const kept = first.slice();
    first.fill(1);
    expect(mismatches(cache.render(synth, [{}], 48000), kept)).toBe(0);
  });

  it("make room by dropping the ones heard longest ago", () => {
    const cache = new ToneSampleCache();
    const synth = voice();
    const long = (pitch: number): Tone => ({ duration: 8, pitch });
    cache.render(synth, [long(200)], 48000);
    cache.render(synth, [long(300)], 48000);
    cache.render(synth, [long(200)], 48000);
    expect(synthesised()).toBe(2);
    cache.render(synth, [long(400)], 48000);
    expect(synthesised()).toBe(3);
    cache.render(synth, [long(200)], 48000);
    expect(synthesised()).toBe(3);
    cache.render(synth, [long(300)], 48000);
    expect(synthesised()).toBe(4);
  });

  it("are given whole for a beep too long to keep", () => {
    const cache = new ToneSampleCache();
    const synth = voice();
    const tones: Tone[] = [{ duration: 22, pitch: 200 }];
    const samples = cache.render(synth, tones, 48000);
    expect(mismatches(samples, new SynthBuffer(synth, tones, 48000).soundBuffer)).toBe(0);
  });

  it("stay kept after a beep too long to keep", () => {
    const cache = new ToneSampleCache();
    const synth = voice();
    cache.render(synth, [{}], 48000);
    cache.render(synth, [{ duration: 22, pitch: 200 }], 48000);
    expect(synthesised()).toBe(2);
    cache.render(synth, [{}], 48000);
    expect(synthesised()).toBe(2);
  });
});
