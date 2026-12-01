import type { ApplySynthEditParams } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { renderSynthOneShot } from "@impower/spark-engine/src/game/modules/audio/utils/renderSynthOneShot";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { createSynthDefinitionResolver } from "../src/synth/createSynthDefinitionResolver";
import { SynthInspector } from "../src/synth/SynthInspector";
import { SynthPreviewController, type SynthPreviewState } from "../src/synth/SynthPreviewController";
import { applySynthValues, effectChain, moveEffect, resetField, setField, switchModulator } from "../src/synth/synthFieldOperations";

const uri = "file:///main.sd";
const story = "scene start\n  A coin.\nend\n";
const coin = `define coin as synth with
  envelope = { attack = 0.010, release = 0.080 } -- keep this note
  delay = { on = true, length = 2 * 0.1 }
end
`;
const resolveSynth = createSynthDefinitionResolver();

const offsetAt = (text: string, { line, character }: { line: number; character: number }) => {
  let offset = 0;
  for (let i = 0; i < line; i++) offset = text.indexOf("\n", offset) + 1;
  return offset + character;
};

const applyEdits = (text: string, edits: ApplySynthEditParams["edits"]) =>
  [...edits]
    .sort((a, b) => offsetAt(text, b.range.start) - offsetAt(text, a.range.start))
    .reduce((out, { range, newText }) =>
      out.slice(0, offsetAt(text, range.start)) + newText + out.slice(offsetAt(text, range.end)), text);

function setup(initial = story + coin, { lateNotice = false } = {}) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text: initial }],
  });
  let source = initial;
  let version = 1;
  const compile = () => compiler.compile({ textDocument: { uri } }).program;
  let program = compile();
  const start = vi.fn();
  const stop = vi.fn();
  const played: Float32Array[] = [];
  const context = {
    state: "running",
    sampleRate: 48_000,
    resume: vi.fn(),
    createBuffer: () => ({ copyToChannel: (samples: Float32Array) => played.push(samples) }),
    createBufferSource: () => ({ start, stop, connect: () => ({ connect: vi.fn() }), disconnect: vi.fn() }),
    createGain: () => ({ gain: { value: 1 }, disconnect: vi.fn() }),
    destination: {},
  };
  const applied: ApplySynthEditParams[] = [];
  const states: (SynthPreviewState | null)[] = [];
  const render = vi.fn(async (synth: Synth, sampleRate: number) => {
    const buffer = renderSynthOneShot(synth, sampleRate);
    return { samples: buffer.soundBuffer, sampleRate, envelope: [0, 1], pitch: [440, 440] };
  });
  const type = (text: string) => {
    source = text;
    version += 1;
    compiler.updateDocument({ textDocument: { uri, version }, contentChanges: [{ text }] });
    program = compile();
  };
  let controller!: SynthPreviewController;
  controller = new SynthPreviewController({
    lookup: async (point) => compiler.inspectSynth(point, [program], resolveSynth).target,
    render,
    context: () => context as unknown as AudioContext,
    sampleRate: () => 48_000,
    eligible: () => true,
    change: (state) => states.push(state),
    edit: async (params) => compiler.editSynth(params),
    apply: async (params) => {
      applied.push(params);
      if (params.textDocument.version !== version) return { applied: false };
      type(applyEdits(source, params.edits));
      if (!lateNotice) controller.invalidate(uri, [{ text: source }], version);
      return { applied: true, version };
    },
  });
  return {
    controller,
    applied,
    start,
    stop,
    render,
    type,
    text: () => source,
    state: () => states[states.length - 1] ?? null,
    played,
    notice: () => controller.invalidate(uri, [{ text: source }], version),
  };
}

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

  it("auditions a script editor release once only for the shown synth", async () => {
    const { controller, start, state } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftField({ uri, line: 99, path: "envelope.attack", value: 0.05 });
    expect(state()?.draft).toBeUndefined();
    controller.draftField({ uri, line: 4, path: "envelope.attack", value: 0.05 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    expect(start).not.toHaveBeenCalled();
    controller.auditionField({ uri, line: 99, path: "envelope.attack", value: 0.05, version: 2 });
    expect(start).not.toHaveBeenCalled();
    expect(state()?.draft).toBeUndefined();
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.05, version: 2 });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    controller.invalidate(uri, [{ text: "" }], 2);
    expect(state()?.draft?.synth).toMatchObject({ envelope: { attack: 0.05 } });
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

const attackOf = (synth: Synth) => synth.envelope.attack;

function gateRenders(render: ReturnType<typeof setup>["render"]) {
  const gates = new Map<number, (() => void)[]>();
  render.mockImplementation(async (synth: Synth, sampleRate: number) => {
    const attack = attackOf(synth);
    const waiting = gates.get(attack);
    if (waiting) await new Promise<void>((resolve) => { waiting.push(resolve); });
    return { samples: Float32Array.of(attack), sampleRate, envelope: [0, 1], pitch: [440, 440] };
  });
  return {
    hold: (attack: number) => gates.set(attack, []),
    release: (attack: number) => {
      const waiting = gates.get(attack) ?? [];
      gates.delete(attack);
      for (const resolve of waiting) resolve();
    },
  };
}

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

  it("auditions a second script nudge with the first nudge's value still applied", async () => {
    const { controller, render, start } = setup();
    await controller.select({ uri, line: 4 });
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.011, version: 2 });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    controller.auditionField({ uri, line: 4, path: "envelope.release", value: 0.081, version: 3 });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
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

describe("synth effect chain", () => {
  it("orders effects as the engine does, truncating fractional orders", () => {
    expect(effectChain({ tremolo: { order: 0.8 }, delay: { order: 0.2 } })).toEqual(["tremolo", "delay", "ring", "wahwah", "bitcrush"]);
    expect(effectChain({ delay: { order: -1 } })).toEqual(["delay", "tremolo", "ring", "wahwah", "bitcrush"]);
    const change = moveEffect({ tremolo: { order: 0.8 }, delay: { order: 0.2 } }, "delay", -1)!;
    expect(change.operations.every((operation) => operation.kind === "set" && Number.isInteger(operation.value))).toBe(true);
    expect(effectChain(applySynthValues({ tremolo: { order: 0.8 }, delay: { order: 0.2 } }, undefined, change.values)))
      .toEqual(["delay", "tremolo", "ring", "wahwah", "bitcrush"]);
  });
});

describe("synth audition races", () => {
  it("plays the released value even when its draft render was still pending", async () => {
    const { controller, render, played, state } = setup();
    await controller.select({ uri, line: 4 });
    const gates = gateRenders(render);
    controller.draftValues({ "envelope.attack": 0.02 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    gates.hold(0.03);
    controller.draftValues({ "envelope.attack": 0.03 });
    expect(await controller.commit(setField("envelope.attack", 0.03, 0.001))).toBe(true);
    gates.release(0.03);
    await vi.waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]![0]).toBeCloseTo(0.03);
  });

  it("drops a pending audition when the edit is undone before it renders", async () => {
    const { controller, render, start, type, text } = setup();
    await controller.select({ uri, line: 4 });
    const gates = gateRenders(render);
    gates.hold(0.02);
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.02, version: 2 });
    type(text());
    controller.invalidate(uri, [{ text: text() }], 3);
    gates.release(0.02);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(start).not.toHaveBeenCalled();
  });

  it("auditions a script edit whose compiled waveform is shown before the audition arrives", async () => {
    const { controller, start, played, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(state()?.audio).toBeDefined());
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(played).toHaveLength(1);
  });

  it("keeps the release audition playing when its own edit recompiles", async () => {
    const { controller, start, stop } = setup();
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await controller.select({ uri, line: 4 });
    expect(stop).not.toHaveBeenCalled();
  });

  it("refuses a drag release after the synth's parent changed on the same line", async () => {
    const parents = "define chip as synth with\n  envelope = { attack = 0.010 }\nend\ndefine thud as synth with\n  envelope = { attack = 0.010 }\nend\n";
    const { controller, applied, state, type, text } = setup(story + parents + "define coin as chip with\n  volume = 0.3\nend\n");
    await controller.select({ uri, line: 9 });
    expect(state()?.target).toMatchObject({ name: "coin", parent: "chip" });
    controller.draftValues({ "envelope.attack": 0.05 });
    type(text().replace("define coin as chip", "define coin as thud"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 9 });
    expect(state()?.target.parent).toBe("thud");
    expect(await controller.commit(setField("envelope.attack", 0.05, 0.001))).toBe(false);
    expect(applied).toHaveLength(0);
  });
});

describe("synth field audition timing", () => {
  it("still auditions a host edit whose recompiled synth renders first", async () => {
    const { controller, start, render, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const renderNow = render.getMockImplementation()!;
    render.mockImplementationOnce(async (synth, sampleRate) => {
      await held;
      return renderNow(synth, sampleRate);
    });
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.05, version: 2 });
    type(text().replace("attack = 0.010", "attack = 0.050"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(state()?.draft).toBeUndefined());
    expect(start).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  });

  it("drops a pending audition when a new drag begins", async () => {
    const { controller, start, render } = setup();
    await controller.select({ uri, line: 4 });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const renderNow = render.getMockImplementation()!;
    render.mockImplementationOnce(async (synth, sampleRate) => {
      await held;
      return renderNow(synth, sampleRate);
    });
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.05, version: 2 });
    controller.draftValues({ "envelope.attack": 0.06 });
    release();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(start).not.toHaveBeenCalled();
  });
});

describe("synth inspector fields", () => {
  it("marks inherited, local and calculated fields and shows absent modulators switched off", async () => {
    const { controller, state } = setup();
    await controller.select({ uri, line: 4 });
    const editor = { draftValues() {}, cancelDraft() {}, commit: async () => false, restorable: () => undefined };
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
