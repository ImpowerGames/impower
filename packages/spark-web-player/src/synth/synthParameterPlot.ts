import type { Modulator, Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import {
  BITCRUSH_BIT_DEPTH,
  BITCRUSH_CRUSH_EXPONENT,
  BITSKIP_MIN_PHASE_DELTA,
  BITSKIP_PHASE_EXPONENT,
  DELAY_DRY_MIX,
  FM_STRENGTH_MULTIPLIER,
  getReverbTailDuration,
  OSCILLATORS,
  OscillatorState,
  PI2,
  randomizer,
} from "@impower/spark-engine/src/game/modules/audio/utils/synthesizeSound";

interface ParameterPlot {
  label: string;
  values: number[];
  min: number;
  max: number;
}

const resolution = 256;
const unit = (value: number): number => Math.max(0, Math.min(1, value));
const sample = (at: (progress: number) => number): number[] =>
  Array.from({ length: resolution + 1 }, (_, index) => at(index / resolution));
const wave = (label: string, values: number[]): ParameterPlot => ({ label, values, min: -1, max: 1 });
const response = (label: string, values: number[]): ParameterPlot => ({
  label, values, min: 0, max: Math.max(1, ...values),
});

function lfo(label: string, effect: Modulator): ParameterPlot {
  const oscillator = OSCILLATORS[effect.shape] ?? OSCILLATORS.sine;
  const state = new OscillatorState(randomizer(0));
  const values = sample((time) => {
    const cycles = effect.rate * time + effect.rate_ramp * time * time / 2;
    return oscillator(PI2 * cycles, state) * unit(effect.strength + effect.strength_ramp * time);
  });
  return wave(label, values);
}

const viewFrequency = (time: number) => 20 * 1000 ** time;

export function synthParameterPlot(synth: Synth, group: string): ParameterPlot | undefined {
  switch (group) {
    case "vibrato": return lfo("Vibrato modulation", synth.vibrato);
    case "tremolo": return lfo("Tremolo modulation", synth.tremolo);
    case "ring": return lfo("Ring modulation", synth.ring);
    case "wahwah": return lfo("Wah-wah modulation", synth.wahwah);
    case "harmonics": {
      const { count, falloff } = synth.harmonics;
      const harmonics = Math.max(1, Math.round(count) + 1);
      const slots = Math.max(8, harmonics);
      return response("Harmonic levels", sample((time) => {
        const position = time * slots;
        const harmonic = Math.floor(position);
        return harmonic < harmonics && position % 1 < 0.6 ? falloff ** harmonic : 0;
      }));
    }
    case "fm": {
      let carrier = 0;
      let modulator = 0;
      const { ratio, ratio_ramp, strength, strength_ramp } = synth.fm;
      return wave("Frequency modulation", sample((time) => {
        modulator += 4 * Math.max(0, ratio + ratio_ramp * time) / resolution;
        const depth = FM_STRENGTH_MULTIPLIER * unit(strength + strength_ramp * time);
        carrier += 4 * (1 + Math.sin(PI2 * modulator) * depth) / resolution;
        return Math.sin(PI2 * carrier);
      }));
    }
    case "arpeggio": {
      const { tones, direction, max_notes } = synth.arpeggio;
      const steps = (tones ?? []).slice(0, max_notes > 0 ? max_notes : undefined);
      if (!steps.length) return;
      if (direction.startsWith("down")) steps.reverse();
      if (direction.includes("-")) steps.push(...steps.slice(1, -1).reverse());
      return {
        label: "Arpeggio pitch steps",
        values: sample((time) => steps[Math.min(steps.length - 1, Math.floor(time * steps.length))] ?? 0),
        min: Math.min(-1, ...steps),
        max: Math.max(1, ...steps),
      };
    }
    case "distortion": {
      const { grit, edge } = synth.distortion;
      return wave("Distortion transfer curve", sample((time) => {
        const input = 2 * time - 1;
        return Math.tanh(input * (1 + 10 * edge)) * (1 - grit) + Math.sign(input) * grit * unit(Math.abs(input) * (1 + 10 * edge));
      }));
    }
    case "bitcrush": {
      const { crush, crush_ramp, skip, skip_ramp } = synth.bitcrush;
      let phase = 1;
      let held = 0;
      return wave("Bitcrush waveform", sample((time) => {
        const depth = Math.max(1, Math.round(BITCRUSH_BIT_DEPTH * (1 - unit(crush + crush_ramp * time) ** BITCRUSH_CRUSH_EXPONENT)));
        const bins = 2 ** (depth - 1);
        phase += Math.max(BITSKIP_MIN_PHASE_DELTA, (1 - unit(skip + skip_ramp * time)) ** BITSKIP_PHASE_EXPONENT);
        if (phase >= 1) {
          phase %= 1;
          held = Math.round(Math.sin(PI2 * 3 * time) * bins) / bins;
        }
        return held;
      }));
    }
    case "delay": {
      const { length, strength, feedback } = synth.delay;
      const values = sample(() => 0);
      values[0] = DELAY_DRY_MIX;
      if (length > 0) {
        for (let echo = 1; echo <= resolution && echo * length <= 1; echo++) {
          const slot = Math.round(echo * length * resolution);
          values[slot] = Math.max(values[slot] ?? 0, strength * feedback ** (echo - 1));
        }
      }
      return response("Delay echoes over one second", values);
    }
    case "reverb": {
      const { mix, damping } = synth.reverb;
      const decay = getReverbTailDuration(synth, 48_000);
      return response("Reverb decay", sample((time) =>
        mix * 10 ** (-3 * time * (1 + damping) / Math.max(0.01, decay)),
      ));
    }
    case "bandpass": {
      const filter = synth.bandpass;
      if (!filter) return;
      return response("Band-pass frequency response", sample((time) => {
        const ratio = viewFrequency(time) / Math.max(1, filter.frequency);
        return 1 / Math.hypot(1, filter.q * (ratio - 1 / ratio));
      }));
    }
    case "lowpass":
    case "highpass": {
      const filter = synth[group];
      const cutoff = Math.max(1, filter.cutoff);
      const high = group === "highpass";
      const resonance = high ? 0 : synth.lowpass.resonance;
      return response(high ? "High-pass frequency response" : "Low-pass frequency response", sample((time) => {
        const ratio = viewFrequency(time) / cutoff;
        return (high ? ratio * ratio : 1) / Math.hypot(1 - ratio * ratio, Math.SQRT2 * (1 + resonance) * ratio);
      }));
    }
  }
  return undefined;
}
