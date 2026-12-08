import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import {
  addEnvelopePoint,
  envelopePoints,
  nextEnvelopePoint,
  removeEnvelopePoint,
  setEnvelopePoint,
} from "../src/synth/envelopePointOperations";
import { recordAt } from "../src/synth/fieldSources";
import { setField, valueAt } from "../src/synth/synthFieldOperations";
import { SynthInspector, type SynthEditor } from "../src/synth/SynthInspector";
import { positionAfter } from "../src/synth/SynthPreviewController";
import { setup, story, uri } from "./synthFieldHarness";

const typewriter = readFileSync(
  resolve(__dirname, "../../spark-engine/test/game/modules/audio/fixtures/story_key.sd"),
  "utf8",
).replace(/\r\n/g, "\n");

const SAMPLE_RATE = 48_000;
const LINE = 3;

async function seededRender(synth: Record<string, unknown>) {
  vi.resetModules();
  const { renderSynthOneShot } = await import("@impower/spark-engine/src/game/modules/audio/utils/renderSynthOneShot");
  const buffer = renderSynthOneShot(structuredClone(synth) as unknown as Synth, SAMPLE_RATE);
  return { sound: buffer.soundBuffer, volume: buffer.volumeBuffer };
}

const largestDifference = (a: Float32Array, b: Float32Array) => {
  expect(a.length).toBe(b.length);
  let largest = 0;
  for (let i = 0; i < a.length; i++) largest = Math.max(largest, Math.abs(a[i]! - b[i]!));
  return largest;
};

const local = (state: ReturnType<ReturnType<typeof setup>["state"]>) => state?.target.fields?.["envelope.points"] != null;

describe("envelope points in the synth inspector", () => {
  it("writes Typewriter's point 7 as 48.125 ms and 52.5% and compiles to the sound the inspector shows", async () => {
    const { controller, applied, start, state, text } = setup(story + typewriter);
    await controller.select({ uri, line: LINE });
    let points = envelopePoints(state()!.target.synth);
    expect(points).toHaveLength(10);
    expect(points[6]).toEqual({ time: 0.046, level: 0.91 });

    expect(await controller.commit(setEnvelopePoint(points, local(state()), 6, "time", 0.048125))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await controller.select({ uri, line: LINE });
    points = envelopePoints(state()!.target.synth);
    expect(await controller.commit(setEnvelopePoint(points, local(state()), 6, "level", 0.525))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(applied.map(({ edits }) => edits.length)).toEqual([1, 1]);
    expect(text()).toBe(story + typewriter.replace("{ time = 0.046, level = 0.91 }", "{ time = 0.048125, level = 0.525 }"));

    const shown = state()!.draft!.synth;
    await controller.select({ uri, line: LINE });
    const compiled = state()!.target.synth!;
    expect(envelopePoints(compiled)[6]).toEqual({ time: 0.048125, level: 0.525 });
    const inspector = await seededRender(shown);
    const script = await seededRender(compiled);
    expect(largestDifference(inspector.sound, script.sound)).toBe(0);
    expect(largestDifference(inspector.volume, script.volume)).toBe(0);
  });

  it("adds a point between two existing points without changing the curve", async () => {
    const { controller, state, text } = setup(story + typewriter);
    await controller.select({ uri, line: LINE });
    const before = state()!.target.synth!;
    const points = envelopePoints(before);
    expect(nextEnvelopePoint(before["envelope"], points, 5)).toEqual({ index: 4, point: { time: 0.029, level: 0.07 } });

    expect(await controller.commit(addEnvelopePoint(before["envelope"], points, true, 5))).toBe(true);
    expect(text()).toContain("      { time = 0.023, level = 0.105 },\n      { time = 0.029, level = 0.07 },\n      { time = 0.035, level = 0.035 },");
    await controller.select({ uri, line: LINE });
    const after = state()!.target.synth!;
    expect(envelopePoints(after)).toHaveLength(11);
    const was = await seededRender(before);
    const now = await seededRender(after);
    expect(largestDifference(was.volume, now.volume)).toBeLessThan(1e-6);
    expect(largestDifference(was.sound, now.sound)).toBeLessThan(1e-6);
  });

  it("removes a point, then the last local override, and adds a first point again", async () => {
    const source = story + `define tap as synth with
  envelope = {
    attack = 0.002,
    points = { { time = 0, level = 1 }, { time = 0.02, level = 0.5 } }
  }
end
`;
    const { controller, state, text } = setup(source);
    await controller.select({ uri, line: LINE });
    expect(await controller.commit(removeEnvelopePoint(envelopePoints(state()!.target.synth), true, 0))).toBe(true);
    expect(text()).toContain("points = { { time = 0.02, level = 0.5 } }");
    await controller.select({ uri, line: LINE });
    expect(await controller.commit(removeEnvelopePoint(envelopePoints(state()!.target.synth), local(state()), 0))).toBe(true);
    expect(text()).toBe(story + "define tap as synth with\n  envelope = {\n    attack = 0.002,\n  }\nend\n");
    await controller.select({ uri, line: LINE });
    expect(local(state())).toBe(false);
    expect(envelopePoints(state()!.target.synth)).toEqual([]);

    const synth = state()!.target.synth!;
    expect(await controller.commit(addEnvelopePoint(synth["envelope"], [], false, 5))).toBe(true);
    expect(text()).toBe(story + "define tap as synth with\n  envelope = {\n    attack = 0.002,\n    points = { { time = 0, level = 1 } },\n  }\nend\n");
  });

  it("copies inherited points into a local override and removing it exposes them again", async () => {
    const source = story + `define base as synth with
  envelope = { points = { { time = 0, level = 1 }, { time = 0.01, level = 0.5 } } }
end
define child as base with
  volume = 0.4
end
`;
    const { controller, state, text } = setup(source);
    await controller.select({ uri, line: 6 });
    expect(local(state())).toBe(false);
    const inherited = envelopePoints(state()!.target.synth);
    expect(inherited).toHaveLength(2);
    expect(await controller.commit(setEnvelopePoint(inherited, false, 1, "level", 0.25))).toBe(true);
    expect(text()).toContain("define child as base with\n  volume = 0.4\n  envelope = { points = { { time = 0, level = 1 }, { time = 0.01, level = 0.25 } } }\nend");
    await controller.select({ uri, line: 6 });
    expect(local(state())).toBe(true);
    const change = removeEnvelopePoint(envelopePoints(state()!.target.synth), true, 0);
    expect(await controller.commit(change)).toBe(true);
    await controller.select({ uri, line: 6 });
    expect(await controller.commit(removeEnvelopePoint(envelopePoints(state()!.target.synth), true, 0))).toBe(true);
    await controller.select({ uri, line: 6 });
    expect(text()).toBe(source);
    expect(envelopePoints(state()!.target.synth)).toEqual(inherited);
  });

  it("keeps an inherited point's other fields, whatever their key, when the child copies the points", async () => {
    const source = story + `define base as synth with
  envelope = { points = { { time = 0, level = 1, ["label-text"] = "attack", shape = { curve = { 1, 2 } } } } }
end
define child as base with
  volume = 0.4
end
`;
    const { controller, state, text } = setup(source);
    await controller.select({ uri, line: 6 });
    const inherited = envelopePoints(state()!.target.synth);
    expect(await controller.commit(setEnvelopePoint(inherited, false, 0, "level", 0.5))).toBe(true);
    expect(text()).toContain('  envelope = { points = { { time = 0, level = 0.5, ["label-text"] = "attack", shape = { curve = { 1, 2 } } } } }\nend\n');
    await controller.select({ uri, line: 6 });
    expect(state()?.target.diagnostic).toBeUndefined();
    expect(envelopePoints(state()!.target.synth)).toEqual([{ time: 0, level: 0.5, "label-text": "attack", shape: { curve: [1, 2] } }]);
  });

  it("copies an inherited point's quoted key and unbounded number so the child compiles to the same fields", async () => {
    const source = story + `define base as synth with
  envelope = { points = { { time = 0, level = 1, ['say"hi'] = "x", ["a\\\\b"] = "y", marker = 1e309 } } }
end
define child as base with
  volume = 0.4
end
`;
    const { controller, state, text } = setup(source);
    await controller.select({ uri, line: 3 });
    const parent = { time: 0, level: 1, 'say"hi': "x", "a\\b": "y", marker: Infinity };
    expect(envelopePoints(state()!.target.synth)).toEqual([parent]);
    await controller.select({ uri, line: 6 });
    expect(await controller.commit(setEnvelopePoint(envelopePoints(state()!.target.synth), false, 0, "level", 0.5))).toBe(true);
    expect(text()).toContain('  envelope = { points = { { time = 0, level = 0.5, ["say\\"hi"] = "x", ["a\\\\b"] = "y", marker = math.huge } } }\nend\n');
    await controller.select({ uri, line: 6 });
    expect(state()?.target.diagnostic).toBeUndefined();
    expect(envelopePoints(state()!.target.synth)).toEqual([{ ...parent, level: 0.5 }]);
  });

  it("copies an inherited point's untouched numbers exactly when the child edits another field", async () => {
    const source = story + `define base as synth with
  envelope = { points = { { time = 0.0451234567891234, level = 1 } } }
end
define child as base with
  volume = 0.4
end
`;
    const { controller, state, text } = setup(source);
    await controller.select({ uri, line: 6 });
    expect(await controller.commit(setEnvelopePoint(envelopePoints(state()!.target.synth), false, 0, "level", 0.525))).toBe(true);
    expect(text()).toContain("  envelope = { points = { { time = 0.0451234567891234, level = 0.525 } } }\nend\n");
  });

  it("leaves the compiled points alone when a source drag is cancelled after an edit that has not recompiled", async () => {
    const { controller, state } = setup(story + typewriter);
    await controller.select({ uri, line: LINE });
    const points = envelopePoints(state()!.target.synth);
    expect(await controller.commit(setEnvelopePoint(points, true, 5, "level", 0.5))).toBe(true);
    controller.draftField({ uri, line: LINE + 16, path: "envelope.points.6.level", value: 0.2 });
    await vi.waitFor(() => expect(envelopePoints(state()!.draft!.synth)[6]?.["level"]).toBe(0.2));
    controller.draftField({ uri, line: LINE + 16, path: "envelope.points.6.level", value: null });
    expect(envelopePoints(state()!.target.synth)[6]).toEqual({ time: 0.046, level: 0.91 });
    expect(points[6]).toEqual({ time: 0.046, level: 0.91 });
  });

  it("adds a point on a flat curve at exactly the curve's level", async () => {
    const level = 0.12345649;
    const envelope = { offset: 0, attack: 0.01, decay: 0, sustain: 0.09, release: 0 };
    const flat = [{ time: 0, level }, { time: 0.1, level }];
    const { point, index } = nextEnvelopePoint(envelope, flat, 5);
    expect(point).toEqual({ time: 0.05, level });
    const { controller, state } = setup(story + "define tap as synth with\nend\n");
    await controller.select({ uri, line: LINE });
    const base = state()!.target.synth! as Record<string, Record<string, unknown>>;
    const synth = (points: unknown[]) => ({ ...base, envelope: { ...base["envelope"], ...envelope, level: 1, points } });
    const was = await seededRender(synth(flat));
    const now = await seededRender(synth([...flat.slice(0, index), point, ...flat.slice(index)]));
    expect(largestDifference(was.volume, now.volume)).toBe(0);
  });

  it("moves focus to a control the author can use after removing a point next to a calculated time", async () => {
    const source = story + `define tap as synth with
  envelope = { points = { { time = 0.01 * 2, level = 1 }, { time = 0.1, level = 0 } } }
end
`;
    const { controller, state } = setup(source);
    await controller.select({ uri, line: LINE });
    const container = document.createElement("div");
    document.body.append(container);
    const show = () => act(() => render(h(SynthInspector, { state: state()!, editor: controller, onPlay() {}, onBack() {} }), container));
    show();
    const remove = container.querySelector<HTMLButtonElement>('[aria-label="Remove envelope point 2"]')!;
    remove.focus();
    await act(async () => {
      remove.click();
      await vi.waitFor(() => expect(state()?.draft).toBeDefined(), { timeout: 15_000 });
    });
    show();
    await vi.waitFor(() => {
      show();
      expect(container.querySelectorAll("[data-record-row]")).toHaveLength(1);
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Point 1 level (%)");
    }, { timeout: 15_000 });
    act(() => render(null, container));
    container.remove();
  }, 60_000);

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

  it("moves the caret's line with an edit above it so the same record stays highlighted", async () => {
    const { controller, state } = setup(story + typewriter);
    await controller.select({ uri, line: LINE + 16 });
    expect(state()?.line).toBe(LINE + 16);
    const above = { line: LINE + 14, character: 0 };
    controller.invalidate(uri, [{ range: { start: above, end: above }, text: "      { time = 0.029, level = 0.07 },\n" }], 2);
    expect(state()?.line).toBe(LINE + 17);
    expect(controller.selection).toEqual({ uri, line: LINE + 17 });
    const removed = { start: { line: LINE + 13, character: 0 }, end: { line: LINE + 15, character: 0 } };
    controller.invalidate(uri, [{ range: removed, text: "" }], 3);
    expect(state()?.line).toBe(LINE + 15);
  });

  it("leaves the script and audio alone for a cancelled source drag and a stale document", async () => {
    const { controller, applied, start, state, type, text } = setup(story + typewriter);
    await controller.select({ uri, line: LINE });
    controller.draftField({ uri, line: LINE + 16, path: "envelope.points.6.level", value: 0.5 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    expect(envelopePoints(state()!.draft!.synth)[6]).toEqual({ time: 0.046, level: 0.5 });
    controller.draftField({ uri, line: LINE + 16, path: "envelope.points.6.level", value: null });
    expect(state()?.draft).toBeUndefined();

    const points = envelopePoints(state()!.target.synth);
    type(text().replace("A coin.", "A key."));
    expect(await controller.commit(setEnvelopePoint(points, true, 6, "level", 0.5))).toBe(false);
    expect(state()?.message).toBe("The script changed before the edit could be applied.");
    expect(applied).toHaveLength(0);
    expect(start).not.toHaveBeenCalled();
  });

  it("lists every point as a numbered row, follows the caret and refuses invalid input at its field", async () => {
    const { controller, state } = setup(story + typewriter);
    await controller.select({ uri, line: LINE + 16 });
    const commit = vi.fn<SynthEditor["commit"]>(async () => true);
    const editor: SynthEditor = { beginGesture() {}, draftValues() {}, cancelDraft() {}, commit, restorable: () => undefined };
    const container = document.createElement("div");
    document.body.append(container);
    act(() => render(h(SynthInspector, { state: state()!, editor, onPlay() {}, onBack() {} }), container));
    const list = container.querySelector('[data-records="synth-envelope-points"]')!;
    expect(list.querySelector(".synth-records-toggle")?.textContent).toBe("Envelope points(10)");
    const rows = [...list.querySelectorAll<HTMLElement>("[data-record-row]")];
    expect(rows.map((row) => [...row.querySelectorAll("input")].map((input) => input.value))).toEqual([
      ["0", "100"], ["11", "100"], ["12", "36"], ["23", "10.5"], ["35", "3.5"],
      ["45", "3.5"], ["46", "91"], ["55", "91"], ["58", "17"], ["69", "0"],
    ]);
    expect(rows.map((row) => row.hasAttribute("data-active"))).toEqual(rows.map((_, index) => index === 6));
    const level = rows[6]!.querySelector<HTMLInputElement>('[data-record-field="level"]')!;
    expect(level.getAttribute("aria-label")).toBe("Point 7 level (%)");
    expect(rows[6]!.querySelector(".synth-record-remove")?.getAttribute("aria-label")).toBe("Remove envelope point 7");

    for (const typed of ["abc", "150", "-1"]) {
      act(() => {
        level.value = typed;
        level.dispatchEvent(new Event("change"));
      });
      expect(level.value).toBe("91");
    }
    expect(commit).not.toHaveBeenCalled();
    expect(level.value).toBe("91");
    expect(rows[6]!.querySelector(".synth-record-note")?.textContent).toBe("Enter a level between 0 and 100 %.");

    level.value = "52.5";
    level.dispatchEvent(new Event("change"));
    expect(commit).toHaveBeenCalledTimes(1);
    const made = commit.mock.calls[0]![0];
    const target = state()!.target;
    expect(typeof made === "function" ? made({ synth: target.synth!, target }) : made).toMatchObject({
      operations: [{ kind: "set", path: ["envelope", "points", "6", "level"], value: 0.525 }],
    });
    act(() => render(null, container));
    container.remove();
  });

  it("highlights the record under the caret's column when records share a line", async () => {
    const inline = story + `define tap as synth with
  envelope = { points = { { time = 0.045, level = 0.035 }, { time = 0.046, level = 0.91 } } }
end
`;
    const { controller, state } = setup(inline);
    const line = LINE + 1;
    const second = inline.split("\n")[line]!.indexOf("0.046");
    await controller.select({ uri, line, character: second });
    const fields = state()!.target.fields;
    expect(recordAt(fields, "envelope.points", line, second)).toBe(1);
    expect(recordAt(fields, "envelope.points", line, inline.split("\n")[line]!.indexOf("0.045"))).toBe(0);
    expect(recordAt(fields, "envelope.points", line, 2)).toBeUndefined();
    expect(recordAt(fields, "envelope.points", line)).toBe(0);
    expect(state()).toMatchObject({ line, character: second });
    const container = document.createElement("div");
    document.body.append(container);
    const activeRow = () => {
      act(() => render(h(SynthInspector, { state: state()!, onPlay() {}, onBack() {} }), container));
      return container.querySelector("[data-record-row][data-active]")?.getAttribute("data-record-row");
    };
    expect(activeRow()).toBe("1");
    await controller.select({ uri, line, character: inline.split("\n")[line]!.indexOf("0.045") });
    expect(activeRow()).toBe("0");
    await controller.select({ uri, line, character: second });
    expect(activeRow()).toBe("1");
    act(() => render(null, container));
    container.remove();

    const at ={ line, character: inline.split("\n")[line]!.indexOf("{ time = 0.045") };
    controller.invalidate(uri, [{ range: { start: at, end: at }, text: "{ time = 0.02, level = 0.1 }, " }], 2);
    expect(state()).toMatchObject({ line, character: second + "{ time = 0.02, level = 0.1 }, ".length });
    expect(positionAfter({ line: 4, character: 9 }, [{ range: { start: { line: 4, character: 2 }, end: { line: 4, character: 2 } }, text: "a\nbc" }]))
      .toEqual({ line: 5, character: 9 });
  });

  it("highlights no row while the caret is on a field after the points list on the same line", async () => {
    const inline = story + `define tap as synth with
  envelope = { points = { { time = 0.045, level = 0.035 }, { time = 0.046, level = 0.91 } }, attack = 0.01 }
end
`;
    const { controller, state } = setup(inline);
    const line = LINE + 1;
    const text = inline.split("\n")[line]!;
    await controller.select({ uri, line, character: text.indexOf("0.01 }") });
    expect(recordAt(state()!.target.fields, "envelope.points", line, text.indexOf("0.01 }"))).toBeUndefined();
    expect(recordAt(state()!.target.fields, "envelope.points", line, text.indexOf("} }, attack"))).toBe(1);
    const container = document.createElement("div");
    document.body.append(container);
    act(() => render(h(SynthInspector, { state: state()!, onPlay() {}, onBack() {} }), container));
    expect(container.querySelector("[data-record-row][data-active]")).toBeNull();
    act(() => render(null, container));
    container.remove();
  });

  it("adds a point at the level the engine plays, clamping authored levels outside 0 to 1", () => {
    const envelope = { offset: 0, attack: 0.01, decay: 0, sustain: 0.09, release: 0 };
    expect(nextEnvelopePoint(envelope, [{ time: 0, level: 2 }, { time: 0.1, level: 0 }], 5))
      .toEqual({ index: 1, point: { time: 0.05, level: 0.5 } });
    expect(nextEnvelopePoint(envelope, [{ time: -0.02, level: -1 }, { time: 0.1, level: 1 }], 5))
      .toEqual({ index: 1, point: { time: 0.05, level: 0.5 } });
  });

  it("keeps the list collapsed while the caret stays on a record and opens it for the next record", async () => {
    const { controller, state } = setup(story + typewriter);
    await controller.select({ uri, line: LINE + 16 });
    const container = document.createElement("div");
    document.body.append(container);
    const show = () => act(() => render(h(SynthInspector, { state: state()!, onPlay() {}, onBack() {} }), container));
    show();
    const toggle = () => container.querySelector<HTMLButtonElement>(".synth-records-toggle")!;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    act(() => toggle().click());
    show();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".synth-records-table")?.hasAttribute("hidden")).toBe(true);

    await controller.select({ uri, line: LINE + 17 });
    show();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("[data-record-row][data-active]")?.getAttribute("data-record-row")).toBe("7");
    act(() => render(null, container));
    container.remove();
  });

  it("names a misspelled point property and lists the points again once it is fixed", async () => {
    const { controller, state, type, text } = setup(story + typewriter);
    await controller.select({ uri, line: LINE + 16 });
    const valid = text();
    for (const wrong of ["volume = 0.91", "lelevel = 0.91"]) {
      type(valid.replace("{ time = 0.046, level = 0.91 }", `{ time = 0.046, ${wrong} }`));
      await controller.select({ uri, line: LINE + 16 });
      expect(state()?.target.synth).toBeUndefined();
      expect(state()?.target.diagnostic).toBe("envelope.points[7].level expects a finite number.");
      expect(state()?.message).toBe("envelope.points[7].level expects a finite number.");
    }
    type(valid);
    await controller.select({ uri, line: LINE + 16 });
    expect(state()?.target.diagnostic).toBeUndefined();
    expect(envelopePoints(state()!.target.synth)).toHaveLength(10);
  });
});
