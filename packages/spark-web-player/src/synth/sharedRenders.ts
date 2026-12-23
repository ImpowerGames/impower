import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";

export function sharedRenders<T>(render: (synth: Synth, sampleRate: number) => Promise<T>) {
  const pending = new Map<string, Promise<T>>();
  return (synth: Synth, sampleRate: number): Promise<T> => {
    const key = `${sampleRate} ${JSON.stringify(synth)}`;
    const existing = pending.get(key);
    if (existing) return existing;
    const rendering = render(synth, sampleRate);
    pending.set(key, rendering);
    const forget = () => {
      if (pending.get(key) === rendering) pending.delete(key);
    };
    rendering.then(forget, forget);
    return rendering;
  };
}
