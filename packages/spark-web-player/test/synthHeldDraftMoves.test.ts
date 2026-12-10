import { describe, expect, it, vi } from "vitest";
import { setField } from "../src/inspector/fieldOperations";
import { coin, setup, story, uri } from "./synthFieldHarness";

const blankLineAbove = (line: number) => [{ range: { start: { line, character: 0 }, end: { line, character: 0 } }, text: "\n" }];

describe("a held synth draft whose declaration moves", () => {
  it("keeps the held value through a line inserted above the declaration and releases it", async () => {
    const { controller, applied, played, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());

    type("\n" + text(), blankLineAbove(0));
    controller.invalidate(uri, blankLineAbove(0), 2);
    await controller.select({ uri, line: 5 });
    expect(state()?.target).toMatchObject({ name: "coin", range: { start: { line: 4 } } });
    expect(state()?.draft?.values).toEqual({ "envelope.attack": 0.02 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());

    await controller.play();
    expect(played).toHaveLength(1);
    expect(played[0]).toBe(state()!.draft!.audio!.samples);
    expect(played[0]).not.toBe(state()!.audio?.samples);
    expect(state()?.draft?.synth).toMatchObject({ envelope: { attack: 0.02 } });

    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    expect(applied).toHaveLength(1);
    expect(text()).toBe("\n" + story + coin.replace("attack = 0.010", "attack = 0.020"));
  });

  it("keeps the held value through a whole-script replacement that moves the same declaration", async () => {
    const { controller, applied, played, state, type, text } = setup();
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.02 }, true);
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());

    type(text().replace("  A coin.\n", "  A coin.\n  It shines.\n"));
    controller.invalidate(uri, [{ text: text() }], 2);
    await controller.select({ uri, line: 5 });
    expect(state()?.target).toMatchObject({ name: "coin", range: { start: { line: 4 } } });
    expect(state()?.draft?.values).toEqual({ "envelope.attack": 0.02 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());

    await controller.play();
    expect(played).toHaveLength(1);
    expect(played[0]).toBe(state()!.draft!.audio!.samples);
    expect(played[0]).not.toBe(state()!.audio?.samples);
    expect(state()?.draft?.synth).toMatchObject({ envelope: { attack: 0.02 } });

    expect(await controller.commit(setField("envelope.attack", 0.02, 0.001))).toBe(true);
    expect(applied).toHaveLength(1);
    expect(text()).toContain("attack = 0.020");
  });
});
