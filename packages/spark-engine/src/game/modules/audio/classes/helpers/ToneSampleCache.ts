import type { Synth } from "../../types/Synth";
import type { Tone } from "../../types/Tone";
import {
  getToneRender,
  getTonesDurationInSamples,
  renderTone,
  type ToneRender,
} from "../../utils/fillArrayWithTone";

const MAX_HELD_SAMPLES = 1_000_000;

const synthKey = (synth: Synth): string =>
  JSON.stringify(synth, (_, value) =>
    typeof value === "number" && !Number.isFinite(value) ? String(value) : value,
  );

export class ToneSampleCache {
  private _held = new Map<string, Float64Array>();

  private _heldSamples = 0;

  render(
    synth: Synth,
    tones: readonly Tone[],
    sampleRate: number,
  ): Float32Array<ArrayBuffer> {
    const mix = new Float32Array(getTonesDurationInSamples(tones, synth, sampleRate));
    const voice = `${sampleRate}/${synthKey(synth)}`;
    for (const tone of tones) {
      const render = getToneRender(tone, synth, sampleRate);
      if (!render) {
        continue;
      }
      const samples = this.samplesOf(render, synth, sampleRate, voice);
      for (let i = 0; i < samples.length; i++) {
        mix[render.startIndex + i]! += samples[i]!;
      }
    }
    return mix;
  }

  private samplesOf(
    render: ToneRender,
    synth: Synth,
    sampleRate: number,
    voice: string,
  ): Float64Array {
    const { startIndex, endIndex, volume, pitch, speed, envelopeLimit } = render;
    const length = Math.max(0, endIndex - startIndex);
    const key = `${volume}/${pitch}/${speed}/${envelopeLimit}/${length}/${voice}`;
    const held = this._held.get(key);
    if (held) {
      this._held.delete(key);
      this._held.set(key, held);
      return held;
    }
    const samples = new Float64Array(length);
    renderTone({ ...render, startIndex: 0, endIndex: length }, synth, sampleRate, samples);
    this.hold(key, samples);
    return samples;
  }

  private hold(key: string, samples: Float64Array): void {
    if (samples.length > MAX_HELD_SAMPLES) {
      return;
    }
    this._held.set(key, samples);
    this._heldSamples += samples.length;
    for (const [oldest, { length }] of this._held) {
      if (this._heldSamples <= MAX_HELD_SAMPLES) {
        break;
      }
      this._held.delete(oldest);
      this._heldSamples -= length;
    }
  }
}
