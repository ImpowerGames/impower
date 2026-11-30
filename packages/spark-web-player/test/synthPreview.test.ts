import { describe, expect, it, vi } from "vitest";
import type { RenderSynthResult } from "../src/main/workers/messages/RenderSynthMessage";
import { SynthPreviewController } from "../src/synth/SynthPreviewController";

const point = (line: number) => ({ uri: "file:///main.sd", line });
const target = (line: number, name: string) => ({
  ...point(line),
  name,
  version: 1,
  range: { start: { line, character: 0 }, end: { line: line + 2, character: 3 } },
  synth: { volume: 0.5 },
});
const audio: RenderSynthResult = {
  samples: Float32Array.of(0, 0.25, -0.25, 0),
  sampleRate: 48_000,
  envelope: [0, 1, 1, 0],
  pitch: [440, 440],
};

describe("stopped synth preview", () => {
  it("discards a render that returns after a different caret target has been resolved", async () => {
    let resolveFirst!: (result: RenderSynthResult) => void;
    const firstRender = new Promise<RenderSynthResult>((resolve) => { resolveFirst = resolve; });
    const change = vi.fn();
    const context = vi.fn();
    const controller = new SynthPreviewController({
      lookup: async ({ line }) => line === 1 ? target(line, "bell") : null,
      render: () => firstRender,
      context,
      eligible: () => true,
      change,
    });
    expect(await controller.select(point(1))).toBe(true);
    controller.move(point(5));
    expect(await controller.select(point(5))).toBe(false);
    resolveFirst(audio);
    await firstRender;
    expect(change).toHaveBeenLastCalledWith(null);
    expect(context).not.toHaveBeenCalled();
  });

  it("retires a pending audio activation on mute and permits a fresh audition", async () => {
    let resume!: () => void;
    const pending = new Promise<void>((resolve) => { resume = resolve; });
    const start = vi.fn();
    const stop = vi.fn();
    const context = {
      state: "suspended",
      resume: () => pending,
      createBuffer: () => ({ copyToChannel: vi.fn() }),
      createBufferSource: () => ({ start, stop, connect: () => ({ connect: vi.fn() }), disconnect: vi.fn() }),
      createGain: () => ({ gain: { value: 1 }, disconnect: vi.fn() }),
      destination: {},
    };
    const controller = new SynthPreviewController({
      lookup: async () => target(1, "bell"),
      render: async () => audio,
      context: () => context as unknown as AudioContext,
      eligible: () => true,
      change: vi.fn(),
    });
    await controller.select(point(1));
    const audition = controller.play();
    controller.setAudio(false);
    context.state = "running";
    resume();
    await audition;
    expect(start).not.toHaveBeenCalled();
    controller.setAudio(true);
    await controller.play();
    expect(start).toHaveBeenCalledTimes(1);
    controller.blur();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
