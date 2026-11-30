import type { Modulator, Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import {
  BITCRUSH_BIT_DEPTH,
  BITCRUSH_CRUSH_EXPONENT,
  BITSKIP_MIN_PHASE_DELTA,
  BITSKIP_PHASE_EXPONENT,
  DELAY_DRY_MIX,
  FM_STRENGTH_MULTIPLIER,
  MODULATION_RATES,
  advanceModulationRate,
  choose,
  distortSample,
  getCycleIndex,
  getOctaveSemitones,
  getReverbTailDuration,
  isChoicesReversed,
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

function lfo(label: string, effect: Modulator, group: keyof typeof MODULATION_RATES): ParameterPlot {
  const oscillator = OSCILLATORS[effect.shape] ?? OSCILLATORS.sine;
  const state = new OscillatorState(randomizer(0));
  const timing = MODULATION_RATES[group];
  const rateDelta = effect.rate_ramp * timing.rampMultiplier / resolution;
  let rate = effect.rate;
  let cycles = 0;
  const values = sample((time) => {
    const value = oscillator(cycles, state) * unit(effect.strength + effect.strength_ramp * time);
    const nextRate = advanceModulationRate(rate, rateDelta, timing);
    cycles += (Math.max(0, rate) + nextRate) / (2 * resolution);
    rate = nextRate;
    return value;
  });
  return wave(label, values);
}

const viewFrequency = (time: number) => 20 * 1000 ** time;

export function synthParameterPlot(synth: Synth, group: string): ParameterPlot | undefined {
  switch (group) {
    case "vibrato": return lfo("Vibrato modulation", synth.vibrato, group);
    case "tremolo": return lfo("Tremolo modulation", synth.tremolo, group);
    case "ring": return lfo("Ring modulation", synth.ring, group);
    case "wahwah": return lfo("Wah-wah modulation", synth.wahwah, group);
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
      const { tones, levels, phases, shapes, direction, max_notes, max_octaves } = synth.arpeggio;
      if (!Array.isArray(tones) || !tones.length || !(max_notes > 0)) return;
      const choices = [tones, levels, phases, shapes]
        .reduce((length, values) => Math.max(length, Array.isArray(values) ? values.length : 0), 0);
      const steps = Array.from({ length: Math.min(resolution, Math.ceil(max_notes)) }, (_, index) => {
        const cycle = getCycleIndex(index, tones.length);
        const reversed = isChoicesReversed(cycle, direction);
        return (choose(tones, choices, index, reversed) ?? 0) + getOctaveSemitones(cycle, reversed, max_octaves);
      });
      return {
        label: "Arpeggio pitch steps",
        values: sample((time) => steps[Math.min(steps.length - 1, Math.floor(time * steps.length))] ?? 0),
        min: Math.min(-1, ...steps),
        max: Math.max(1, ...steps),
      };
    }
    case "distortion": {
      return wave("Distortion transfer curve", sample((time) =>
        distortSample(2 * time - 1, synth.distortion.edge),
      ));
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
