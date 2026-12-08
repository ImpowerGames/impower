import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { SynthInspector } from "../src/synth/SynthInspector";
import { effectChain, moveEffect, resetField, setField, switchModulator } from "../src/synth/synthFieldOperations";
import { coin, setup, story, uri } from "./synthFieldHarness";

describe("synth field editing", () => {
  it("drags Attack through three values silently, then writes one edit and auditions once", async () => {
    const { controller, applied, start, stop, state, text } = setup();
    await controller.select({ uri, line: 4 });
    expect(state()?.target.fields?.["envelope.attack"]).toMatchObject({ kind: "literal", value: 0.01 });
    for (const attack of [0.011, 0.012, 0.013]) controller.draftValues({ "envelope.attack": attack });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    expect((state()?.draft?.synth["envelope"] as Synth["envelope"]).attack).toBe(0.013);
    expect(applied).toHaveLength(0);
    expect(start).not.toHaveBeenCalled();

    expect(await controller.commit(setField("envelope.attack", 0.013, 0.001))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(applied).toHaveLength(1);
    expect(applied[0]!.edits).toHaveLength(1);
    expect(text()).toBe(story + coin.replace("attack = 0.010", "attack = 0.013"));
    expect(stop).not.toHaveBeenCalled();

    await controller.select({ uri, line: 4 });
    expect(state()?.target).toMatchObject({ version: 2, synth: { envelope: { attack: 0.013 } } });
    await vi.waitFor(() => expect(state()?.draft).toBeUndefined());
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("writes and plays nothing for a cancelled, unchanged, changed or deleted target", async () => {
    const { controller, applied, start, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.02 });
    controller.cancelDraft();
    expect(state()?.draft).toBeUndefined();
    expect(await controller.commit(setField("envelope.attack", 0.01, 0.001))).toBe(false);
    expect(applied).toHaveLength(0);

    type(text().replace("A coin.", "A shiny coin."));
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(false);
    expect(state()?.message).toBe("The script changed before the edit could be applied.");

    await controller.select({ uri, line: 4 });
    type(story);
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(false);
    expect(applied).toHaveLength(0);
    expect(start).not.toHaveBeenCalled();
  });

  it("refuses a calculated value and identifies its line", async () => {
    const { controller, applied, state } = setup();
    await controller.select({ uri, line: 5 });
    expect(state()?.target.fields?.["delay.length"]).toMatchObject({ kind: "expression" });
    expect(await controller.commit(setField("delay.length", 0.3, 0.000001))).toBe(false);
    expect(state()?.message).toBe("delay.length is calculated on line 6. Edit it in the script.");
    expect(applied).toHaveLength(0);
  });

  it("enables an absent modulator minimally and removes its block when switched off", async () => {
    const { controller, state, text } = setup();
    await controller.select({ uri, line: 4 });
    const target = () => state()!.target;
    expect(await controller.commit(switchModulator("vibrato", true, target().inherited, target().fields))).toBe(true);
    expect(text()).toBe(story + coin.replace("end\n", "  vibrato = { on = true }\nend\n"));
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(setField("vibrato.rate", 7, 1))).toBe(true);
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(setField("vibrato.strength", 0.25, 0.01))).toBe(true);
    expect(text()).toBe(story + coin.replace("end\n", "  vibrato = { on = true, rate = 7, strength = 0.25 }\nend\n"));
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(switchModulator("vibrato", false, target().inherited, target().fields))).toBe(true);
    expect(text()).toBe(story + coin);
    await controller.select({ uri, line: 4 });
    const restore = controller.restorable("vibrato");
    expect(restore).toEqual({ "vibrato.rate": 7, "vibrato.strength": 0.25 });
    expect(await controller.commit(switchModulator("vibrato", true, target().inherited, target().fields, restore))).toBe(true);
    expect(text()).toBe(story + coin.replace("end\n", "  vibrato = { on = true, rate = 7, strength = 0.25 }\nend\n"));
  });

  it("writes a scalar edit and a switch pressed before that edit has landed, in order", async () => {
    const { controller, state, text } = setup();
    await controller.select({ uri, line: 4 });
    const attack = controller.commit(setField("envelope.attack", 0.02, 0.001));
    const vibrato = controller.commit((view) => switchModulator("vibrato", true, view.target.inherited, view.target.fields));
    expect(await attack).toBe(true);
    expect(text()).toBe(story + coin.replace("attack = 0.010", "attack = 0.020"));
    await controller.select({ uri, line: 4 });
    expect(await vibrato).toBe(true);
    expect(text()).toBe(story + coin.replace("attack = 0.010", "attack = 0.020").replace("end\n", "  vibrato = { on = true }\nend\n"));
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
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { controller, state, text } = setup();
      await controller.select({ uri, line: 4 });
      const attack = controller.commit(setField("envelope.attack", 0.02, 0.001));
      const release = controller.commit(setField("envelope.release", 0.09, 0.001));
      expect(await attack).toBe(true);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await release).toBe(false);
      expect(state()?.message).toBe("The previous edit has not finished compiling, so this edit was not written.");
      expect(text()).toBe(story + coin.replace("attack = 0.010", "attack = 0.020"));
    } finally {
      vi.useRealTimers();
    }
  }, 60_000);

  it("restores an arpeggio's tone list as a list when it is switched off and on again", async () => {
    const arp = "define arp as synth with\n  arpeggio = { on = true, rate = 8, tones = { 1, 2 } }\nend\n";
    const { controller, state, text } = setup(story + arp);
    const target = () => state()!.target;
    await controller.select({ uri, line: 3 });
    expect(await controller.commit(switchModulator("arpeggio", false, target().inherited, target().fields))).toBe(true);
    expect(text()).not.toContain("arpeggio");
    await controller.select({ uri, line: 3 });
    const restore = controller.restorable("arpeggio");
    expect(restore).toEqual({ "arpeggio.rate": 8, "arpeggio.tones": [1, 2] });
    expect(await controller.commit(switchModulator("arpeggio", true, target().inherited, target().fields, restore))).toBe(true);
    expect(text()).toBe(story + arp);
    await controller.select({ uri, line: 3 });
    expect(target().synth).toMatchObject({ arpeggio: { on: true, rate: 8, tones: [1, 2] } });
  });

  it("writes only on = false for a modulator its parent enables", async () => {
    const buzz = "define buzz as synth with\n  vibrato = { on = true, rate = 9 }\nend\n";
    const chirp = "define chirp as buzz with\n  volume = 0.3\nend\n";
    const { controller, state, text } = setup(story + buzz + chirp);
    await controller.select({ uri, line: 6 });
    const target = state()!.target;
    expect(target.inherited).toMatchObject({ vibrato: { on: true, rate: 9 } });
    expect(await controller.commit(switchModulator("vibrato", false, target.inherited, target.fields))).toBe(true);
    expect(text()).toBe(story + buzz + chirp.replace("end\n", "  vibrato = { on = false }\nend\n"));
    await controller.select({ uri, line: 6 });
    expect(state()?.target.synth).toMatchObject({ vibrato: { on: false, rate: 9 } });
  });

  it("resets a field and a group around a neighbouring comment", async () => {
    const { controller, state, text } = setup();
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(resetField("envelope.attack"))).toBe(true);
    expect(text()).toBe(story + coin.replace("attack = 0.010, ", ""));
    await controller.select({ uri, line: 4 });
    expect(state()?.target.synth).toMatchObject({ envelope: { attack: 0.007, release: 0.08 } });
    expect(await controller.commit(resetField("envelope"))).toBe(true);
    expect(text()).toBe(story + coin.replace("envelope = { attack = 0.010, release = 0.080 } ", ""));
    await controller.select({ uri, line: 4 });
    expect(state()?.target.synth).toMatchObject({ envelope: { attack: 0.007, release: 0.01 } });
  });

  it("moves an effect earlier in the processing chain with one edit", async () => {
    const { controller, applied, state } = setup();
    await controller.select({ uri, line: 4 });
    const change = moveEffect(state()!.target.synth!, "delay", -1)!;
    expect(change.operations).toEqual([{ kind: "set", path: ["bitcrush", "order"], value: 5 }]);
    expect(await controller.commit(change)).toBe(true);
    expect(applied).toHaveLength(1);
    await controller.select({ uri, line: 4 });
    expect(state()?.target.diagnostic).toBeUndefined();
    expect(effectChain(state()!.target.synth!)).toEqual(["tremolo", "ring", "wahwah", "delay", "bitcrush"]);
  });

  it("drafts a script editor scrub only for the shown synth and auditions its release once", async () => {
    const { controller, start, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftField({ uri, line: 99, path: "envelope.attack", value: 0.05 });
    expect(state()?.draft).toBeUndefined();
    controller.draftField({ uri, line: 4, path: "envelope.attack", value: 0.05 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    expect(start).not.toHaveBeenCalled();
    expect(await controller.auditionField({ uri, line: 99, version: 1 })).toBe("rejected");
    expect(start).not.toHaveBeenCalled();
    expect(state()?.draft).toBeUndefined();
    controller.draftField({ uri, line: 4, path: "envelope.attack", value: 0.05 });
    type(text().replace("attack = 0.010", "attack = 0.050"));
    const outcome = controller.auditionField({ uri, line: 4, version: 2 });
    expect(state()?.draft).toMatchObject({ committed: true, synth: { envelope: { attack: 0.05 } } });
    expect(await outcome).toBe("played");
    expect(start).toHaveBeenCalledTimes(1);
  });
});

describe("synth gestures against a changing script", () => {
  it("refuses a drag release after the dragged value changed in the script", async () => {
    const { controller, applied, start, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.05 });
    type(text().replace("attack = 0.010", "attack = 0.020"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.06 });
    expect(await controller.commit(setField("envelope.attack", 0.06, 0.001))).toBe(false);
    expect(state()?.message).toBe("The synth changed during the drag. Nothing was written.");
    expect(text()).toContain("attack = 0.020");
    expect(applied).toHaveLength(0);
    expect(start).not.toHaveBeenCalled();
  });

  it("refuses a drag release after the dragged synth was renamed", async () => {
    const { controller, applied, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.05 });
    type(text().replace("define coin", "define bell"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    expect(state()?.target.name).toBe("bell");
    expect(await controller.commit(setField("envelope.attack", 0.05, 0.001))).toBe(false);
    expect(applied).toHaveLength(0);
  });

  it("refuses a drag release after the synth was renamed between the press and the first movement", async () => {
    const { controller, applied, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.beginGesture(["envelope.attack"]);
    type(text().replace("define coin", "define bell"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    expect(state()?.target.name).toBe("bell");
    controller.draftValues({ "envelope.attack": 0.05 }, false);
    expect(await controller.commit(setField("envelope.attack", 0.05, 0.001))).toBe(false);
    expect(applied).toHaveLength(0);
  });

  it("keeps a calculated effect switch and its block when the switch would remove them", async () => {
    const calculated = story + "define coin as synth with\n  delay = { on = 1 < 2, length = 0.1 }\nend\n";
    const { controller, applied, state, text } = setup(calculated);
    await controller.select({ uri, line: 4 });
    const target = state()!.target;
    expect(target.fields?.["delay.on"]?.kind).toBe("expression");
    const editor = { beginGesture() {}, draftValues() {}, cancelDraft() {}, commit: async () => false, restorable: () => undefined };
    const container = document.createElement("div");
    container.innerHTML = renderToString(h(SynthInspector, { state: state()!, editor, onPlay() {}, onBack() {} }));
    const group = container.querySelector('[data-synth-group="delay"]')!;
    expect(group.querySelector('[role="switch"]')?.hasAttribute("disabled")).toBe(true);
    expect(group.querySelector(".synth-field-note")?.textContent).toBe("Calculated on line 5. Edit it in the script.");
    const change = switchModulator("delay", false, target.inherited, target.fields);
    expect(change.operations).toEqual([{ kind: "set", path: ["delay", "on"], value: false }]);
    expect(await controller.commit(change)).toBe(false);
    expect(applied).toHaveLength(0);
    expect(text()).toBe(calculated);
  });

  it("still writes a drag after an unrelated edit elsewhere in the script", async () => {
    const { controller, applied, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.05 });
    type(text().replace("A coin.", "A shiny coin."));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(setField("envelope.attack", 0.05, 0.001))).toBe(true);
    expect(applied).toHaveLength(1);
    expect(text()).toContain("attack = 0.050");
  });

  it("starts a fresh drag after an earlier drag was abandoned without a release", async () => {
    const { controller, applied, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.05 });
    await controller.select({ uri, line: 1 });
    type(text().replace("attack = 0.010", "attack = 0.020"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.03 });
    expect(await controller.commit(setField("envelope.attack", 0.03, 0.001))).toBe(true);
    expect(applied).toHaveLength(1);
    expect(text()).toContain("attack = 0.030");
  });

  it("enables an effect inside a definition written on one line", async () => {
    const { controller, state, text } = setup(story + "define coin as synth with envelope = { attack = 0.010 } end\n");
    await controller.select({ uri, line: 3 });
    const target = state()!.target;
    expect(await controller.commit(switchModulator("vibrato", true, target.inherited, target.fields))).toBe(true);
    await controller.select({ uri, line: 3 });
    expect(state()?.target.diagnostic).toBeUndefined();
    expect(state()?.target.synth).toMatchObject({ vibrato: { on: true }, envelope: { attack: 0.01 } });
    expect(text().trimEnd().endsWith("end")).toBe(true);
  });
});

describe("synth gestures and auditions across hosts", () => {
  it("refuses a held drag that continues after the synth was renamed", async () => {
    const { controller, applied, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.05 }, true);
    type(text().replace("define coin", "define bell"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    expect(state()?.target.name).toBe("bell");
    controller.draftValues({ "envelope.attack": 0.06 }, false);
    expect(await controller.commit(setField("envelope.attack", 0.06, 0.001))).toBe(false);
    expect(applied).toHaveLength(0);
  });

  it("auditions the second of two quick script nudges with both values applied", async () => {
    const { controller, render, start, type, text } = setup(undefined, { autoCompile: false });
    await controller.select({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.011"));
    const first = controller.auditionField({ uri, line: 4, version: 2 });
    type(text().replace("release = 0.080", "release = 0.081"));
    const second = controller.auditionField({ uri, line: 4, version: 3 });
    expect(await first).toBe("superseded");
    expect(await second).toBe("played");
    expect(start).toHaveBeenCalledTimes(1);
    const last = render.mock.calls[render.mock.calls.length - 1]![0] as Synth;
    expect(last.envelope).toMatchObject({ attack: 0.011, release: 0.081 });
  });

  it("keeps the release audition playing when its own change is announced after playback starts", async () => {
    const { controller, start, stop, notice } = setup(undefined, { lateNotice: true });
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    notice();
    expect(stop).not.toHaveBeenCalled();
  });
});

describe("synth inspector fields", () => {
  it("marks inherited, local and calculated fields and shows absent modulators switched off", async () => {
    const { controller, state } = setup();
    await controller.select({ uri, line: 4 });
    const editor = { beginGesture() {}, draftValues() {}, cancelDraft() {}, commit: async () => false, restorable: () => undefined };
    const container = document.createElement("div");
    container.innerHTML = renderToString(h(SynthInspector, { state: state()!, editor, onPlay() {}, onBack() {} }));
    const field = (path: string) => container.querySelector(`[data-synth-field="${path}"]`)!;
    expect(field("envelope.attack").getAttribute("data-source")).toBe("literal");
    expect(field("envelope.attack").querySelector(".synth-reset")?.hasAttribute("disabled")).toBe(false);
    expect(field("envelope.decay").getAttribute("data-source")).toBe("inherited");
    expect(field("envelope.decay").querySelector(".synth-reset")?.hasAttribute("disabled")).toBe(true);
    expect(field("delay.length").querySelector('input[type="range"]')?.hasAttribute("disabled")).toBe(true);
    expect(field("delay.length").querySelector(".synth-field-note")?.textContent).toBe("Calculated on line 6. Edit it in the script.");
    const vibrato = container.querySelector('[data-synth-group="vibrato"] [role="switch"]')!;
    expect(vibrato.getAttribute("aria-checked")).toBe("false");
    expect(container.querySelector('[data-synth-group="vibrato"] .synth-fields')).toBeNull();
    expect(container.querySelector('[aria-label="Move Delay later in the effect chain"]')?.hasAttribute("disabled")).toBe(true);
    expect(container.querySelector('[aria-label="Move Delay earlier in the effect chain"]')?.hasAttribute("disabled")).toBe(false);
  });
});
