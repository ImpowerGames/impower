import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { addEnvelopePoint, envelopePoints, setEnvelopePoint } from "../src/synth/envelopePointOperations";
import { setField, valueAt } from "../src/synth/synthFieldOperations";
import { SynthInspector } from "../src/synth/SynthInspector";
import { setup, story, uri } from "./synthFieldHarness";

const typewriter = readFileSync(
  resolve(__dirname, "../../spark-engine/test/game/modules/audio/fixtures/story_key.sd"),
  "utf8",
).replace(/\r\n/g, "\n");

const LINE = 3;

describe("queued envelope point edits in the synth inspector", () => {
  for (const [action, expected] of [
    ["Add", (text: string) => text.includes("{ time = 0.046, level = 0.75 }") && text.includes("{ time = 0.029, level = 0.07 }")],
    ["Remove", (text: string) => text.includes("{ time = 0.046, level = 0.75 }") && !text.includes("{ time = 0.011, level = 1 }")],
  ] as const) {
    it(`keeps a typed point value when ${action} is pressed before that edit has landed`, async () => {
      const { controller, state, text } = setup(story + typewriter);
      await controller.select({ uri, line: LINE + 16 });
      const container = document.createElement("div");
      document.body.append(container);
      const show = () => act(() => render(h(SynthInspector, { state: state()!, editor: controller, onPlay() {}, onBack() {} }), container));
      show();
      const level = container.querySelector<HTMLInputElement>('[aria-label="Point 7 level (%)"]')!;
      level.value = "75";
      level.dispatchEvent(new Event("change"));
      const button = action === "Add"
        ? container.querySelector<HTMLButtonElement>(".synth-records-add")!
        : container.querySelector<HTMLButtonElement>('[aria-label="Remove envelope point 2"]')!;
      button.click();
      await vi.waitFor(() => expect(text()).toContain("{ time = 0.046, level = 0.75 }"), { timeout: 15_000 });
      await controller.select({ uri, line: LINE + 16 });
      await vi.waitFor(() => expect(expected(text())).toBe(true), { timeout: 15_000 });
      expect(state()?.message).toBeUndefined();
      act(() => render(null, container));
      container.remove();
    }, 60_000);
  }

  it("removes the two rows pressed, and adds from the typed curve, when the presses come before the edits land", async () => {
    const removing = setup(story + typewriter);
    await removing.controller.select({ uri, line: LINE + 16 });
    const container = document.createElement("div");
    document.body.append(container);
    act(() => render(h(SynthInspector, { state: removing.state()!, editor: removing.controller, onPlay() {}, onBack() {} }), container));
    container.querySelector<HTMLButtonElement>('[aria-label="Remove envelope point 1"]')!.click();
    container.querySelector<HTMLButtonElement>('[aria-label="Remove envelope point 2"]')!.click();
    await vi.waitFor(() => expect(removing.text()).not.toContain("{ time = 0, level = 1 }"), { timeout: 15_000 });
    await removing.controller.select({ uri, line: LINE + 16 });
    await vi.waitFor(() => expect(removing.text()).not.toContain("{ time = 0.011, level = 1 }"), { timeout: 15_000 });
    expect(removing.text()).toContain("{ time = 0.012, level = 0.36 }");
    act(() => render(null, container));

    const adding = setup(story + typewriter);
    await adding.controller.select({ uri, line: LINE + 16 });
    act(() => render(h(SynthInspector, { state: adding.state()!, editor: adding.controller, onPlay() {}, onBack() {} }), container));
    const level = container.querySelector<HTMLInputElement>('[aria-label="Point 4 level (%)"]')!;
    level.value = "50";
    level.dispatchEvent(new Event("change"));
    container.querySelector<HTMLButtonElement>(".synth-records-add")!.click();
    await vi.waitFor(() => expect(adding.text()).toContain("{ time = 0.023, level = 0.500 }"), { timeout: 15_000 });
    await adding.controller.select({ uri, line: LINE + 16 });
    await vi.waitFor(() => expect(adding.text()).toContain("{ time = 0.029, level = 0.2675 }"), { timeout: 15_000 });
    act(() => render(null, container));
    container.remove();
  }, 60_000);

  it("adds from the compiled curve when the script changed outside the inspector before the queued Add ran", async () => {
    const { controller, state, text, type, render } = setup(story + typewriter);
    await controller.select({ uri, line: LINE });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    render.mockImplementation(async (synth: Synth, sampleRate: number) => {
      if (envelopePoints(synth)[4]?.["level"] === 0.2) await held;
      return { samples: Float32Array.of(0, 0), sampleRate, envelope: [0, 1], pitch: [440, 440] };
    });
    const points = envelopePoints(state()!.target.synth);
    const typed = controller.commit(setEnvelopePoint(points, true, 3, "level", 0.5));
    const added = controller.commit((view) =>
      addEnvelopePoint(valueAt(view.synth, "envelope"), envelopePoints(view.synth), true, 5));
    expect(await typed).toBe(true);
    type(text().replace("{ time = 0.035, level = 0.035 },", "{ time = 0.035, level = 0.2 },"));
    await controller.select({ uri, line: LINE });
    expect(state()?.draft?.committed).toBe(true);
    expect(await added).toBe(true);
    release();
    expect(text()).toContain("{ time = 0.029, level = 0.35 }");
  }, 60_000);

  it("follows the pressed record through same-time points and the list's own edits", async () => {
    const run = async (points: string, press: (container: HTMLElement, controller: ReturnType<typeof setup>["controller"]) => Promise<void> | void,
      outside?: (text: string) => string) => {
      const source = story + `define tap as synth with
  envelope = { attack = 0.01, sustain = 0.09, points = { ${points} } }
end
`;
      const harness = setup(source);
      await harness.controller.select({ uri, line: LINE });
      const outcomes: (boolean | undefined)[] = [];
      const commit = harness.controller.commit.bind(harness.controller);
      harness.controller.commit = (change) => {
        const index = outcomes.push(undefined) - 1;
        const result = commit(change);
        void result.then((written) => { outcomes[index] = written; });
        return result;
      };
      const container = document.createElement("div");
      document.body.append(container);
      act(() => render(h(SynthInspector, { state: harness.state()!, editor: harness.controller, onPlay() {}, onBack() {} }), container));
      const attack = harness.controller.commit(setField("envelope.attack", 0.02, 0.001));
      await press(container, harness.controller);
      expect(await attack).toBe(true);
      if (outside) harness.type(outside(harness.text()));
      const until = async (check: () => void) => {
        await vi.waitFor(async () => {
          await harness.controller.select({ uri, line: LINE });
          check();
        }, { timeout: 20_000, interval: 250 });
      };
      return { ...harness, outcomes, until, close: () => { act(() => render(null, container)); container.remove(); } };
    };
    const click = (label: string) => (container: HTMLElement) => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click();

    const sameTime = await run("{ time = 0, level = 1 }, { time = 0.02, level = 0.5 }", click("Remove envelope point 2"),
      (text) => text.replace("{ time = 0.02, level = 0.5 }", "{ time = 0.02, level = 0.8 }, { time = 0.02, level = 0.5 }"));
    await sameTime.until(() => expect(sameTime.text()).not.toContain("{ time = 0.02, level = 0.5 }"));
    expect(sameTime.text()).toContain("{ time = 0, level = 1 }, { time = 0.02, level = 0.8 }");
    sameTime.close();

    const twice = await run("{ time = 0.01, level = 1 }, { time = 0.01, level = 0.5 }, { time = 0.03, level = 0 }", (container) => {
      click("Remove envelope point 1")(container);
      click("Remove envelope point 1")(container);
    });
    await twice.until(() => expect(twice.outcomes).toEqual([true, true, false]));
    expect(twice.text()).not.toContain("{ time = 0.01, level = 1 }");
    expect(twice.text()).toContain("{ time = 0.01, level = 0.5 }");
    twice.close();

    const retimed = await run("{ time = 0, level = 1 }, { time = 0.02, level = 0.5 }", (container) => {
      const time = container.querySelector<HTMLInputElement>('[aria-label="Point 2 time (ms)"]')!;
      time.value = "30";
      time.dispatchEvent(new Event("change"));
      const level = container.querySelector<HTMLInputElement>('[aria-label="Point 2 level (%)"]')!;
      level.value = "75";
      level.dispatchEvent(new Event("change"));
    });
    await retimed.until(() => expect(retimed.text()).toContain("{ time = 0.03, level = 0.75 }"));
    retimed.close();
  }, 120_000);

  it("removes the pressed record when the script gains a point before the queued Remove runs", async () => {
    const source = story + `define tap as synth with
  envelope = { attack = 0.01, sustain = 0.09, points = { { time = 0, level = 1 }, { time = 0.02, level = 0.5 } } }
end
`;
    const { controller, state, text, type } = setup(source);
    await controller.select({ uri, line: LINE });
    const container = document.createElement("div");
    document.body.append(container);
    act(() => render(h(SynthInspector, { state: state()!, editor: controller, onPlay() {}, onBack() {} }), container));
    const attack = controller.commit(setField("envelope.attack", 0.02, 0.001));
    container.querySelector<HTMLButtonElement>('[aria-label="Remove envelope point 2"]')!.click();
    expect(await attack).toBe(true);
    type(text().replace("{ time = 0.02, level = 0.5 }", "{ time = 0.01, level = 0.8 }, { time = 0.02, level = 0.5 }"));
    await controller.select({ uri, line: LINE });
    await vi.waitFor(() => expect(text()).not.toContain("{ time = 0.02, level = 0.5 }"), { timeout: 15_000 });
    expect(text()).toContain("{ time = 0, level = 1 }, { time = 0.01, level = 0.8 }");
    act(() => render(null, container));
    container.remove();
  }, 60_000);
});
