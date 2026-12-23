import type { Synth } from "../types/Synth";
import type { Tone } from "../types/Tone";
import { convertPitchNoteToHertz } from "./convertPitchNoteToHertz";
import { getSynthEnvelopeDuration } from "./getSynthEnvelopeDuration";
import { getEffectTailDuration, synthesizeSound } from "./synthesizeSound";
import { transpose } from "./transpose";

const MAX_EFFECT_TAIL_SECONDS = 30;

export function getToneRenderWindow(tone: Tone, synth: Synth, sampleRate: number) {
  if (!synth.envelope) throw new TypeError("A rendered synth needs an envelope");
  const speed = tone.speed ?? 1;
  const envelope = (tone.duration ?? getSynthEnvelopeDuration(synth.envelope)) / speed;
  if (tone.duration != null) return { duration: envelope };
  const tail = Math.min(getEffectTailDuration(synth, sampleRate, envelope), MAX_EFFECT_TAIL_SECONDS);
  const duration = envelope + tail;
  return { duration, envelopeLimit: tail > 0 ? envelope : undefined };
}

export const getTonesDurationInSamples = (
  tones: readonly Tone[],
  synth: Synth,
  sampleRate: number,
): number => {
  const duration =
    tones?.length > 0
      ? Math.max(
          ...tones.map(
            (t) =>
              (t?.time ?? 0) +
              getToneRenderWindow(t, synth, sampleRate).duration,
          ),
        )
      : 0;
  return Math.max(1, sampleRate * duration);
};

export interface ToneRender {
  startIndex: number;
  endIndex: number;
  volume: number;
  pitch: number;
  speed: number;
  envelopeLimit?: number;
}

export const getToneRender = (
  tone: Tone,
  synth: Synth,
  sampleRate: number,
): ToneRender | undefined => {
  const time = tone.time ?? 0;
  const speed = tone.speed ?? 1;
  const { duration, envelopeLimit } = getToneRenderWindow(tone, synth, sampleRate);
  const volume = tone.velocity ?? 1;
  const originalPitch =
    convertPitchNoteToHertz(tone.pitch) ?? synth?.pitch?.frequency;
  if (originalPitch == null) {
    return undefined;
  }
  const bend = tone.bend ?? 0;
  const pitch = transpose(originalPitch, bend);
  const { level, attack, decay } = synth.envelope;
  const audible = volume > 0 && (level > 0 || attack > 0 || decay > 0);
  if (!duration || !audible) {
    return undefined;
  }
  return {
    startIndex: Math.floor(time * sampleRate),
    endIndex: Math.floor((time + duration) * sampleRate),
    volume,
    pitch,
    speed,
    envelopeLimit,
  };
};

export const renderTone = (
  { startIndex, endIndex, volume, pitch, speed, envelopeLimit }: ToneRender,
  synth: Synth,
  sampleRate: number,
  soundBuffer: Float32Array | Float64Array,
  volumeBuffer?: Float32Array,
  pitchBuffer?: Float32Array,
  pitchRange?: [number, number],
): void => {
  synthesizeSound(
    synth,
    true,
    true,
    sampleRate,
    startIndex,
    endIndex,
    soundBuffer,
    volumeBuffer,
    pitchBuffer,
    pitchRange,
    volume,
    pitch,
    undefined,
    speed,
    envelopeLimit,
  );
};

export const fillArrayWithTone = (
  tone: Tone,
  synth: Synth,
  sampleRate: number,
  soundBuffer: Float32Array,
  volumeBuffer?: Float32Array,
  pitchBuffer?: Float32Array,
  pitchRange?: [number, number],
): void => {
  const render = getToneRender(tone, synth, sampleRate);
  if (render) {
    renderTone(
      render,
      synth,
      sampleRate,
      soundBuffer,
      volumeBuffer,
      pitchBuffer,
      pitchRange,
    );
  }
};
