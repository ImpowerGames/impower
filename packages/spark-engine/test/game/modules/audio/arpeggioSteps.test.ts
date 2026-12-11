import { createHash } from "node:crypto";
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

const digest = (synth: Synth) => {
  const buffer = new SynthBuffer(synth, [{ pitch: synth.pitch.frequency }], RATE).soundBuffer;
  return createHash("sha256").update(new Uint8Array(buffer.buffer)).digest("hex").slice(0, 16) + ":" + buffer.length;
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
    const sounds: Record<string, string> = { typewriter: digest(voices["typewriter"]!), chord: digest(chord) };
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
      sounds[`${family}#${seed}`] = digest(synth);
    }
    expect(sounds).toEqual({
      typewriter: "a5e704b5b2853a0e:2794",
      chord: "c3bb848afd0cc526:2425",
      "$random#6": "1037366ab1066280:162243",
      "$random#9": "a1f2bdc3757065bb:85818",
      "$random:coin#1": "37447b78d1734233:14597",
      "$random:coin#2": "4af8893a79a68245:14817",
      "$random:powerup#8": "6e9f849c4a1ba3fd:46393",
      "$random:powerup#9": "090dc8090dd6ef37:26856",
      "$random:lose#8": "d640b2ea8891388c:46393",
      "$random:lose#9": "b918d1a7b0fd7767:26856",
      "$random:blip#1": "98c7760fb567b851:2205",
      "$random:blip#2": "423c3e109d592a33:2205",
      "$random:snap#1": "8be200880678efc9:485",
      "$random:snap#2": "9720d00a0526c8bd:485",
      "$random:clack#1": "4ee5d179104c755e:2807",
      "$random:clack#2": "46b7832ccdc850d8:2806",
    });
  });
});
