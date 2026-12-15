import { vi } from "vitest";
import { SynthPreviewController, type SynthPreviewState } from "../src/synth/SynthPreviewController";

export const main = "file:///main.sd";
export const palette = "file:///palette.sd";
export const point = { uri: main, line: 1 };

function gate() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  return { pending, release };
}

export function parentHost({ versionAt = "reply" as "request" | "reply" } = {}) {
  let paletteVersion: number | undefined = 1;
  let pendingLookup: Promise<void> | undefined;
  let releaseLast: () => void = () => {};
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
      const requested = paletteVersion;
      await pendingLookup;
      const version = (versionAt === "request" ? requested : paletteVersion) ?? 0;
      return {
        uri: main,
        version: 1,
        name: "coin",
        parent: "plink",
        declarationId: 1,
        range: { start: { line: 0, character: 0 }, end: { line: 2, character: 3 } },
        projectRevision: version,
        scripts: { [main]: 1, [palette]: version },
        synth: { pitch: { frequency: 440 * version }, envelope: { attack: 0.01 } },
      };
    },
    eligible: () => true,
    sourceVersion: (script) => (script === palette ? paletteVersion : 1),
    render: async (synth, sampleRate) => ({
      samples: Float32Array.of(synth.envelope.attack, synth.pitch.frequency),
      sampleRate,
      envelope: [0, 1],
      pitch: [440, 880],
    }),
    context: () => context as unknown as AudioContext,
    change: (next) => { shown = next; },
  });
  const editParent = () => {
    paletteVersion = (paletteVersion ?? 0) + 1;
    controller.invalidate(palette, [{ text: "  pitch = { frequency = 880 }" }], paletteVersion);
  };
  return {
    main,
    controller,
    played,
    resume,
    state: () => shown,
    shown: () => shown,
    holdLookup() {
      const lookup = gate();
      pendingLookup = lookup.pending;
      releaseLast = () => { pendingLookup = undefined; lookup.release(); };
      return releaseLast;
    },
    releaseLookup: () => releaseLast(),
    holdResume() {
      const activation = gate();
      context.state = "suspended";
      pendingResume = activation.pending;
      return activation.release;
    },
    editParent,
    editPalette: editParent,
    deleteParent() {
      paletteVersion = undefined;
      controller.remove(palette);
    },
  };
}
