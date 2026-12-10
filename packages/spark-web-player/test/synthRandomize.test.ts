import { randomizer } from "@impower/spark-engine/src/game/core/utils/randomizer";
import { audioRandomDefinitions } from "@impower/spark-engine/src/game/modules/audio/audioRandomDefinitions";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { envelopePoints } from "../src/synth/envelopePointOperations";
import { rollChange, rollSynth, SYNTH_FAMILIES, type SynthFamily } from "../src/synth/rollSynth";
import { setField } from "../src/inspector/fieldOperations";
import { SynthInspector, type SynthEditor } from "../src/synth/SynthInspector";
import type { SynthCommit } from "../src/synth/SynthPreviewController";
import { setup, story, uri } from "./synthFieldHarness";

const SAMPLE_RATE = 48_000;

const family = (key: string) => SYNTH_FAMILIES.find((entry) => entry.key === key)!;

const typewriter = family("typewriter");

const plain = `define coin as synth with
  -- a coin pickup
  pitch = { frequency = 660 }
end
`;

async function seededRender(synth: Record<string, unknown>) {
  vi.resetModules();
  const { renderSynthOneShot } = await import("@impower/spark-engine/src/game/modules/audio/utils/renderSynthOneShot");
  const buffer = renderSynthOneShot(structuredClone(synth) as unknown as Synth, SAMPLE_RATE);
  return { sound: buffer.soundBuffer, volume: buffer.volumeBuffer, pitch: buffer.pitchBuffer };
}

async function expectSameSound(a: Record<string, unknown>, b: Record<string, unknown>) {
  const left = await seededRender(a);
  const right = await seededRender(b);
  expect(Array.from(left.sound)).toEqual(Array.from(right.sound));
  expect(Array.from(left.volume)).toEqual(Array.from(right.volume));
  expect(Array.from(left.pitch)).toEqual(Array.from(right.pitch));
}

async function roll(
  harness: ReturnType<typeof setup>,
  chosen: SynthFamily,
  seed: number,
) {
  const draws = vi.fn(randomizer(seed));
  await harness.controller.select({ uri, line: 4 });
  const defaults = harness.state()!.target.defaults!;
  const written = await harness.controller.commit((view) => rollChange(chosen, view, draws));
  if (written) expect(harness.state()?.message).toBeUndefined();
  return { written, message: harness.state()?.message, expected: rollSynth(chosen.key, defaults, randomizer(seed)), draws };
}

describe("rolling a synth preset family into the script", { timeout: 120_000 }, () => {
  it("offers one button per engine preset family", () => {
    expect(SYNTH_FAMILIES.map(({ key }) => key)).toEqual(
      Object.keys(audioRandomDefinitions().synth).map((key) => (key === "$random" ? key : key.slice("$random:".length))),
    );
    expect(SYNTH_FAMILIES.map(({ label }) => label)).toContain("Typewriter");
  });

  it("writes each roll as one edit that compiles to the exact sound it auditions, and Undo and Redo stay silent", async () => {
    const harness = setup(story + plain);
    const { applied, start, played, state, text, type, notice } = harness;
    const history = [text()];

    const first = await roll(harness, typewriter, 7);
    expect(first.written).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    history.push(text());
    await harness.controller.select({ uri, line: 4 });
    await expectSameSound(state()!.target.synth!, first.expected);
    expect(Array.from(played[0]!)).toEqual(Array.from((await seededRender(state()!.target.synth!)).sound));

    const second = await roll(harness, typewriter, 8);
    expect(second.written).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    history.push(text());
    await harness.controller.select({ uri, line: 4 });
    await expectSameSound(state()!.target.synth!, second.expected);
    expect(text()).toContain("-- a coin pickup");

    expect(await harness.controller.commit(setField("volume", 0.4, 0.01))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(3));
    history.push(text());
    expect(applied.map(({ edits, label }) => [label, edits.length > 0])).toEqual([
      ["Roll Typewriter", true],
      ["Roll Typewriter", true],
      ["Change volume", true],
    ]);
    expect(new Set(history).size).toBe(4);

    for (const revision of [history[2]!, history[1]!, history[0]!, history[1]!, history[2]!, history[3]!]) {
      type(revision);
      notice();
      await harness.controller.select({ uri, line: 4 });
    }
    await harness.controller.select({ uri, line: 4 });
    expect(start).toHaveBeenCalledTimes(3);
  });

  it("draws once per roll", async () => {
    const harness = setup(story + plain);
    const { draws } = await roll(harness, typewriter, 3);
    const reference = vi.fn(randomizer(3));
    rollSynth("typewriter", harness.state()!.target.defaults!, reference);
    expect(draws).toHaveBeenCalledTimes(reference.mock.calls.length);
  });

  it("writes a muted roll without auditioning it, and Play then plays the committed sound", async () => {
    const harness = setup(story + plain);
    harness.controller.setAudio(false);
    const { written } = await roll(harness, family("coin"), 11);
    expect(written).toBe(true);
    expect(harness.applied).toHaveLength(1);
    await harness.controller.select({ uri, line: 4 });
    expect(harness.start).not.toHaveBeenCalled();

    harness.controller.setAudio(true);
    await harness.controller.play();
    expect(harness.start).toHaveBeenCalledTimes(1);
    expect(Array.from(harness.played.at(-1)!)).toEqual(
      Array.from((await seededRender(harness.state()!.target.synth!)).sound),
    );
  });

  it("writes Typewriter's ten envelope point records exactly as the engine preset draws them", async () => {
    const harness = setup(story + plain);
    const { expected } = await roll(harness, typewriter, 5);
    await harness.controller.select({ uri, line: 4 });
    const points = envelopePoints(harness.state()!.target.synth);
    expect(points).toHaveLength(10);
    expect(points).toEqual(envelopePoints(expected));
    expect(harness.state()!.target.fields?.["envelope.points.9"]).toBeDefined();
    for (const point of envelopePoints(expected)) {
      expect(harness.text()).toContain(`{ time = ${point["time"]}, level = ${point["level"]} }`);
    }
  });

  it("clears Typewriter's local points when a family that supplies none rolls next", async () => {
    const harness = setup(story + plain);
    await roll(harness, typewriter, 5);
    await harness.controller.select({ uri, line: 4 });
    expect(harness.state()!.target.fields?.["envelope.points"]).toBeDefined();
    const { written, message, expected } = await roll(harness, family("blip"), 9);
    expect(message).toBeUndefined();
    expect(written).toBe(true);
    await harness.controller.select({ uri, line: 4 });
    expect(harness.state()!.target.fields?.["envelope.points"]).toBeUndefined();
    expect(harness.text()).not.toContain("points");
    await expectSameSound(harness.state()!.target.synth!, expected);
  });

  it("keeps an authored expression that already gives the rolled value and the comment beside it", async () => {
    const source = `define coin as synth with
  envelope = { attack = 0.0005 * 2 } -- tuned by ear
  pitch = { frequency = 660 }
end
`;
    const harness = setup(story + source);
    const { written, message, expected } = await roll(harness, typewriter, 2);
    expect(message).toBeUndefined();
    expect(written).toBe(true);
    expect(harness.text()).toContain("attack = 0.0005 * 2");
    expect(harness.text()).toMatch(/} -- tuned by ear$/m);
    await harness.controller.select({ uri, line: 4 });
    await expectSameSound(harness.state()!.target.synth!, expected);
  });

  it("refuses a roll that would replace a calculated value, naming it, with no write or audition", async () => {
    const source = `define coin as synth with
  pitch = { frequency = 660 }
  delay = { on = true, length = 2 * 0.1 }
end
`;
    const harness = setup(story + source);
    const { written } = await roll(harness, typewriter, 2);
    expect(written).toBe(false);
    expect(harness.state()?.message).toBe("delay.length is calculated on line 6. Edit it in the script. The Typewriter roll was not written.");
    expect(harness.applied).toHaveLength(0);
    expect(harness.text()).toBe(story + source);
    expect(harness.start).not.toHaveBeenCalled();
  });

  it("refuses a roll that would switch off an effect whose switch is calculated", async () => {
    const source = `define coin as synth with
  pitch = { frequency = 660 }
  delay = { on = 1 == 1, length = 0.2 }
end
`;
    const harness = setup(story + source);
    const { written } = await roll(harness, family("blip"), 2);
    expect(written).toBe(false);
    expect(harness.state()?.message).toBe("delay.on is calculated on line 6. Edit it in the script. The Blip roll was not written.");
    expect(harness.applied).toHaveLength(0);
    expect(harness.text()).toBe(story + source);
    expect(harness.start).not.toHaveBeenCalled();
  });

  it("keeps a calculated table whose value already matches the roll", async () => {
    const harness = setup(story + plain);
    await harness.controller.select({ uri, line: 4 });
    const target = harness.state()!.target;
    const range = target.fields!["pitch"]!.range;
    const rolled = rollSynth("typewriter", target.defaults!, randomizer(2));
    expect(rolled["lowpass"]).toMatchObject({ on: true, cutoff_ramp: 0 });
    const synth = { ...target.synth!, lowpass: structuredClone(rolled["lowpass"]) };
    const view = { synth, target: { ...target, fields: { ...target.fields, lowpass: { kind: "expression" as const, range } } } };
    const change = rollChange(typewriter, view, randomizer(2));
    expect(typeof change).toBe("object");
    expect((change as { operations: { path: readonly string[] }[] }).operations.some(({ path }) => path[0] === "lowpass")).toBe(false);
  });

  it("refuses a roll for a stale target with no write or audition", async () => {
    const harness = setup(story + plain);
    await harness.controller.select({ uri, line: 4 });
    harness.type(harness.text().replace("A coin.", "A shiny coin."));
    expect(await harness.controller.commit((view) => rollChange(typewriter, view, randomizer(1)))).toBe(false);
    expect(harness.state()?.message).toBe("The script changed before the edit could be applied.");
    expect(harness.text()).toBe((story + plain).replace("A coin.", "A shiny coin."));
    expect(harness.start).not.toHaveBeenCalled();
  });

  it("removes a local field the roll sets back to its inherited value and adds new fields after it", async () => {
    const source = `define coin as synth with
  pitch = { frequency = 660 }
  phase = 0.25
end
`;
    const harness = setup(story + source);
    const { written, message, expected } = await roll(harness, typewriter, 4);
    expect(message).toBeUndefined();
    expect(written).toBe(true);
    expect(harness.text()).not.toContain("phase");
    await harness.controller.select({ uri, line: 4 });
    await expectSameSound(harness.state()!.target.synth!, expected);
  });
});

const pointsBlock = "    points = {\n      { time = 0, level = 1 },\n      { time = 0.05, level = 0 }\n    }\n";

describe("rolling over groups the definition already writes", { timeout: 120_000 }, () => {
  it.each([
    ["an inline group with one field", "typewriter", "  pitch = { frequency_ramp = 0.5 }\n", ["frequency_ramp"]],
    ["an inline group with two fields", "typewriter", "  pitch = { frequency_ramp = 0.5, frequency_jerk = 0.25 }\n", ["frequency_ramp", "frequency_jerk"]],
    ["a multiline group with one field", "typewriter", "  envelope = {\n    offset = 0.1\n  }\n", ["offset"]],
    ["a multiline group whose comma-less last field is removed", "typewriter", "  envelope = {\n    attack = 0.01,\n    offset = 0.1\n  }\n", ["offset"]],
    ["an inline group with a trailing comma", "typewriter", "  envelope = { attack = 0.01, offset = 0.1, }\n", ["offset"]],
    ["an empty group", "typewriter", "  envelope = {}\n", []],
    ["a group that writes only points", "blip", `  envelope = {\n${pointsBlock}  }\n`, ["points"]],
    ["an empty point list holding a note", "typewriter", "  envelope = {\n    points = {\n      -- keep my note\n    }\n  }\n", []],
    ["a shorter point list holding a note", "typewriter", "  envelope = {\n    points = {\n      { time = 0, level = 1 }, -- keep my note\n      { time = 0.05, level = 0 }\n    }\n  }\n", []],
  ])("writes the roll for %s as valid script that sounds like the draw", async (_, key, body, removed) => {
    const source = `define coin as synth with\n  -- a coin pickup\n${body}end\n`;
    const harness = setup(story + source);
    const { written, message, expected } = await roll(harness, family(key as string), 7);
    expect(message).toBeUndefined();
    expect(written).toBe(true);
    expect(harness.applied).toHaveLength(1);
    for (const field of removed as string[]) expect(harness.text()).not.toContain(field);
    expect(harness.text()).toContain("-- a coin pickup");
    if ((body as string).includes("-- keep my note")) expect(harness.text()).toContain("-- keep my note");
    await harness.controller.select({ uri, line: 4 });
    expect(harness.state()!.target.diagnostic).toBeUndefined();
    await expectSameSound(harness.state()!.target.synth!, expected);
  });

  it("clears points a parent synth writes when the rolled family has none", async () => {
    const source = `define parent_key as synth with\n  envelope = {\n${pointsBlock}  }\nend\ndefine coin as parent_key with\n  volume = 0.5\nend\n`;
    const harness = setup(story + source);
    await harness.controller.select({ uri, line: 12 });
    const defaults = harness.state()!.target.defaults!;
    expect(await harness.controller.commit((view) => rollChange(family("blip"), view, randomizer(7)))).toBe(true);
    expect(harness.state()?.message).toBeUndefined();
    expect(harness.text()).toMatch(/define coin as parent_key with[\s\S]*points = \{\}/);
    await harness.controller.select({ uri, line: 12 });
    expect(envelopePoints(harness.state()!.target.synth)).toEqual([]);
    await expectSameSound(harness.state()!.target.synth!, rollSynth("blip", defaults, randomizer(7)));
  });
});

describe("the Randomize tab", { timeout: 120_000 }, () => {
  it("rolls the activated family through the editor, silently opens and keeps focus for another roll", async () => {
    const harness = setup(story + plain);
    await harness.controller.select({ uri, line: 4 });
    const commits: SynthCommit[] = [];
    const editor: SynthEditor = {
      beginGesture() {},
      draftValues() {},
      cancelDraft() {},
      commit: async (change) => {
        commits.push(change);
        return true;
      },
      restorable: () => undefined,
    };
    const onPlay = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    await act(() => {
      render(h(SynthInspector, { state: harness.state()!, editor, onPlay, onBack() {} }), host);
    });
    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((tab) => [tab.textContent, tab.getAttribute("aria-selected")])).toEqual([["Edit", "true"], ["Randomize", "false"]]);
    await act(() => tabs[1]!.click());
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Randomize");
    const panel = host.querySelector('[role="tabpanel"]#synth-panel-randomize')!;
    expect(panel.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("Roll a preset family");
    const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>("button.synth-family"));
    expect(buttons.map((button) => button.textContent)).toEqual(SYNTH_FAMILIES.map(({ label }) => label));
    expect(commits).toHaveLength(0);
    expect(onPlay).not.toHaveBeenCalled();
    expect(harness.start).not.toHaveBeenCalled();

    const button = buttons.find((entry) => entry.textContent === "Typewriter")!;
    button.focus();
    await act(() => button.click());
    await act(() => button.click());
    expect(commits).toHaveLength(2);
    expect(document.activeElement).toBe(button);
    expect(onPlay).not.toHaveBeenCalled();
    render(null, host);
    host.remove();
  });
});
