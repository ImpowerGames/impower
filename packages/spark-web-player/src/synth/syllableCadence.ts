import { getSynthEnvelopeDuration } from "@impower/spark-engine/src/game/modules/audio/utils/getSynthEnvelopeDuration";
import { getSyllableLength, type SyllableTiming } from "@impower/spark-engine/src/game/modules/interpreter/utils/getSyllableLength";

export function repeatInterval(synth: Record<string, unknown> | undefined, cadence: SyllableTiming | undefined): number {
  const duration = getSynthEnvelopeDuration(synth?.["envelope"] as Parameters<typeof getSynthEnvelopeDuration>[0]);
  const pause = cadence?.letter_pause ?? 0;
  const interval = pause > 0 ? 1000 * pause * getSyllableLength(duration, cadence) : 1000 * duration;
  return Number.isFinite(interval) && interval > 0 ? interval : 1000 * Math.max(duration, 0.05);
}
