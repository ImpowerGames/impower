import { describe, expect, it } from "vitest";
import { applyBuiltinDefaults } from "@impower/sparkdown/src/compiler/utils/applyBuiltinDefaults";
import { preludeContext } from "../../../harness/compilePrelude";
import type { Synth } from "../../../../src/game/modules/audio/types/Synth";
import { renderSynthOneShot } from "../../../../src/game/modules/audio/utils/renderSynthOneShot";

const RATE = 48_000;

const resolve = (synth: Record<string, any>): Synth => {
  const context: any = {
    system: {},
    config: { interpreter: { directives: {} } },
    character: {},
    synth: { ...(preludeContext()["synth"] as Record<string, any>), probe: { $type: "synth", $name: "probe", ...synth } },
  };
  applyBuiltinDefaults(context);
  return context.synth.probe;
};

const envelope = { offset: 0, attack: 0.001, decay: 0.016, sustain: 0.027, release: 0.029, level: 0.68 };

const render = (synth: Synth) => Array.from(renderSynthOneShot(synth, RATE).soundBuffer);

const renderAroundOther = (synth: Synth) => {
  const first = render(synth);
  render(resolve({ shape: "whitenoise", envelope: { ...envelope, sustain: 0.3 }, pitch: { frequency: 3000 } }));
  const again = render(synth);
  return { first, again };
};

describe("a noise synth renders the same samples every time", () => {
  it.each(["whitenoise", "pinknoise", "brownnoise"] as const)("%s as the main shape", (shape) => {
    const { first, again } = renderAroundOther(resolve({ shape, envelope, pitch: { frequency: 6475 } }));
    expect(first.some((sample) => Math.abs(sample) > 0.05)).toBe(true);
    expect(again).toEqual(first);
  });

  it("noise harmonics above the fundamental", () => {
    const synth = resolve({
      shape: "whitenoise",
      envelope,
      pitch: { frequency: 2000 },
      harmonics: { on: true, count: 3, count_ramp: 0, falloff: 0.5, falloff_ramp: 0 },
    });
    const { first, again } = renderAroundOther(synth);
    expect(again).toEqual(first);
  });

  it("a noise vibrato over a tonal shape", () => {
    const synth = resolve({
      shape: "triangle",
      envelope,
      pitch: { frequency: 660 },
      vibrato: { on: true, shape: "whitenoise", rate: 40, rate_ramp: 0, strength: 0.5, strength_ramp: 0 },
    });
    const { first, again } = renderAroundOther(synth);
    expect(again).toEqual(first);
  });
});
