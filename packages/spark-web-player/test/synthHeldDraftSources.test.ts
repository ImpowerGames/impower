import { describe, expect, it, vi } from "vitest";
import { SynthPreviewController, type SynthPreviewState } from "../src/synth/SynthPreviewController";
import { setField } from "../src/synth/synthFieldOperations";
import { parentHost, point } from "./synthHeldDraftHost";

describe("a synth draft whose sources are removed or reopened", () => {
  it("does not play a held draft's inherited audio after its parent script is removed", async () => {
    const { controller, shown, played, deleteParent } = parentHost();
    await controller.select(point);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(shown()?.draft?.audio?.samples[1]).toBe(440));
    await controller.play();
    expect(played).toHaveLength(1);
    deleteParent();
    await controller.play();
    expect(played).toHaveLength(1);
    expect(shown()?.draft?.stale).toBe(true);
  });

  it("plays the newly looked-up synth after a committed draft's script is reopened at a lower version", async () => {
    const uri = "file:///main.sd";
    const at = { uri, line: 1 };
    let version = 5;
    let generation = 0;
    let shown: SynthPreviewState | null = null;
    const played: number[] = [];
    const context = {
      state: "running",
      sampleRate: 48_000,
      createBuffer: () => ({ copyToChannel: (samples: Float32Array) => played.push(samples[0]!) }),
      createBufferSource: () => ({ start() {}, stop() {}, connect: () => ({ connect() {} }), disconnect() {} }),
      createGain: () => ({ gain: { value: 1 }, disconnect() {} }),
      destination: {},
    };
    const controller: SynthPreviewController = new SynthPreviewController({
      lookup: async () => ({
        uri,
        version,
        name: "coin",
        declarationId: 1,
        range: { start: { line: 0, character: 0 }, end: { line: 2, character: 3 } },
        scripts: { [uri]: version },
        synth: { pitch: { frequency: generation ? 880 : 440 }, envelope: { attack: 0.01 } },
      }),
      sourceVersion: () => version,
      sourceGeneration: () => generation,
      eligible: () => true,
      change: (state) => { shown = state; },
      context: () => context as unknown as AudioContext,
      render: async (synth, sampleRate) => ({
        samples: Float32Array.of(synth.pitch.frequency),
        sampleRate,
        envelope: [0, 1],
        pitch: [440, 880],
      }),
      edit: async () => ({
        edits: [{
          range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } },
          newText: "  envelope = { attack = 0.02 }",
        }],
      }),
      apply: async () => {
        version = 6;
        controller.invalidate(uri, [{ text: "  envelope = { attack = 0.02 }" }], version);
        return { applied: true, version };
      },
    });
    const state = () => shown;
    await controller.select(at);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await controller.play();
    expect(played).toEqual([]);
    generation += 1;
    version = 1;
    await controller.select(at);
    await vi.waitFor(() => expect(state()?.audio?.samples[0]).toBe(880));
    expect(state()?.target.version).toBe(1);
    await controller.play();
    expect(played).toEqual([880]);
  });
});
