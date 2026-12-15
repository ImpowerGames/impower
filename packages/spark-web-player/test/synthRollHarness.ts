import { randomizer } from "@impower/spark-engine/src/game/core/utils/randomizer";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { expect, vi } from "vitest";
import { rollChange, rollSynth, SYNTH_FAMILIES, type SynthFamily } from "../src/synth/rollSynth";
import { setup, uri } from "./synthFieldHarness";

const SAMPLE_RATE = 48_000;

export const family = (key: string) => SYNTH_FAMILIES.find((entry) => entry.key === key)!;

export const typewriter = family("typewriter");

export const plain = `define coin as synth with
  -- a coin pickup
  pitch = { frequency = 660 }
end
`;

export async function seededRender(synth: Record<string, unknown>) {
  vi.resetModules();
  const { renderSynthOneShot } = await import("@impower/spark-engine/src/game/modules/audio/utils/renderSynthOneShot");
  const buffer = renderSynthOneShot(structuredClone(synth) as unknown as Synth, SAMPLE_RATE);
  return { sound: buffer.soundBuffer, volume: buffer.volumeBuffer, pitch: buffer.pitchBuffer };
}

export async function expectSameSound(a: Record<string, unknown>, b: Record<string, unknown>) {
  const left = await seededRender(a);
  const right = await seededRender(b);
  expect(Array.from(left.sound)).toEqual(Array.from(right.sound));
  expect(Array.from(left.volume)).toEqual(Array.from(right.volume));
  expect(Array.from(left.pitch)).toEqual(Array.from(right.pitch));
}

export async function roll(
  harness: ReturnType<typeof setup>,
  chosen: SynthFamily,
  seed: number,
) {
  const draws = vi.fn(randomizer(seed));
  await harness.controller.select({ uri, line: 4 });
  const defaults = harness.state()!.target.defaults!;
  const written = await harness.controller.commit((view) => rollChange(chosen, view, draws));
  if (written) expect(harness.state()?.message).toBeUndefined();
  return { written, message: harness.state()?.message, expected: rollSynth(chosen.key, defaults, randomizer(seed)), draws };
}
