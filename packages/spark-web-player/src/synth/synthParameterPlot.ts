import type { Modulator, Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import {
  DELAY_DRY_MIX,
  FMState,
  MODULATION_RATES,
  BitCrushState,
  advanceModulationRate,
  choose,
  distortSample,
  getBandpassResponse,
  getCycleIndex,
  getDeltaPerSample,
  getDelayPeriodSamples,
  getOctaveSemitones,
  getPassFilterResponse,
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
  const ramp = effect.rate_ramp * timing.rampMultiplier;
  const maxCycles = resolution / 4;
  let duration = Math.min(1, maxCycles / Math.max(1, effect.rate));
  while (duration * advanceModulationRate(effect.rate, ramp * duration, timing) > maxCycles) {
    duration /= 2;
  }
  const step = duration / resolution;
  const rateDelta = ramp * step;
  let rate = effect.rate;
  let cycles = 0;
  const values = sample((time) => {
    const value = oscillator(cycles, state) * unit(effect.strength + effect.strength_ramp * time * duration);
    const nextRate = advanceModulationRate(rate, rateDelta, timing);
    cycles += (Math.max(0, rate) + nextRate) * step / 2;
    rate = nextRate;
    return value;
  });
  return wave(label, values);
}

const viewFrequency = (time: number, sampleRate: number) =>
  20 * (Math.min(20_000, sampleRate / 2) / 20) ** time;

export function synthParameterPlot(synth: Synth, group: string, sampleRate = 48_000): ParameterPlot | undefined {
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
      const state = new FMState();
      const frequency = 4;
      let carrier = 0;
      let index = 0;
      let { ratio, strength } = synth.fm;
      const ratioDelta = getDeltaPerSample(synth.fm.ratio_ramp, sampleRate);
      const strengthDelta = getDeltaPerSample(synth.fm.strength_ramp, sampleRate);
      return wave("Frequency modulation", sample((time) => {
        const end = Math.max(1, Math.round(time * sampleRate));
        for (; index < end; index++) {
          const offset = state.process(frequency, ratio, strength, sampleRate);
          carrier += (frequency + offset) / sampleRate;
          ratio = Math.max(0, ratio + ratioDelta);
          strength = unit(strength + strengthDelta);
        }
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
      const state = new BitCrushState();
      let index = 0;
      let held = 0;
      return wave("Bitcrush waveform", sample((time) => {
        const end = Math.max(1, Math.round(time * sampleRate));
        for (; index < end; index++) {
          const at = index / sampleRate;
          held = state.process(
            Math.sin(PI2 * 3 * (index + 1) / sampleRate),
            unit(crush + crush_ramp * at),
            unit(skip + skip_ramp * at),
            sampleRate,
          );
        }
        return held;
      }));
    }
    case "delay": {
      const { length, strength, feedback } = synth.delay;
      const values = sample(() => 0);
      values[0] = DELAY_DRY_MIX;
      const period = getDelayPeriodSamples(length, sampleRate) / sampleRate;
      for (let echo = 1; echo * period <= 1; echo++) {
        const slot = Math.round(echo * period * resolution);
        values[slot] = Math.max(values[slot] ?? 0, strength * feedback ** (echo - 1));
      }
      return response("Delay echoes over one second", values);
    }
    case "reverb": {
      const { mix, damping } = synth.reverb;
      const decay = getReverbTailDuration(synth, sampleRate);
      return response("Reverb decay", sample((time) =>
        mix * 10 ** (-3 * time * (1 + damping) / Math.max(0.01, decay)),
      ));
    }
    case "bandpass": {
      const filter = synth.bandpass;
      if (!filter) return;
      const gain = getBandpassResponse(sampleRate, filter.frequency, filter.q);
      return response("Band-pass frequency response", sample((time) => gain(viewFrequency(time, sampleRate))));
    }
    case "lowpass":
    case "highpass": {
      const filter = synth[group];
      const high = group === "highpass";
      const resonance = high ? 0 : synth.lowpass.resonance;
      const gain = getPassFilterResponse(sampleRate, filter.cutoff, resonance, high);
      return response(high ? "High-pass frequency response" : "Low-pass frequency response",
        sample((time) => gain(viewFrequency(time, sampleRate))));
    }
  }
  return undefined;
}
