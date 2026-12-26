import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { SynthInspector } from "../src/synth/SynthInspector";
import { setField } from "../src/inspector/fieldOperations";
import { switchModulator } from "../src/synth/synthFieldOperations";
import { coin, setup, story, uri } from "./synthFieldHarness";

describe("synth inspector commit queue", () => {
  it("writes a scalar edit and a switch pressed before that edit has landed, in order", async () => {
    const { controller, state, text } = setup();
    await controller.select({ uri, line: 4 });
    const attack = controller.commit(setField("envelope.attack", 0.02, 0.001));
    const vibrato = controller.commit((view) => switchModulator("vibrato", true, view.target.inherited, view.target.fields));
    expect(await attack).toBe(true);
    expect(text()).toBe(story + coin.replace("attack = 0.010", "attack = 0.020"));
    await controller.select({ uri, line: 4 });
    expect(await vibrato).toBe(true);
    expect(text()).toBe(story + coin.replace("attack = 0.010", "attack = 0.020").replace(/\}\n$/, "  vibrato = { on = true }\n}\n"));
    expect(state()?.message).toBeUndefined();
  });

  it("auditions each of two queued edits once", async () => {
    const { controller, start, text } = setup();
    await controller.select({ uri, line: 4 });
    const attack = controller.commit(setField("envelope.attack", 0.02, 0.001));
    const release = controller.commit(setField("envelope.release", 0.09, 0.001));
    expect(await attack).toBe(true);
    await controller.select({ uri, line: 4 });
    expect(await release).toBe(true);
    expect(text()).toBe(story + coin.replace("attack = 0.010", "attack = 0.020").replace("release = 0.080", "release = 0.090"));
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2), { timeout: 15_000 });
  }, 60_000);

  it("writes a queued edit after the synth moves down the script, and drops it when the inspector closes", async () => {
    const moved = setup();
    await moved.controller.select({ uri, line: 4 });
    const attack = moved.controller.commit(setField("envelope.attack", 0.02, 0.001));
    const release = moved.controller.commit(setField("envelope.release", 0.09, 0.001));
    expect(await attack).toBe(true);
    moved.type(moved.text().replace("scene start\n", "// a note\nscene start\n"));
    await moved.controller.select({ uri, line: 5 });
    expect(await release).toBe(true);
    expect(moved.text()).toContain("envelope = { attack = 0.020, release = 0.090 }");

    const closed = setup();
    await closed.controller.select({ uri, line: 4 });
    const first = closed.controller.commit(setField("envelope.attack", 0.02, 0.001));
    const abandoned = closed.controller.commit(setField("envelope.release", 0.09, 0.001));
    expect(await first).toBe(true);
    closed.controller.clear();
    await closed.controller.select({ uri, line: 4 });
    expect(await abandoned).toBe(false);
    expect(closed.text()).toBe(story + coin.replace("attack = 0.010", "attack = 0.020"));
  }, 60_000);

  it("says a queued edit was not written when the edit before it never finishes compiling", async () => {
    const { controller, state, text } = setup();
    await controller.select({ uri, line: 4 });
    const attack = controller.commit(setField("envelope.attack", 0.02, 0.001));
    const release = controller.commit(setField("envelope.release", 0.09, 0.001));
    expect(await attack).toBe(true);
    expect(await release).toBe(false);
    expect(state()?.message).toBe("The previous edit has not finished compiling, so this edit was not written.");
    expect(text()).toBe(story + coin.replace("attack = 0.010", "attack = 0.020"));
  }, 60_000);

  it("writes a queued edit when a source scrub is cancelled while that edit is being planned", async () => {
    let cancelDuringEdit = false;
    const harness = setup(undefined, {
      duringEdit: () => {
        if (cancelDuringEdit) harness.controller.cancelDraft();
      },
    });
    const { controller, text } = harness;
    await controller.select({ uri, line: 4 });
    const attack = controller.commit(setField("envelope.attack", 0.02, 0.001));
    const release = controller.commit(setField("envelope.release", 0.09, 0.001));
    expect(await attack).toBe(true);
    cancelDuringEdit = true;
    await controller.select({ uri, line: 4 });
    expect(await release).toBe(true);
    expect(text()).toContain("envelope = { attack = 0.020, release = 0.090 }");
  }, 60_000);

  it("turns a switch on and off again for two presses made before the first lands", async () => {
    const { controller, state, text } = setup();
    await controller.select({ uri, line: 4 });
    const container = document.createElement("div");
    document.body.append(container);
    act(() => render(h(SynthInspector, { state: state()!, editor: controller, onPlay() {}, onBack() {} }), container));
    const vibrato = container.querySelector<HTMLButtonElement>('[data-synth-group="vibrato"] [role="switch"]')!;
    vibrato.click();
    vibrato.click();
    await vi.waitFor(() => expect(text()).toContain("vibrato = { on = true }"), { timeout: 15_000 });
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(text()).toBe(story + coin), { timeout: 15_000 });
    act(() => render(null, container));
    container.remove();
  }, 60_000);

  it("writes a queued edit soon after the edit before it lands even while that edit's audition waits for audio", async () => {
    const { controller, state, text } = setup(undefined, { activation: new Promise<void>(() => {}) });
    await controller.select({ uri, line: 4 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const attack = controller.commit(setField("envelope.attack", 0.03, 0.001));
      const release = controller.commit(setField("envelope.release", 0.12, 0.001));
      const settled = vi.fn();
      void release.then(settled);
      expect(await attack).toBe(true);
      await controller.select({ uri, line: 4 });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(settled.mock.calls).toEqual([[true]]);
    } finally {
      vi.useRealTimers();
    }
    expect(text()).toContain("envelope = { attack = 0.030, release = 0.120 }");
    expect(state()?.message).not.toBe("The previous edit has not finished compiling, so this edit was not written.");
  }, 60_000);
});
