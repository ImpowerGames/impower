import type { Synth } from "../types/Synth";
import type { Tone } from "../types/Tone";
import { convertPitchNoteToHertz } from "./convertPitchNoteToHertz";
import { getSynthEnvelopeDuration } from "./getSynthEnvelopeDuration";
import { getEffectTailDuration, synthesizeSound } from "./synthesizeSound";
import { transpose } from "./transpose";

const MAX_NATURAL_TONE_SECONDS = 30;

export function getToneRenderWindow(tone: Tone, synth: Synth, sampleRate: number) {
  if (!synth.envelope) throw new TypeError("A rendered synth needs an envelope");
  const speed = tone.speed ?? 1;
  const envelope = (tone.duration ?? getSynthEnvelopeDuration(synth.envelope)) / speed;
  if (tone.duration != null) return { duration: envelope };
  const tail = getEffectTailDuration(synth, sampleRate, envelope);
  const duration = Math.min(envelope + tail, MAX_NATURAL_TONE_SECONDS);
  return { duration, envelopeLimit: tail > 0 ? envelope : undefined };
}

export const fillArrayWithTone = (
  tone: Tone,
  synth: Synth,
  sampleRate: number,
  soundBuffer: Float32Array,
  volumeBuffer?: Float32Array,
  pitchBuffer?: Float32Array,
  pitchRange?: [number, number],
): void => {
  const time = tone.time ?? 0;
  const speed = tone.speed ?? 1;
  const { duration, envelopeLimit } = getToneRenderWindow(tone, synth, sampleRate);
  const volume = tone.velocity ?? 1;
  const originalPitch =
    convertPitchNoteToHertz(tone.pitch) ?? synth?.pitch?.frequency;
  if (originalPitch == null) {
    return;
  }
  const bend = tone.bend ?? 0;
  const pitch = transpose(originalPitch, bend);
  if (duration) {
    const startIndex = Math.floor(time * sampleRate);
    const endIndex = Math.floor((time + duration) * sampleRate);
    if (volume > 0 && synth.envelope.level > 0) {
      synthesizeSound(
        synth,
        tone.extendSustain ?? true,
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
    }
  }
};
