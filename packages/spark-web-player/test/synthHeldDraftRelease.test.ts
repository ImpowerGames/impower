import { describe, expect, it, vi } from "vitest";
import { setField } from "../src/synth/synthFieldOperations";
import { gateRenders, setup, uri } from "./synthFieldHarness";

const withPitch = (text: string) => text.replace("  delay = {", "  pitch = { frequency = 880 }\n  delay = {");
const pitches = (played: Float32Array[]) => played.map((samples) => samples[1]);
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

describe("a held synth draft released or auditioned across an edit", () => {
  it("sounds only the edited version when a held draft is released after an edit", async () => {
    const { controller, render, played, state, type, text, notice } = setup();
    await controller.select({ uri, line: 4 });
    gateRenders(render);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    type(withPitch(text()));
    notice();
    await controller.commit(setField("envelope.attack", 0.02, 0.001));
    await settle();
    await controller.play();
    expect(pitches(played).every((pitch) => pitch === 880)).toBe(true);
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(state()?.audio).toBeDefined());
    await controller.play();
    expect(played.length).toBeGreaterThan(0);
    expect(pitches(played).every((pitch) => pitch === 880)).toBe(true);
  });

  it("does not play a released draft's render after a later edit until the new version shows", async () => {
    const { controller, render, played, state, type, text, notice } = setup();
    await controller.select({ uri, line: 4 });
    gateRenders(render);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await vi.waitFor(() => expect(played).toHaveLength(1));
    type(withPitch(text()));
    notice();
    await controller.play();
    expect(played).toHaveLength(1);
    await controller.select({ uri, line: 4 });
    await vi.waitFor(() => expect(state()?.audio).toBeDefined());
    await controller.play();
    expect(played).toHaveLength(2);
    expect(played[1]![0]).toBeCloseTo(0.02, 5);
    expect(played[1]![1]).toBe(880);
  });

  it("does not sound a release audition rendered from the version an overlapping edit replaced", async () => {
    const { controller, render, played, state, type, text, notice } = setup();
    await controller.select({ uri, line: 4 });
    const gates = gateRenders(render);
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    gates.hold(0.02);
    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    await settle();
    type(withPitch(text()));
    notice();
    gates.release(0.02);
    await settle();
    expect(pitches(played).every((pitch) => pitch === 880)).toBe(true);
  });
});
