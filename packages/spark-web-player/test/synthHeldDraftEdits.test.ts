import "preact/compat";
import { h } from "preact";
import renderToString from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { SynthInspector } from "../src/synth/SynthInspector";
import { SynthPreviewController, type SynthPreviewState } from "../src/synth/SynthPreviewController";
import { gateRenders, setup, uri } from "./synthFieldHarness";
import { parentHost } from "./synthHeldDraftHost";

function playDisabled(state: SynthPreviewState, controller: SynthPreviewController) {
  const container = document.createElement("div");
  container.innerHTML = renderToString(h(SynthInspector, { state, editor: controller, onPlay: controller.play, onBack() {} }));
  return [...container.querySelectorAll("button")].find((button) => button.textContent === "Play")!.disabled;
}

describe("a held synth draft across script edits", () => {
  it("stops playing the held draft when a parent script changes during a lookup of the same synth", async () => {
    const { main, controller, played, state, holdLookup, releaseLookup, editPalette } = parentHost();
    const point = { uri: main, line: 1 };
    await controller.select(point);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio?.samples[1]).toBe(440));
    holdLookup();
    const selecting = controller.select(point);
    editPalette();
    expect(playDisabled(state()!, controller)).toBe(true);
    await controller.play();
    expect(played).toHaveLength(0);
    releaseLookup();
    await selecting;
    await controller.select(point);
    await vi.waitFor(() => expect(state()?.draft?.audio?.samples[1]).toBe(880));
    expect(playDisabled(state()!, controller)).toBe(false);
    await controller.play();
    expect(played).toHaveLength(1);
    expect(played[0]![0]).toBeCloseTo(0.02, 5);
    expect(played[0]![1]).toBe(880);
  });

  it("keeps Play disabled until the new version's held values finish rendering, even after the base audio arrives", async () => {
    const { controller, render, state, played, text, type, notice } = setup();
    const gates = gateRenders(render);
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    type(text().replace("  delay = {", "  pitch = { frequency = 880 }\n  delay = {"));
    notice();
    expect(playDisabled(state()!, controller)).toBe(true);
    gates.hold(0.02);
    gates.hold(0.01);
    gates.hold(0.03);
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.03 });
    gates.release(0.02);
    gates.release(0.01);
    await vi.waitFor(() => expect(state()?.audio?.samples[1]).toBe(880));
    expect(state()?.draft?.audio).toBeUndefined();
    expect(playDisabled(state()!, controller)).toBe(true);
    await controller.play();
    expect(played).toHaveLength(0);
    gates.release(0.03);
    await vi.waitFor(() => expect(state()?.draft?.audio?.samples[1]).toBe(880));
    expect(playDisabled(state()!, controller)).toBe(false);
    await controller.play();
    expect(played).toHaveLength(1);
    expect(played[0]![0]).toBeCloseTo(0.03, 5);
    expect(played[0]![1]).toBe(880);
  });
});
