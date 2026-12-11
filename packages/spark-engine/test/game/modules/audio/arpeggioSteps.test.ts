import { applyBuiltinDefaults } from "@impower/sparkdown/src/compiler/utils/applyBuiltinDefaults";
import { buildDefinesContext } from "@impower/sparkdown/src/compiler/utils/buildContextFromStory";
import { describe, expect, it } from "vitest";
import { randomizeProperties } from "../../../../src/game/core/utils/randomizeProperties";
import { audioRandomDefinitions } from "../../../../src/game/modules/audio/audioRandomDefinitions";
import { SynthBuffer } from "../../../../src/game/modules/audio/classes/helpers/SynthBuffer";
import { schema_synth } from "../../../../src/game/modules/audio/constructors/schema_synth";
import type { Synth } from "../../../../src/game/modules/audio/types/Synth";
import { preludeContext } from "../../../harness/compilePrelude";
import { compileProgram, programDefinesOf } from "../../../harness/compileProgram";

const RATE = 44100;
const BASE = 441;
const SLOT = RATE / 10;
const MARGIN = 600;

const voices = preludeContext()["synth"] as Record<string, Synth>;
const defaults = voices["$default"]!;

const EXAMPLE = `
define chime as synth with
  shape = "sine"
  arpeggio = {
    on = true,
    rate = 12,
    steps = {
      { tone = 0 },
      { tone = 4, level = 0.65, shape = "triangle" },
      { tone = 7 }
    }
  }
end

define quick_chime as chime with
  arpeggio = { rate = 20 }
end

define no_steps as chime with
  arpeggio = { steps = {} }
end

define neutral_step as chime with
  arpeggio = { steps = { {} } }
end
`;

const compiledSynths = (source: string) => {
  const context = {
    synth: { ...buildDefinesContext(programDefinesOf(compileProgram(source)))["synth"], $default: structuredClone(defaults) },
  };
  applyBuiltinDefaults(context);
  return context.synth as Record<string, Record<string, any>>;
};

const measurable = (synth: Synth, slots: number): Synth => {
  const flat = structuredClone(synth);
  flat.pitch.frequency = BASE;
  flat.volume = 1;
  flat.envelope = { offset: 0, attack: 0, decay: 0, sustain: slots / flat.arpeggio.rate, release: 0, level: 1 };
  return flat;
};

const synthWith = (arpeggio: Record<string, unknown>, shape: Synth["shape"] = "sine"): Synth => {
  const synth = structuredClone(defaults);
  synth.shape = shape;
  Object.assign(synth.arpeggio, { on: true, rate: 10, max_notes: 160, max_octaves: 1, glide: 0, direction: "up" }, arpeggio);
  return synth;
};

const render = (synth: Synth, slots: number) =>
  new SynthBuffer(measurable(synth, slots), [{ pitch: BASE }], RATE).soundBuffer;

const slotLength = (synth: Synth) => RATE / synth.arpeggio.rate;

const window = (samples: Float32Array, slot: number, length = SLOT, margin = MARGIN) =>
  samples.subarray(Math.round(slot * length + margin), Math.round((slot + 1) * length - margin));

const rms = (samples: Float32Array) =>
  Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);

const peak = (samples: Float32Array) => samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);

const frequency = (samples: Float32Array) => {
  const rises: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    if (samples[i - 1]! < 0 && samples[i]! >= 0) {
      rises.push(i - 1 + samples[i - 1]! / (samples[i - 1]! - samples[i]!));
    }
  }
  return ((rises.length - 1) * RATE) / (rises[rises.length - 1]! - rises[0]!);
};

const semitones = (samples: Float32Array) => Math.round(12 * Math.log2(frequency(samples) / BASE) * 100) / 100;

const nearest = (value: number) => Math.round(value) || 0;

const pitchSequence = (synth: Synth, slots: number) => {
  const samples = render(synth, slots);
  return Array.from({ length: slots }, (_, slot) => semitones(window(samples, slot, slotLength(synth))));
};

const CHUNKS = 8;

const BEFORE: Readonly<Record<string, readonly number[]>> = {
  typewriter: [2794, 0.03, 0.1349, 0.0544, 0.0058, 0.0025, 0.0012, 0.0462, 0.0234],
  chord: [2425, 0.3206, 0.3716, 0.2879, 0.2942, 0.2874, 0.285, 0.2701, 0.1134],
  "$random#6": [162243, 0.7465, 0.7569, 0.6766, 0.6583, 0.6588, 0.6587, 0.6585, 0.5634],
  "$random#9": [85818, 0.5028, 0.4726, 0.3991, 0.3273, 0.2752, 0.27, 0.2366, 0.0927],
  "$random:coin#1": [14597, 0.3093, 0.28, 0.2555, 0.2093, 0.1633, 0.1168, 0.0708, 0.0267],
  "$random:coin#2": [14817, 0.3092, 0.2755, 0.2395, 0.196, 0.1526, 0.1093, 0.0663, 0.025],
  "$random:powerup#8": [46393, 0.2826, 0.2435, 0.2058, 0.168, 0.1314, 0.0939, 0.0572, 0.0216],
  "$random:powerup#9": [26856, 0.3008, 0.2724, 0.234, 0.1914, 0.149, 0.1069, 0.0649, 0.0245],
  "$random:lose#8": [46393, 0.2826, 0.2435, 0.2061, 0.1688, 0.1314, 0.0942, 0.0571, 0.0216],
  "$random:lose#9": [26856, 0.3009, 0.2724, 0.2341, 0.1914, 0.149, 0.1068, 0.0648, 0.0246],
  "$random:blip#1": [2205, 0.7754, 0.766, 0.7757, 0.7711, 0.7699, 0.7738, 0.7719, 0.7544],
  "$random:blip#2": [2205, 0.7712, 0.772, 0.7731, 0.7722, 0.7708, 0.7697, 0.7718, 0.7547],
  "$random:snap#1": [485, 0, 0, 0, 0.0025, 0.0179, 0.0373, 0.0579, 0.1639],
  "$random:snap#2": [485, 0, 0, 0, 0.0026, 0.0183, 0.0378, 0.0574, 0.4032],
  "$random:clack#1": [2807, 0.0229, 0.1388, 0.1106, 0.0108, 0.0039, 0.0023, 0.0879, 0.0389],
  "$random:clack#2": [2806, 0.0184, 0.1177, 0.1005, 0.0097, 0.0031, 0.0018, 0.0889, 0.0316],
};

const fingerprint = (synth: Synth) => {
  const buffer = new SynthBuffer(synth, [{ pitch: synth.pitch.frequency }], RATE).soundBuffer;
  const size = Math.ceil(buffer.length / CHUNKS);
  return {
    length: buffer.length,
    envelope: Array.from({ length: CHUNKS }, (_, chunk) => {
      const part = buffer.subarray(chunk * size, (chunk + 1) * size);
      return part.length ? Math.round(rms(part) * 1e4) / 1e4 : 0;
    }),
  };
};

const expectSameSound = (name: string, actual: ReturnType<typeof fingerprint>, expected: readonly number[]) => {
  expect(actual.length, `${name} length`).toBe(expected[0]);
  actual.envelope.forEach((level, chunk) =>
    expect(Math.abs(level - expected[chunk + 1]!), `${name} chunk ${chunk + 1} level ${level}`).toBeLessThanOrEqual(0.002),
  );
};

const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const rolled = (family: string, seed: number) => {
  const synth = structuredClone(defaults);
  randomizeProperties(synth, schema_synth(), audioRandomDefinitions().synth[family]!, undefined, seeded(seed));
  return synth;
};

describe("arpeggio step records (impower-internal#2998)", () => {
  it("compiles and plays #2997's example with its pitch, level and shape on each step", () => {
    const synths = compiledSynths(EXAMPLE);
    expect(synths["chime"]!["arpeggio"]["steps"]).toEqual([
      { tone: 0 },
      { tone: 4, level: 0.65, shape: "triangle" },
      { tone: 7 },
    ]);
    const chime = synths["chime"] as unknown as Synth;
    const samples = render(chime, 3);
    const length = slotLength(chime);
    const steps = [0, 1, 2].map((slot) => window(samples, slot, length));
    expect(steps.map((step) => nearest(semitones(step)))).toEqual([0, 4, 7]);
    expect(rms(steps[1]!) / rms(steps[0]!)).toBeCloseTo(0.65 * Math.sqrt(2 / 3), 2);
    expect(rms(steps[2]!) / rms(steps[0]!)).toBeCloseTo(1, 2);
  });

  it("inherits steps through a child that changes only rate, and reads {} as no steps and { {} } as one neutral step", () => {
    const synths = compiledSynths(EXAMPLE);
    expect(synths["quick_chime"]!["arpeggio"]).toMatchObject({ rate: 20, steps: synths["chime"]!["arpeggio"]["steps"] });
    const quick = synths["quick_chime"] as unknown as Synth;
    expect(pitchSequence(quick, 4).map(nearest)).toEqual([0, 4, 7, 0]);

    const off = structuredClone(synths["chime"]) as unknown as Synth;
    off.arpeggio.on = false;
    expect(Array.from(render(synths["no_steps"] as unknown as Synth, 3))).toEqual(Array.from(render(off, 3)));

    const neutral = render(synths["neutral_step"] as unknown as Synth, 3);
    const plain = render(off, 3);
    for (const slot of [0, 1, 2]) {
      expect(semitones(window(neutral, slot, RATE / 12))).toBeCloseTo(0, 1);
      expect(rms(window(neutral, slot, RATE / 12)) / rms(window(plain, slot, RATE / 12))).toBeCloseTo(1, 2);
    }
  });

  it("plays a level-only pattern at the base pitch, keeping an explicit zero level silent in its place", () => {
    const samples = render(synthWith({ steps: [{ level: 1 }, { level: 0 }, { level: 0.5 }, {}] }), 4);
    const steps = [0, 1, 2, 3].map((slot) => window(samples, slot));
    expect(semitones(steps[0]!)).toBeCloseTo(0, 1);
    expect(peak(steps[1]!)).toBe(0);
    expect(semitones(steps[2]!)).toBeCloseTo(0, 1);
    expect(rms(steps[2]!) / rms(steps[0]!)).toBeCloseTo(0.5, 2);
    expect(rms(steps[3]!) / rms(steps[0]!)).toBeCloseTo(1, 2);
  });

  it("applies each step's phase offset and falls back to the synth's shape when a step names none", () => {
    const shifted = window(render(synthWith({ steps: [{ phase: 0.5 }] }), 1), 0);
    const plain = window(render(synthWith({ steps: [{}] }), 1), 0);
    for (let i = 0; i < 200; i++) expect(shifted[i]!).toBeCloseTo(-plain[i]!, 3);

    const samples = render(synthWith({ steps: [{}, { shape: "sine" }, { tone: 0 }] }, "square"), 3);
    const crest = [0, 1, 2].map((slot) => rms(window(samples, slot)) / peak(window(samples, slot)));
    expect(crest[0]).toBeGreaterThan(0.95);
    expect(crest[1]).toBeCloseTo(Math.SQRT1_2, 2);
    expect(crest[2]).toBeGreaterThan(0.95);
  });

  it.each([
    ["up", [0, 4, 7, 12, 16, 19, 12, 16, 19]],
    ["down", [7, 4, 0, -5, -8, -12, -5, -8, -12]],
    ["up-down", [0, 4, 7, -5, -8, -12, 12, 16, 19]],
    ["down-up", [7, 4, 0, 12, 16, 19, -5, -8, -12]],
  ])("traverses the step records %s across octave cycles", (direction, expected) => {
    const synth = synthWith({ direction, max_octaves: 2, steps: [{ tone: 0 }, { tone: 4 }, { tone: 7 }] });
    expect(pitchSequence(synth, 9).map(nearest)).toEqual(expected);
  });

  it("holds the last step after the note limit", () => {
    const synth = synthWith({ max_notes: 4, max_octaves: 2, steps: [{ tone: 0 }, { tone: 4 }, { tone: 7 }] });
    expect(pitchSequence(synth, 6).map(nearest)).toEqual([0, 4, 7, 12, 12, 12]);
  });

  it("keeps the last step's shape and level through the note limit", () => {
    const samples = render(synthWith({ max_notes: 2, steps: [{}, { tone: 12, level: 0.5, shape: "square" }] }), 4);
    const first = window(samples, 0);
    for (const slot of [1, 2, 3]) {
      const held = window(samples, slot);
      expect(semitones(held)).toBeCloseTo(12, 1);
      expect(rms(held) / peak(held)).toBeGreaterThan(0.95);
      expect(peak(held) / peak(first)).toBeCloseTo(0.5, 2);
    }
  });

  it("finishes a glide into the last step at the note limit", () => {
    const samples = render(synthWith({ max_notes: 2, glide: 0.05, steps: [{ tone: 0 }, { tone: 12 }] }), 3);
    expect(semitones(samples.subarray(SLOT + 200, SLOT + 1200))).toBeLessThan(9);
    expect(semitones(samples.subarray(SLOT + 2400, 2 * SLOT - 200))).toBeCloseTo(12, 1);
    expect(semitones(window(samples, 2))).toBeCloseTo(12, 1);
  });

  it("glides into each step's pitch", () => {
    const samples = render(synthWith({ glide: 0.05, steps: [{ tone: 0 }, { tone: 12 }] }), 2);
    expect(semitones(samples.subarray(SLOT + 200, SLOT + 1200))).toBeLessThan(9);
    expect(semitones(samples.subarray(SLOT + 2400, 2 * SLOT - 200))).toBeCloseTo(12, 1);
  });

  it("ships the built-in synths and presets as step records with no parallel arpeggio lists", () => {
    const retired = ["tones", "levels", "phases", "shapes"];
    for (const [name, synth] of Object.entries(voices)) {
      for (const key of retired) expect(synth.arpeggio, `${name}.arpeggio.${key}`).not.toHaveProperty(key);
    }
    for (const key of retired) expect(schema_synth().arpeggio).not.toHaveProperty(key);
    for (const [family, preset] of Object.entries(audioRandomDefinitions().synth)) {
      for (const key of retired) expect(preset.arpeggio ?? {}, `${family}.arpeggio.${key}`).not.toHaveProperty(key);
    }
    expect(defaults.arpeggio.steps).toEqual([{ tone: 0 }, { tone: 4 }, { tone: 7 }]);
    expect(voices["typewriter"]!.arpeggio.steps).toEqual(
      [0.2, 1, 0.1, 0.05, 0.01, 1, 0].map((level) => ({ level })),
    );
  });

  it("keeps the built-in Typewriter, the default chord and every arpeggio-producing preset sounding as they did", () => {
    const chord = structuredClone(defaults);
    chord.arpeggio.on = true;
    const sounds: Record<string, ReturnType<typeof fingerprint>> = { typewriter: fingerprint(voices["typewriter"]!), chord: fingerprint(chord) };
    for (const [family, seed] of [
      ["$random", 6], ["$random", 9],
      ["$random:coin", 1], ["$random:coin", 2],
      ["$random:powerup", 8], ["$random:powerup", 9],
      ["$random:lose", 8], ["$random:lose", 9],
      ["$random:blip", 1], ["$random:blip", 2],
      ["$random:snap", 1], ["$random:snap", 2],
      ["$random:clack", 1], ["$random:clack", 2],
    ] as const) {
      const synth = rolled(family, seed);
      expect(synth.arpeggio.on, `${family}#${seed}`).toBe(true);
      expect(Array.isArray(synth.arpeggio.steps), `${family}#${seed}`).toBe(true);
      sounds[`${family}#${seed}`] = fingerprint(synth);
    }
    expect(Object.keys(sounds)).toEqual(Object.keys(BEFORE));
    for (const [name, expected] of Object.entries(BEFORE)) expectSameSound(name, sounds[name]!, expected);
  });
});
