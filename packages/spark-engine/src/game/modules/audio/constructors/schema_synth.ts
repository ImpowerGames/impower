import { type Synth } from "../../..";
import { type Create } from "../../../core/types/Create";
import { type Schema } from "../../../core/types/Schema";
import { A } from "../constants/A";

export const schema_synth: Create<Schema<Synth>> = () => ({
  $type: "synth",
  $name: "$schema",
  shape: [
    "sine",
    "triangle",
    "sawtooth",
    "tangent",
    "square",
    "jitter",
    "whitenoise",
    "brownnoise",
    "pinknoise",
  ],
  phase: [0.01, -1, 1],
  volume: [0.01, 0, 1],
  envelope: {
    offset: [0.001, 0, 1],
    attack: [0.001, 0, 1],
    decay: [0.001, 0, 1],
    sustain: [0.001, 0, 2],
    release: [0.001, 0, 1],
    level: [0.01, 0, 1],
    points: [{ time: [0.000001, 0, 5], level: [0.01, 0, 1] }],
  },
  pitch: {
    frequency: [A[1], 0, A[9]],
    frequency_ramp: [0.001, -1, 1],
    frequency_torque: [0.001, -1, 1],
    frequency_jerk: [0.001, -1, 1],
  },
  harmonics: {
    count: [1, 0, 6],
    count_ramp: [0.01, -1, 1],
    falloff: [0.01, 0, 1],
    falloff_ramp: [0.01, -1, 1],
  },
  fm: {
    ratio: [0.01, 0, 2],
    ratio_ramp: [0.01, -1, 1],
    strength: [0.01, 0, 1],
    strength_ramp: [0.01, -1, 1],
  },
  arpeggio: {
    rate: [1, 0, 100],
    rate_ramp: [0.01, -1, 1],
    max_octaves: [1, 1, 10],
    max_notes: [1, 0, 1000],
    glide: [0.001, 0, 0.1],
    direction: ["up", "down", "up-down", "down-up"],
    steps: [
      {
        tone: [1, 0, 16],
        level: [0.01, 0, 1],
        phase: [0.01, -1, 1],
        shape: [
          "sine",
          "triangle",
          "sawtooth",
          "tangent",
          "square",
          "jitter",
          "brownnoise",
          "pinknoise",
          "whitenoise",
        ],
      },
    ],
  },
  vibrato: {
    rate: [1, 0, 36],
    rate_ramp: [0.01, -1, 1],
    strength: [0.01, 0, 1],
    strength_ramp: [0.01, -1, 1],
    shape: ["sine", "triangle", "sawtooth", "tangent", "square", "whitenoise"],
  },
  tremolo: {
    rate: [1, 0, 36],
    rate_ramp: [0.01, -1, 1],
    strength: [0.01, 0, 1],
    strength_ramp: [0.01, -1, 1],
    shape: ["sine", "triangle", "sawtooth", "tangent", "square", "whitenoise"],
  },
  ring: {
    rate: [1, 20, 6420],
    rate_ramp: [0.01, -1, 1],
    strength: [0.01, 0, 1],
    strength_ramp: [0.01, -1, 1],
    shape: ["sine", "triangle", "sawtooth", "tangent", "square", "whitenoise"],
  },
  wahwah: {
    rate: [1, 0, 25],
    rate_ramp: [0.01, -1, 1],
    strength: [0.01, 0, 1],
    strength_ramp: [0.01, -1, 1],
    shape: ["sine", "triangle", "sawtooth", "tangent", "square", "whitenoise"],
  },
  distortion: {
    edge: [0.01, 0, 1],
    edge_ramp: [0.01, -1, 1],
    grit: [0.01, 0, 1],
    grit_ramp: [0.01, -1, 1],
  },
  bitcrush: {
    crush: [0.01, 0, 1],
    crush_ramp: [0.01, -1, 1],
    skip: [0.01, 0, 1],
    skip_ramp: [0.01, -1, 1],
  },
  delay: {
    length: [0.000001, 0, 0.5],
    strength: [0.01, 0, 1],
    feedback: [0.01, 0, 1],
  },
  reverb: {
    room_size: [0.01, 0, 1],
    mix: [0.01, 0, 1],
    damping: [0.01, 0, 1],
  },
  lowpass: {
    cutoff: [A[1], 0, A[9]],
    cutoff_ramp: [0.01, -1, 1],
    resonance: [0.01, 0, 1],
  },
  bandpass: {
    frequency: [1, 0, 20000],
    q: [0.01, 0.1, 30],
  },
  highpass: {
    cutoff: [A[2], 0, A[9]],
    cutoff_ramp: [0.01, -1, 1],
  },
});
