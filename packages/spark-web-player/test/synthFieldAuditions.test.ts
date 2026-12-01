import { describe, expect, it, vi } from "vitest";
import { applySynthValues, effectChain, moveEffect, setField, switchModulator } from "../src/synth/synthFieldOperations";
import { coin, gateRenders, setup, story, uri } from "./synthFieldHarness";

describe("synth edits against newer script states", () => {
  it("refuses a release after a parent in another script changed", async () => {
    const palette = "file:///palette.sd";
    const parent = "define chip as synth with\n  envelope = { attack = 0.010 }\nend\n";
    const { controller, applied, state } = setup(story + "define coin as chip with\n  volume = 0.3\nend\n", {
      extra: [{ uri: palette, text: parent }],
    });
    await controller.select({ uri, line: 3 });
    expect(state()?.target.scripts).toHaveProperty([palette]);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    controller.invalidate(palette, [{ text: parent.replace("0.010", "0.030") }], 2);
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(false);
    expect(state()?.message).toBe("The script changed while you were editing. Nothing was written.");
    expect(applied).toHaveLength(0);
  });

  it("renders a release afresh when the rest of the synth changed after its draft rendered", async () => {
    const { controller, render, played, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    gateRenders(render);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    type(text().replace("  delay = {", "  pitch = { frequency = 880 }\n  delay = {"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await vi.waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]![1]).toBe(880);
  });

  it("does not play a release that was undone before its acknowledgment arrived", async () => {
    let undo = () => {};
    const { controller, start, text } = setup(undefined, { duringApply: () => undo() });
    await controller.select({ uri, line: 4 });
    undo = () => controller.invalidate(uri, [{ text: text() }], 3);
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(start).not.toHaveBeenCalled();
  });

  it("ignores a script audition for a version older than the one shown", async () => {
    const { controller, start, type, text } = setup();
    await controller.select({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.011"));
    type(text().replace("attack = 0.011", "attack = 0.010"));
    controller.invalidate(uri, [{ text: text() }], 3);
    await controller.select({ uri, line: 4 });
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.011, version: 2 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(start).not.toHaveBeenCalled();
  });

  it("refuses a release when a parent in another script changes while the edit is planned", async () => {
    const palette = "file:///palette.sd";
    const parent = "define chip as synth with\n  envelope = { attack = 0.010 }\nend\n";
    let change = () => {};
    const { controller, applied, state } = setup(story + "define coin as chip with\n  volume = 0.3\nend\n", {
      extra: [{ uri: palette, text: parent }],
      duringEdit: () => change(),
    });
    await controller.select({ uri, line: 3 });
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    change = () => controller.invalidate(palette, [{ text: parent.replace("0.010", "0.030") }], 2);
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(false);
    expect(state()?.message).toBe("The script changed while you were editing. Nothing was written.");
    expect(applied).toHaveLength(0);
  });

  it("auditions a quick scrub once when its synth is shown after the release", async () => {
    const { controller, render, start, stop, played, state, type, text } = setup();
    gateRenders(render);
    await controller.select({ uri, line: 1 });
    expect(state()).toBeNull();
    controller.move({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(played[0]![0]).toBeCloseTo(0.04, 5);
    await controller.select({ uri, line: 4 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
  });

  it("auditions a quick scrub released while the synth's lookup is still running", async () => {
    const { controller, render, start, stop, played, type, text } = setup();
    gateRenders(render);
    await controller.select({ uri, line: 1 });
    controller.move({ uri, line: 4 });
    const looking = controller.select({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    await looking;
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(played[0]![0]).toBeCloseTo(0.04, 5);
    expect(stop).not.toHaveBeenCalled();
  });

  it("auditions a quick scrub once its recompiled synth is ready", async () => {
    let compiling = false;
    const { controller, render, start, stop, played, type, text } = setup(undefined, { compiling: () => compiling });
    gateRenders(render);
    await controller.select({ uri, line: 1 });
    controller.move({ uri, line: 4 });
    compiling = true;
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(start).not.toHaveBeenCalled();
    compiling = false;
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(played[0]![0]).toBeCloseTo(0.04, 5);
    expect(stop).not.toHaveBeenCalled();
  });

  it("does not play an unshown audition that is undone while its sound renders", async () => {
    const other = "file:///other.sd";
    const { controller, render, start, type, text } = setup(undefined, { extra: [{ uri: other, text: story }] });
    const gates = gateRenders(render);
    await controller.select({ uri: other, line: 1 });
    gates.hold(0.04);
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    type(text().replace("attack = 0.040", "attack = 0.010"));
    controller.invalidate(uri, [{ text: text() }], 3);
    gates.release(0.04);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(start).not.toHaveBeenCalled();
  });

  it("auditions a nudge when its compile completes with no synth shown", async () => {
    let compiling = false;
    const other = "file:///other.sd";
    const { controller, start, type, text } = setup(undefined, { extra: [{ uri: other, text: story }], compiling: () => compiling });
    await controller.select({ uri: other, line: 1 });
    compiling = true;
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(start).not.toHaveBeenCalled();
    compiling = false;
    controller.programCompiled();
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  });

  it("renders a quick scrub's sound once when the inspector shows its synth at the same time", async () => {
    let compiling = false;
    const { controller, render, start, type, text } = setup(undefined, { compiling: () => compiling });
    const gates = gateRenders(render);
    await controller.select({ uri, line: 1 });
    controller.move({ uri, line: 4 });
    compiling = true;
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    compiling = false;
    gates.hold(0.04);
    await controller.select({ uri, line: 4 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    gates.release(0.04);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(render.mock.calls.filter(([synth]) => synth.envelope.attack === 0.04)).toHaveLength(1);
  });

  it("stops the audio when a reopened parent changes below an earlier own-edit version", async () => {
    let generation = 1;
    const palette = "file:///palette.sd";
    const parent = "define chip as synth with\n  envelope = { attack = 0.010 }\nend\n";
    const { controller, start, stop, state, retype } = setup(story + "define coin as chip with\n  volume = 0.3\nend\n", {
      extra: [{ uri: palette, text: parent }],
      generation: () => generation,
    });
    controller.auditionField({ uri: palette, line: 1, path: "envelope.attack", value: 0.01, version: 8 });
    generation = 2;
    retype(palette, parent, 1);
    await controller.select({ uri, line: 3 });
    await vi.waitFor(() => expect(state()?.audio).toBeDefined());
    await controller.play();
    expect(start).toHaveBeenCalledTimes(1);
    const next = retype(palette, parent.replace("0.010", "0.035"));
    controller.invalidate(palette, [{ text: "" }], next);
    expect(stop).toHaveBeenCalled();
  });

  it("does not play a nudge on a synth the preview is not showing once it was undone", async () => {
    const other = "file:///other.sd";
    const { controller, start, type, text } = setup(undefined, { extra: [{ uri: other, text: story }] });
    await controller.select({ uri: other, line: 1 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    type(text().replace("attack = 0.040", "attack = 0.010"));
    controller.invalidate(uri, [{ text: text() }], 3);
    await controller.select({ uri, line: 4 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(start).not.toHaveBeenCalled();
  });

  it("auditions a nudge on another synth while the preview stays on the one it shows", async () => {
    const bell = "define bell as synth with\n  envelope = { attack = 0.020 }\nend\n";
    const { controller, render, start, played, state, type, text } = setup(story + coin + bell);
    gateRenders(render);
    await controller.select({ uri, line: 8 });
    expect(state()?.target.name).toBe("bell");
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(played[0]![0]).toBeCloseTo(0.04, 5);
    await controller.select({ uri, line: 8 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(start).toHaveBeenCalledTimes(1);
    expect(state()?.target.name).toBe("bell");
  });

  it("refuses a switch when the parent changes and the synth is shown again while the edit is planned", async () => {
    const palette = "file:///palette.sd";
    const parent = "define chip as synth with\n  volume = 0.3\nend\n";
    let during = async () => {};
    const { controller, applied, state, retype } = setup(story + "define coin as chip with\n  delay = { on = true }\nend\n", {
      extra: [{ uri: palette, text: parent }],
      duringEdit: () => during(),
    });
    await controller.select({ uri, line: 3 });
    const target = state()!.target;
    during = async () => {
      const next = retype(palette, parent.replace("volume = 0.3", "volume = 0.3\n  delay = { on = true }"));
      controller.invalidate(palette, [{ text: "" }], next);
      await controller.select({ uri, line: 3 });
    };
    expect(await controller.commit(switchModulator("delay", false, target.inherited, target.fields))).toBe(false);
    expect(state()?.message).toBe("The script changed while you were editing. Nothing was written.");
    expect(applied).toHaveLength(0);
  });

  it("treats a reopened parent's change as stale even below an earlier own-edit version", async () => {
    let generation = 1;
    const palette = "file:///palette.sd";
    const parent = "define chip as synth with\n  envelope = { attack = 0.010 }\nend\n";
    const { controller, applied, retype } = setup(story + "define coin as chip with\n  volume = 0.3\nend\n", {
      extra: [{ uri: palette, text: parent }],
      generation: () => generation,
    });
    controller.auditionField({ uri: palette, line: 1, path: "envelope.attack", value: 0.01, version: 8 });
    generation = 2;
    retype(palette, parent, 1);
    await controller.select({ uri, line: 3 });
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    const next = retype(palette, parent.replace("0.010", "0.035"));
    controller.invalidate(palette, [{ text: "" }], next);
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(false);
    expect(applied).toHaveLength(0);
  });

  it("auditions a script edit in a reopened script whose versions start again", async () => {
    let generation = 1;
    const { controller, start, type, text } = setup(undefined, { generation: () => generation });
    await controller.select({ uri, line: 4 });
    controller.invalidate(uri, [{ text: text() }], 12);
    generation = 2;
    type(text().replace("attack = 0.010", "attack = 0.040"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 4 });
    controller.auditionField({ uri, line: 4, path: "envelope.attack", value: 0.04, version: 2 });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  });

  it("renumbers the chain instead of overflowing the engine's order", () => {
    const full = { tremolo: { order: 2147483647 }, ring: { order: 2147483647 }, wahwah: { order: 2147483647 }, bitcrush: { order: 2147483647 }, delay: { order: 2147483647 } };
    const change = moveEffect(full, "delay", -1)!;
    expect(effectChain(applySynthValues(full, undefined, change.values))).toEqual(["tremolo", "ring", "wahwah", "delay", "bitcrush"]);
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
