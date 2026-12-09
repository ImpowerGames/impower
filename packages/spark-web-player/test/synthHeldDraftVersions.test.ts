import { describe, expect, it, vi } from "vitest";
import { SynthPreviewController, type SynthPreviewState } from "../src/synth/SynthPreviewController";

const main = "file:///main.sd";
const palette = "file:///palette.sd";
const point = { uri: main, line: 1 };

function gate() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  return { pending, release };
}

function setup() {
  let paletteVersion = 1;
  let pendingLookup: Promise<void> | undefined;
  let pendingResume: Promise<void> | undefined;
  let shown: SynthPreviewState | null = null;
  const played: number[][] = [];
  const resume = vi.fn(async () => {
    await pendingResume;
    context.state = "running";
  });
  const context = {
    state: "running",
    sampleRate: 48_000,
    resume,
    createBuffer: () => ({ copyToChannel: (samples: Float32Array) => played.push([...samples]) }),
    createBufferSource: () => ({ start() {}, stop() {}, connect: () => ({ connect() {} }), disconnect() {} }),
    createGain: () => ({ gain: { value: 1 }, disconnect() {} }),
    destination: {},
  };
  const controller = new SynthPreviewController({
    lookup: async () => {
      const version = paletteVersion;
      await pendingLookup;
      return {
        uri: main,
        name: "coin",
        parent: "plink",
        version: 1,
        declarationId: 1,
        projectRevision: version,
        range: { start: { line: 0, character: 0 }, end: { line: 2, character: 3 } },
        scripts: { [main]: 1, [palette]: version },
        synth: { pitch: { frequency: 440 * version }, envelope: { attack: 0.01 } },
      };
    },
    sourceVersion: (uri) => uri === palette ? paletteVersion : 1,
    render: async (synth, sampleRate) => ({
      samples: Float32Array.of(synth.envelope.attack, synth.pitch.frequency),
      sampleRate,
      envelope: [0, 1],
      pitch: [440, 880],
    }),
    eligible: () => true,
    context: () => context as unknown as AudioContext,
    change: (state) => { shown = state; },
  });
  return {
    controller,
    shown: () => shown,
    played,
    resume,
    holdLookup() {
      const lookup = gate();
      pendingLookup = lookup.pending;
      return () => { pendingLookup = undefined; lookup.release(); };
    },
    holdResume() {
      const activation = gate();
      context.state = "suspended";
      pendingResume = activation.pending;
      return activation.release;
    },
    editParent() {
      ++paletteVersion;
      controller.invalidate(palette, [{ text: "pitch = { frequency = 880 }" }], paletteVersion);
    },
  };
}

describe("held draft playback during a parent edit", () => {
  it("rejects an already requested Play when audio activation completes after the edit", async () => {
    const { controller, shown, played, holdLookup, holdResume, resume, editParent } = setup();
    await controller.select(point);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(shown()?.draft?.audio?.samples[1]).toBe(440));
    const resumeAudio = holdResume();
    const playing = controller.play();
    await vi.waitFor(() => expect(resume).toHaveBeenCalledOnce());
    const releaseLookup = holdLookup();
    const selecting = controller.select(point);
    editParent();
    expect(shown()?.draft?.stale).toBe(true);
    resumeAudio();
    await playing;
    const afterEdit = [...played];
    releaseLookup();
    await selecting;
    expect(afterEdit).toEqual([]);
  });

  it.each([true, false])("keeps stale playback blocked with input before lookup reply = %s", async (inputBeforeReply) => {
    const { controller, shown, played, holdLookup, editParent } = setup();
    await controller.select(point);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(shown()?.draft?.audio?.samples[1]).toBe(440));
    const releaseLookup = holdLookup();
    const selecting = controller.select(point);
    editParent();
    expect(shown()?.draft?.stale).toBe(true);
    if (inputBeforeReply) controller.draftValues({ "envelope.attack": 0.03 });
    releaseLookup();
    await selecting;
    if (!inputBeforeReply) controller.draftValues({ "envelope.attack": 0.03 });
    await controller.play();
    expect(played).toEqual([]);
    expect(shown()?.draft?.stale).toBe(true);
    await controller.select(point);
    await vi.waitFor(() => expect(shown()?.draft?.audio?.samples[1]).toBe(880));
    await controller.play();
    expect(played).toHaveLength(1);
    expect(played[0]![0]).toBeCloseTo(0.03, 5);
    expect(played[0]![1]).toBe(880);
  });
});
