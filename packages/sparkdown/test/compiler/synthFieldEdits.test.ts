import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import {
  defineNodeAt,
  planDefinitionEdits,
  definitionFieldSources,
  type FieldOperation,
} from "../../src/compiler/utils/definitionFieldSources";
import { synthNumberFields } from "../../src/compiler/utils/synthFieldSources";
import { formatFieldNumber, nudgeFieldNumber } from "../../src/compiler/utils/formatFieldNumber";

const uri = "file:///synth.sd";

const open = (text: string) => {
  const registry = new SparkdownDocumentRegistry(["semantics"]);
  registry.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  return { document: registry.get(uri)!, tree: registry.tree(uri)! };
};

const edit = (text: string, line: number, operations: FieldOperation[]) => {
  const { document, tree } = open(text);
  const define = defineNodeAt(tree, document, line);
  if (!define) throw new Error("no define at line " + line);
  const result = planDefinitionEdits(document, define, operations, "synth");
  if ("refused" in result) return result;
  const edits = [...result.edits].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start));
  let out = text;
  for (const { range, newText } of edits) {
    out = out.slice(0, document.offsetAt(range.start)) + newText + out.slice(document.offsetAt(range.end));
  }
  return { text: out, count: result.edits.length };
};

const coin = `scene start
  Coin.
end
define synth.coin {
  shape = "triangle" -- bright
  envelope = { attack = 0.010, release = 0.080 }
  pitch = {
    frequency = 660, -- base
    frequency_ramp = -0.2
  }
  delay = { on = true, length = 2 * 0.1 }
}
`;

const coinAsSynthWith = `scene start
  Coin.
end
define coin as synth with
  shape = "triangle" -- bright
  envelope = { attack = 0.010, release = 0.080 }
  pitch = {
    frequency = 660, -- base
    frequency_ramp = -0.2
  }
  delay = { on = true, length = 2 * 0.1 }
end
`;

describe("synth field sources", () => {
  it("maps nested literals, expressions and tables to their source ranges", () => {
    const { document, tree } = open(coin);
    const sources = definitionFieldSources(document, defineNodeAt(tree, document, 3)!);
    const textOf = (path: string) => document.getText(sources[path]!.range);
    expect(sources["envelope.attack"]).toMatchObject({ kind: "literal", value: 0.01 });
    expect(textOf("envelope.attack")).toBe("0.010");
    expect(sources["pitch.frequency_ramp"]).toMatchObject({ kind: "literal", value: -0.2 });
    expect(textOf("pitch.frequency_ramp")).toBe("-0.2");
    expect(sources["delay.length"]).toMatchObject({ kind: "expression" });
    expect(textOf("delay.length")).toBe("2 * 0.1");
    expect(sources["shape"]).toMatchObject({ kind: "literal", value: "triangle" });
    expect(sources["envelope"]).toMatchObject({ kind: "table" });
  });
});

describe("synth field edits", () => {
  it("replaces only the authored nested literal and keeps its precision", () => {
    expect(edit(coin, 3, [{ kind: "set", path: ["envelope", "attack"], value: 0.013, step: 0.001 }])).toEqual({
      text: coin.replace("attack = 0.010", "attack = 0.013"),
      count: 1,
    });
  });

  it("writes nothing for a same-value release", () => {
    expect(edit(coin, 3, [{ kind: "set", path: ["envelope", "attack"], value: 0.01, step: 0.001 }])).toEqual({ text: coin, count: 0 });
  });

  it("refuses to overwrite a calculated value and names its line", () => {
    expect(edit(coin, 3, [{ kind: "set", path: ["delay", "length"], value: 0.3 }])).toEqual({
      refused: "delay.length is calculated on line 11. Edit it in the script.",
    });
  });

  it("adds an inherited field to an inline table as its local override", () => {
    const result = edit(coin, 3, [{ kind: "set", path: ["envelope", "decay"], value: 0.02, step: 0.001 }]);
    expect(result).toEqual({ text: coin.replace("release = 0.080 }", "release = 0.080, decay = 0.02 }"), count: 1 });
  });

  it("adds an inline field after the last item's comment and separator", () => {
    const noted = "define synth.coin {\n  envelope = { attack = 0.01 --[[ attack note ]], }\n}\n";
    expect(edit(noted, 0, [{ kind: "set", path: ["envelope", "release"], value: 0.08, step: 0.001 }])).toEqual({
      text: noted.replace("--[[ attack note ]], }", "--[[ attack note ]], release = 0.08, }"),
      count: 1,
    });
    const bare = "define synth.coin {\n  envelope = { attack = 0.01 --[[ attack note ]] }\n}\n";
    expect(edit(bare, 0, [{ kind: "set", path: ["envelope", "release"], value: 0.08, step: 0.001 }])).toEqual({
      text: bare.replace("--[[ attack note ]] }", "--[[ attack note ]], release = 0.08 }"),
      count: 1,
    });
    const afterComma = "define synth.coin {\n  envelope = { attack = 0.01, --[[ attack note ]] }\n}\n";
    expect(edit(afterComma, 0, [{ kind: "set", path: ["envelope", "release"], value: 0.08, step: 0.001 }])).toEqual({
      text: afterComma.replace("--[[ attack note ]] }", "--[[ attack note ]] release = 0.08, }"),
      count: 1,
    });
  });

  it("adds an inherited field to a multi-line table on its own line", () => {
    const result = edit(coin, 3, [{ kind: "set", path: ["pitch", "frequency_jerk"], value: 0.5, step: 0.001 }]);
    expect(result).toEqual({
      text: coin.replace("frequency_ramp = -0.2\n", "frequency_ramp = -0.2,\n    frequency_jerk = 0.5\n"),
      count: 1,
    });
  });

  it("adds a missing group as one new property after the last one", () => {
    const result = edit(coin, 3, [{ kind: "set", path: ["vibrato", "on"], value: true }]);
    expect(result).toEqual({
      text: coin.replace("length = 2 * 0.1 }\n", "length = 2 * 0.1 }\n  vibrato = { on = true }\n"),
      count: 1,
    });
  });

  it("writes into an empty partial synth", () => {
    const partial = "define synth.blip {\n}\n";
    expect(edit(partial, 0, [{ kind: "set", path: ["volume"], value: 0.25, step: 0.01 }])).toEqual({
      text: "define synth.blip {\n  volume = 0.25\n}\n",
      count: 1,
    });
  });

  it("resets one field without touching its neighbours or comments", () => {
    const result = edit(coin, 3, [{ kind: "reset", path: ["pitch", "frequency_ramp"] }]);
    expect(result).toEqual({ text: coin.replace("\n    frequency_ramp = -0.2", ""), count: 1 });
    const inline = edit(coin, 3, [{ kind: "reset", path: ["envelope", "attack"] }]);
    expect(inline).toEqual({ text: coin.replace("attack = 0.010, ", ""), count: 1 });
  });

  it("removes the whole group when its last local field is reset", () => {
    const single = coin.replace("envelope = { attack = 0.010, release = 0.080 }", "envelope = { attack = 0.010 }");
    expect(edit(single, 3, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: single.replace("  envelope = { attack = 0.010 }\n", ""),
      count: 1,
    });
  });

  it("removes a whole group and keeps a trailing comment on its line", () => {
    expect(edit(coinAsSynthWith, 3, [{ kind: "reset", path: ["delay"] }])).toEqual({
      text: coinAsSynthWith.replace("  delay = { on = true, length = 2 * 0.1 }\n", ""),
      count: 1,
    });
    expect(edit(coinAsSynthWith, 3, [{ kind: "reset", path: ["shape"] }])).toEqual({
      text: coinAsSynthWith.replace(`shape = "triangle" `, ""),
      count: 1,
    });
  });

  it("resets the whole synth while keeping comments", () => {
    expect(edit(coin, 3, [{ kind: "reset", path: [] }])).toEqual({
      text: "scene start\n  Coin.\nend\ndefine synth.coin {\n  -- bright\n  -- base\n}\n",
      count: 4,
    });
  });

  it("writes several fields in one transaction", () => {
    const result = edit(coin, 3, [
      { kind: "set", path: ["tremolo", "order"], value: 4 },
      { kind: "set", path: ["delay", "order"], value: 0 },
    ]);
    expect(result).toEqual({
      text: coin.replace("length = 2 * 0.1 }\n", "length = 2 * 0.1, order = 0 }\n  tremolo = { order = 4 }\n"),
      count: 1,
    });
  });

  it("keeps a comment in an empty table when adding its first field", () => {
    const noted = "define synth.coin {\n  envelope = { -- tune later\n  }\n}\n";
    expect(edit(noted, 0, [{ kind: "set", path: ["envelope", "attack"], value: 0.02, step: 0.001 }])).toEqual({
      text: "define synth.coin {\n  envelope = { attack = 0.02 -- tune later\n  }\n}\n",
      count: 1,
    });
  });

  it("keeps a comment line between table items when resetting the item before it", () => {
    const noted = "define synth.coin {\n  envelope = { attack = 0.010,\n    -- release is tuned by ear\n    release = 0.080 }\n}\n";
    expect(edit(noted, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: noted.replace("attack = 0.010,", ""),
      count: 1,
    });
    expect(edit(noted, 0, [{ kind: "reset", path: ["envelope", "release"] }])).toEqual({
      text: noted.replace("attack = 0.010,", "attack = 0.010").replace("    release = 0.080 }", " }"),
      count: 2,
    });
  });

  it("keeps a group whose only remaining field sits beside a comment", () => {
    const noted = "define synth.coin {\n  envelope = {\n    -- slow swell\n    attack = 0.5\n  }\n}\n";
    expect(edit(noted, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: "define synth.coin {\n  envelope = {\n    -- slow swell\n  }\n}\n",
      count: 1,
    });
  });

  it("adds a field after a table item's trailing comment rather than before it", () => {
    const result = edit(coin, 3, [{ kind: "set", path: ["pitch", "frequency_torque"], value: 0.1, step: 0.001 }]);
    expect(result).toEqual({
      text: coin.replace("frequency_ramp = -0.2\n", "frequency_ramp = -0.2,\n    frequency_torque = 0.1\n"),
      count: 1,
    });
    const commented = coin.replace("frequency_ramp = -0.2\n", "frequency_ramp = -0.2 -- falls\n");
    expect(edit(commented, 3, [{ kind: "set", path: ["pitch", "frequency_torque"], value: 0.1, step: 0.001 }])).toEqual({
      text: commented.replace("frequency_ramp = -0.2 -- falls\n", "frequency_ramp = -0.2, -- falls\n    frequency_torque = 0.1\n"),
      count: 2,
    });
  });

  it("adds a missing group inside a definition written on one line", () => {
    const one = "define synth.coin { envelope = { attack = 0.010 } }\n";
    expect(edit(one, 0, [{ kind: "set", path: ["vibrato", "on"], value: true }])).toEqual({
      text: "define synth.coin { envelope = { attack = 0.010 }\n  vibrato = { on = true }\n}\n",
      count: 1,
    });
  });

  it("adds several groups inside a definition written on one line", () => {
    const one = "define synth.coin { volume = 0.3 }\n";
    expect(edit(one, 0, [
      { kind: "set", path: ["delay", "order"], value: 1 },
      { kind: "set", path: ["bitcrush", "order"], value: 0 },
    ])).toEqual({
      text: "define synth.coin { volume = 0.3\n  delay = { order = 1 }\n  bitcrush = { order = 0 }\n}\n",
      count: 1,
    });
  });

  it("removes a field's separator past a block comment and keeps the comment", () => {
    const noted = "define synth.coin {\n  envelope = { attack = 0.010 --[[ Keep this note ]], release = 0.080 }\n}\n";
    expect(edit(noted, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: "define synth.coin {\n  envelope = {  --[[ Keep this note ]] release = 0.080 }\n}\n",
      count: 2,
    });
  });

  it("keeps comments inside a group and a synth that are reset", () => {
    const noted = "define synth.coin {\n  envelope = {\n    -- Keep the attack note\n    attack = 0.5\n  }\n  volume = 0.3 --[[ quiet ]]\n}\n";
    expect(edit(noted, 0, [{ kind: "reset", path: ["envelope"] }])).toEqual({
      text: "define synth.coin {\n  -- Keep the attack note\n  volume = 0.3 --[[ quiet ]]\n}\n",
      count: 1,
    });
    expect(edit(noted, 0, [{ kind: "reset", path: [] }])).toEqual({
      text: "define synth.coin {\n  -- Keep the attack note\n  --[[ quiet ]]\n}\n",
      count: 2,
    });
  });

  it("edits the last of repeated keys and resets them all", () => {
    const twice = "define synth.coin {\n  envelope = { attack = 0.010, attack = 0.020, release = 0.080 }\n}\n";
    const { document, tree } = open(twice);
    expect(definitionFieldSources(document, defineNodeAt(tree, document, 0)!)["envelope.attack"]).toMatchObject({ value: 0.02 });
    expect(edit(twice, 0, [{ kind: "set", path: ["envelope", "attack"], value: 0.03, step: 0.001 }])).toEqual({
      text: twice.replace("attack = 0.020", "attack = 0.030"),
      count: 1,
    });
    expect(edit(twice, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: twice.replace("attack = 0.010, attack = 0.020, ", ""),
      count: 1,
    });
  });

  it("maps and edits a field written with a bracketed string key", () => {
    const keyed = "define synth.coin {\n  envelope = { [\"attack\"] = 0.010, release = 0.080 }\n}\n";
    const { document, tree } = open(keyed);
    expect(definitionFieldSources(document, defineNodeAt(tree, document, 0)!)["envelope.attack"]).toMatchObject({ kind: "literal", value: 0.01 });
    expect(edit(keyed, 0, [{ kind: "set", path: ["envelope", "attack"], value: 0.02, step: 0.001 }])).toEqual({
      text: keyed.replace("0.010", "0.020"),
      count: 1,
    });
    expect(edit(keyed, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: keyed.replace("[\"attack\"] = 0.010, ", ""),
      count: 1,
    });
  });

  it("adds a field after a long comment that follows the last item, not inside it", () => {
    const noted = "define synth.coin {\n  envelope = {\n    attack = 0.010 --[[ keep\n    this note ]]\n  }\n}\n";
    expect(edit(noted, 0, [{ kind: "set", path: ["envelope", "release"], value: 0.08, step: 0.001 }])).toEqual({
      text: "define synth.coin {\n  envelope = {\n    attack = 0.010, --[[ keep\n    this note ]]\n    release = 0.08\n  }\n}\n",
      count: 2,
    });
    const top = "define synth.coin {\n  volume = 0.3 --[[ quiet,\n  for now ]]\n}\n";
    expect(edit(top, 0, [{ kind: "set", path: ["phase"], value: 0.5, step: 0.01 }])).toEqual({
      text: "define synth.coin {\n  volume = 0.3 --[[ quiet,\n  for now ]]\n  phase = 0.5\n}\n",
      count: 1,
    });
  });

  it("treats a signed number with a comment after its sign as calculated", () => {
    const signed = "define synth.coin {\n  pitch = { frequency_ramp = - --[[ keep pitch note ]] 0.200 }\n}\n";
    const { document, tree } = open(signed);
    expect(definitionFieldSources(document, defineNodeAt(tree, document, 0)!)["pitch.frequency_ramp"]).toMatchObject({ kind: "expression" });
    expect(edit(signed, 0, [{ kind: "set", path: ["pitch", "frequency_ramp"], value: -0.25, step: 0.001 }])).toEqual({
      refused: "pitch.frequency_ramp is calculated on line 2. Edit it in the script.",
    });
    expect(edit(signed.replace("- --[[ keep pitch note ]] 0.200", "- 0.200"), 0, [
      { kind: "set", path: ["pitch", "frequency_ramp"], value: -0.25, step: 0.001 },
    ])).toEqual({ text: signed.replace("- --[[ keep pitch note ]] 0.200", "-0.250"), count: 1 });
  });

  it("finds a bracketed key's opening bracket past a comment that contains one", () => {
    const keyed = "define synth.coin {\n  envelope = { [--[[ attack [ note ]] \"attack\"] = 0.010, release = 0.080 }\n}\n";
    expect(edit(keyed, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: keyed.replace("[--[[ attack [ note ]] \"attack\"] = 0.010, ", "--[[ attack [ note ]] "),
      count: 1,
    });
  });

  it("removes a separator that sits on the next line when resetting a field on its own line", () => {
    const split = "define synth.coin {\n  envelope = {\n    attack = 0.010\n    , release = 0.080\n  }\n}\n";
    expect(edit(split, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: "define synth.coin {\n  envelope = {\n     release = 0.080\n  }\n}\n",
      count: 2,
    });
  });

  it("drops the fields of a group that a later group of the same name replaces", () => {
    const shadowed = "define synth.coin {\n  envelope = { attack = 0.010 }\n  envelope = { release = 0.080 }\n}\n";
    const { document, tree } = open(shadowed);
    const sources = definitionFieldSources(document, defineNodeAt(tree, document, 0)!);
    expect(sources["envelope.attack"]).toBeUndefined();
    expect(sources["envelope.release"]).toMatchObject({ kind: "literal", value: 0.08 });
    const schema = { envelope: { attack: [0.001, 0, 1], release: [0.001, 0, 1] } };
    expect(synthNumberFields(document, tree, undefined, schema).map(({ path }) => path)).toEqual(["envelope.release"]);
  });

  it("keeps a line comment from a removed bracketed key on its own line", () => {
    const keyed = "define synth.coin {\n  envelope = { [-- attack note\n--[[ more detail ]] \"attack\"] = 0.010, release = 0.080 }\n}\n";
    const result = edit(keyed, 0, [{ kind: "reset", path: ["envelope", "attack"] }]);
    expect(result).toEqual({
      text: keyed.replace("[-- attack note\n--[[ more detail ]] \"attack\"] = 0.010, ", "-- attack note\n  --[[ more detail ]] "),
      count: 1,
    });
    const { document, tree } = open((result as { text: string }).text);
    expect(definitionFieldSources(document, defineNodeAt(tree, document, 0)!)["envelope.release"]).toMatchObject({ kind: "literal", value: 0.08 });
  });

  it("keeps an earlier group of the same name when resetting a field of the later one", () => {
    const repeated = "define coin as synth with\n  envelope = { release = 0.080 }\n  envelope = { attack = 0.010 }\nend\n";
    expect(edit(repeated, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: repeated.replace("{ attack = 0.010 }", "{  }"),
      count: 1,
    });
  });

  it("edits only the declaration on the requested line when names repeat", () => {
    const twice = `${coin}define coin as synth with\n  envelope = { attack = 0.010 }\nend\n`;
    const result = edit(twice, 12, [{ kind: "set", path: ["envelope", "attack"], value: 0.02, step: 0.001 }]);
    expect(result).toEqual({
      text: `${coin}define coin as synth with\n  envelope = { attack = 0.020 }\nend\n`,
      count: 1,
    });
  });
});

describe("synth number fields", () => {
  it("lists authored numbers with their schema bounds and flags calculated ones", () => {
    const { document, tree } = open(coin);
    const schema = {
      envelope: { attack: [0.001, 0, 1], release: [0.001, 0, 1] },
      pitch: { frequency: [55, 0, 14080], frequency_ramp: [0.001, -1, 1] },
      delay: { length: [0.000001, 0, 0.5] },
    };
    const fields = synthNumberFields(document, tree, undefined, schema);
    expect(fields.map(({ path, text, line, calculated }) => [path, text, line, calculated ?? false])).toEqual([
      ["envelope.attack", "0.010", 3, false],
      ["envelope.release", "0.080", 3, false],
      ["pitch.frequency", "660", 3, false],
      ["pitch.frequency_ramp", "-0.2", 3, false],
      ["delay.length", "2 * 0.1", 3, true],
    ]);
    expect(fields[0]).toMatchObject({ value: 0.01, step: 0.001, min: 0, max: 1 });
    const sent = JSON.parse(JSON.stringify(fields)) as Record<string, unknown>[];
    expect(sent[4]).toEqual(expect.objectContaining({ path: "delay.length", calculated: true }));
    expect(sent[4]).not.toHaveProperty("value");
  });
});

describe("synth number formatting", () => {
  it("uses the step's precision and keeps the author's trailing digits", () => {
    expect(formatFieldNumber(0.011, 0.001, "0.010")).toBe("0.011");
    expect(formatFieldNumber(0.6, 0.01, "0.5")).toBe("0.6");
    expect(formatFieldNumber(0.02, 0.001, "0.010")).toBe("0.020");
    expect(formatFieldNumber(6206, 55, "6151")).toBe("6206");
    expect(formatFieldNumber(0.000434, 0.000001)).toBe("0.000434");
    expect(formatFieldNumber(-0, 0.01)).toBe("0");
  });

  it("keeps the precision of a value written in scientific notation", () => {
    expect(formatFieldNumber(0.0001, 0.001, "1e-4")).toBe("0.0001");
    expect(nudgeFieldNumber(1e-4, 1, [0.001, 0, 1])).toBe(0.0011);
    expect(formatFieldNumber(nudgeFieldNumber(1e-4, 1, [0.001, 0, 1]), 0.001, "1e-4")).toBe("0.0011");
    expect(nudgeFieldNumber(0.01, 1, [0.001, 0, 1])).toBe(0.011);
  });
});
