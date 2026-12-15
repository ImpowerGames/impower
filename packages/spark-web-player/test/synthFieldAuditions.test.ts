import { describe, expect, it, vi } from "vitest";
import { applyDefinitionValues, setField } from "../src/inspector/fieldOperations";
import { effectChain, moveEffect, switchModulator } from "../src/synth/synthFieldOperations";
import { gateRenders, setup, story, uri } from "./synthFieldHarness";

const palette = "file:///palette.sd";
const child = story + "define coin as plink with\n  volume = 0.3\nend\n";

describe("synth edits against newer script states", () => {
  it("refuses a release after a parent in another script changed", async () => {
    const parent = "define plink as synth with\n  envelope = { attack = 0.010 }\nend\n";
    const { controller, applied, state, retype } = setup(child, { extra: [{ uri: palette, text: parent }] });
    await controller.select({ uri, line: 3 });
    expect(state()?.target.scripts).toHaveProperty([palette]);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    controller.invalidate(palette, [{ text: "" }], retype(palette, parent.replace("0.010", "0.030")));
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(false);
    expect(state()?.message).toBe("The script changed while you were editing. Nothing was written.");
    expect(applied).toHaveLength(0);
  });

  it("refuses a release after a parent's script was deleted", async () => {
    const parent = "define plink as synth with\n  envelope = { attack = 0.010 }\nend\n";
    const { controller, applied, state, drop } = setup(child, { extra: [{ uri: palette, text: parent }] });
    await controller.select({ uri, line: 3 });
    controller.draftValues({ "volume": 0.4 }, true);
    drop(palette);
    controller.remove(palette);
    expect(await controller.commit(setField("volume", 0.4, 0.01))).toBe(false);
    expect(applied).toHaveLength(0);
    expect(state()?.message).toBe("The script changed while you were editing. Nothing was written.");
  });

  it("refuses a release when a parent in another script changes while the edit is planned", async () => {
    const parent = "define plink as synth with\n  envelope = { attack = 0.010 }\nend\n";
    let change = () => {};
    const { controller, applied, state, retype } = setup(child, {
      extra: [{ uri: palette, text: parent }],
      duringEdit: () => change(),
    });
    await controller.select({ uri, line: 3 });
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    change = () => {
      controller.invalidate(palette, [{ text: "" }], retype(palette, parent.replace("0.010", "0.030")));
    };
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(false);
    expect(state()?.message).toBe("The script changed while you were editing. Nothing was written.");
    expect(applied).toHaveLength(0);
  });

  it("refuses a switch when the parent changes and the synth is shown again while the edit is planned", async () => {
    const parent = "define plink as synth with\n  volume = 0.3\nend\n";
    let during = async () => {};
    const { controller, applied, state, retype } = setup(story + "define coin as plink with\n  delay = { on = true }\nend\n", {
      extra: [{ uri: palette, text: parent }],
      duringEdit: () => during(),
    });
    await controller.select({ uri, line: 3 });
    const target = state()!.target;
    during = async () => {
      controller.invalidate(palette, [{ text: "" }], retype(palette, parent.replace("volume = 0.3", "volume = 0.3\n  delay = { on = true }")));
      await controller.select({ uri, line: 3 });
    };
    expect(await controller.commit(switchModulator("delay", false, target.inherited, target.fields))).toBe(false);
    expect(state()?.message).toBe("The script changed while you were editing. Nothing was written.");
    expect(applied).toHaveLength(0);
  });

  it("refuses a drag release after a parent was reopened and changed", async () => {
    let generation = 1;
    const parent = "define plink as synth with\n  envelope = { attack = 0.010 }\nend\n";
    const { controller, applied, retype } = setup(child, {
      extra: [{ uri: palette, text: parent }],
      generation: () => generation,
    });
    generation = 2;
    retype(palette, parent, 1);
    await controller.select({ uri, line: 3 });
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    controller.invalidate(palette, [{ text: "" }], retype(palette, parent.replace("0.010", "0.035")));
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(false);
    expect(applied).toHaveLength(0);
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

describe("inspector release auditions", () => {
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

  it("plays the compiled script when the rest of the synth changed after its draft rendered", async () => {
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

  it("plays nothing from a held draft after an edit until the new version renders it", async () => {
    const { controller, render, played, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    gateRenders(render);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    type(text().replace("  delay = {", "  pitch = { frequency = 880 }\n  delay = {"));
    controller.invalidate(uri, [{ text: text() }], 2);
    expect(state()?.draft?.audio).toBeUndefined();
    await controller.play();
    expect(played).toHaveLength(0);
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    await controller.play();
    expect(played).toHaveLength(1);
    expect(played[0]![0]).toBeCloseTo(0.02);
    expect(played[0]![1]).toBe(880);
  });

  it("renders a held draft moved between an edit and its lookup against the new version only", async () => {
    const { controller, render, played, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    gateRenders(render);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    type(text().replace("  delay = {", "  pitch = { frequency = 880 }\n  delay = {"));
    controller.invalidate(uri, [{ text: text() }], 2);
    render.mockClear();
    controller.draftValues({ "envelope.attack": 0.03 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(render).not.toHaveBeenCalled();
    expect(state()?.draft).toMatchObject({ stale: true, audio: undefined });
    await controller.play();
    expect(played).toHaveLength(0);
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    expect(state()?.draft?.stale).toBe(false);
    await controller.play();
    expect(played).toHaveLength(1);
    expect(played[0]![0]).toBeCloseTo(0.03, 5);
    expect(played[0]![1]).toBe(880);
  });

  it("keeps a held draft playable when the caret moves within its synth", async () => {
    const { controller, render, played, state } = setup();
    await controller.select({ uri, line: 4 });
    gateRenders(render);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    controller.move({ uri, line: 5 });
    expect(state()?.draft).toMatchObject({ stale: false });
    expect(state()?.draft?.audio).toBeDefined();
    await controller.play();
    expect(played).toHaveLength(1);
    expect(played[0]![0]).toBeCloseTo(0.02);
  });

  it("does not play a release that was undone before its acknowledgement arrived", async () => {
    let undo = () => {};
    const { controller, start, text, type } = setup(undefined, { duringApply: () => undo() });
    await controller.select({ uri, line: 4 });
    const original = text();
    undo = () => {
      type(original);
      controller.invalidate(uri, [{ text: original }], 3);
    };
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(start).not.toHaveBeenCalled();
  });

  it("keeps the release audition playing when its own edit recompiles", async () => {
    const { controller, start, stop } = setup();
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await controller.select({ uri, line: 4 });
    expect(stop).not.toHaveBeenCalled();
  });

  it("stops a playing audition when its script changes again", async () => {
    const { controller, start, stop, type, text } = setup();
    await controller.select({ uri, line: 4 });
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    type(text().replace(/attack = [0-9.]+/, "attack = 0.030"));
    controller.invalidate(uri, [{ text: text() }], 3);
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe("synth effect chain", () => {
  it("orders effects as the engine does, truncating fractional orders", () => {
    expect(effectChain({ tremolo: { order: 0.8 }, delay: { order: 0.2 } })).toEqual(["tremolo", "delay", "ring", "wahwah", "bitcrush"]);
    expect(effectChain({ delay: { order: -1 } })).toEqual(["delay", "tremolo", "ring", "wahwah", "bitcrush"]);
    const change = moveEffect({ tremolo: { order: 0.8 }, delay: { order: 0.2 } }, "delay", -1)!;
    expect(change.operations.every((operation) => operation.kind === "set" && Number.isInteger(operation.value))).toBe(true);
    expect(effectChain(applyDefinitionValues({ tremolo: { order: 0.8 }, delay: { order: 0.2 } }, undefined, change.values)))
      .toEqual(["delay", "tremolo", "ring", "wahwah", "bitcrush"]);
  });

  it("renumbers the chain instead of overflowing the engine's order", () => {
    const full = { tremolo: { order: 2147483647 }, ring: { order: 2147483647 }, wahwah: { order: 2147483647 }, bitcrush: { order: 2147483647 }, delay: { order: 2147483647 } };
    const change = moveEffect(full, "delay", -1)!;
    expect(effectChain(applyDefinitionValues(full, undefined, change.values))).toEqual(["tremolo", "ring", "wahwah", "delay", "bitcrush"]);
  });
});
