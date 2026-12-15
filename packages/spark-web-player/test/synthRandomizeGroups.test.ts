import { randomizer } from "@impower/spark-engine/src/game/core/utils/randomizer";
import { describe, expect, it } from "vitest";
import { envelopePoints } from "../src/synth/envelopePointOperations";
import { rollChange, rollSynth } from "../src/synth/rollSynth";
import { setup, story, uri } from "./synthFieldHarness";
import { expectSameSound, family, roll, typewriter } from "./synthRollHarness";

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

  it.each([
    ["grows", 1],
    ["shrinks", 11],
  ])("%s a written point list whose first record has a calculated level the draw matches", async (_, count) => {
    const records = Array.from({ length: count as number }, (__, index) =>
      index === 0 ? "{ time = 0, level = 0.5 * 2 }" : `{ time = ${index / 1000}, level = 0.5 }`);
    const source = `define coin as synth with\n  envelope = {\n    points = {\n${records.map((record) => `      ${record}`).join(",\n")}\n    }\n  }\nend\n`;
    const harness = setup(story + source);
    const { written, message, expected } = await roll(harness, typewriter, 7);
    expect(message).toBeUndefined();
    expect(written).toBe(true);
    expect(harness.text()).toContain("level = 0.5 * 2");
    await harness.controller.select({ uri, line: 4 });
    expect(envelopePoints(harness.state()!.target.synth)).toEqual(envelopePoints(expected));
    await expectSameSound(harness.state()!.target.synth!, expected);
  });

  it("names the calculated record that conflicts with the draw, not an earlier one that matches", async () => {
    const source = `define coin as synth with
  envelope = {
    points = {
      { time = 0, level = 0.5 * 2 },
      { time = 0.011, level = 0.25 * 2 }
    }
  }
end
`;
    const harness = setup(story + source);
    const { written } = await roll(harness, typewriter, 7);
    expect(written).toBe(false);
    expect(harness.state()?.message).toBe("envelope.points.1.level is calculated on line 8. Edit it in the script. The Typewriter roll was not written.");
    expect(harness.applied).toHaveLength(0);
    expect(harness.start).not.toHaveBeenCalled();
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
