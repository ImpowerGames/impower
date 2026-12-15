import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import {
  defineNodeAt,
  planDefinitionEdits,
  type FieldOperation,
} from "../../src/compiler/utils/definitionFieldSources";

const uri = "file:///synth.sd";

const edit = (text: string, line: number, operations: FieldOperation[]) => {
  const registry = new SparkdownDocumentRegistry(["semantics"]);
  registry.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  const document = registry.get(uri)!;
  const define = defineNodeAt(registry.tree(uri)!, document, line);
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

const points = [
  { time: 0, level: 1 },
  { time: 0.046, level: 0.91 },
  { time: 0.069, level: 0 },
];

describe("planning a roll's edits in one transaction", () => {
  it("removes the last field and adds new fields after the remaining ones", () => {
    const source = `define coin as synth with
  pitch = { frequency = 660 }
  phase = 0.25
end
`;
    expect(edit(source, 0, [
      { kind: "reset", path: ["phase"] },
      { kind: "set", path: ["volume"], value: 0.31 },
      { kind: "set", path: ["bandpass"], value: { on: true, q: 0.96 } },
    ])).toEqual({
      text: `define coin as synth with
  pitch = { frequency = 660 }
  volume = 0.31
  bandpass = { on = true, q = 0.96 }
end
`,
      count: 1,
    });
  });

  it("removes the last field of a multiline table and adds fields after the remaining ones", () => {
    const source = `define coin as synth with
  envelope = {
    attack = 0.01,
    release = 0.08
  }
end
`;
    expect(edit(source, 0, [
      { kind: "set", path: ["envelope", "attack"], value: 0.001 },
      { kind: "reset", path: ["envelope", "release"] },
      { kind: "set", path: ["envelope", "decay"], value: 0.016 },
      { kind: "set", path: ["envelope", "sustain"], value: 0.027 },
    ])).toEqual({
      text: `define coin as synth with
  envelope = {
    attack = 0.001,
    decay = 0.016,
    sustain = 0.027,
  }
end
`,
      count: 1,
    });
  });

  it("removes the last field of an inline table with a trailing comma and adds fields to it", () => {
    expect(edit(`define coin as synth with
  envelope = { attack = 0.01, offset = 0.1, }
end
`, 0, [
      { kind: "reset", path: ["envelope", "offset"] },
      { kind: "set", path: ["envelope", "decay"], value: 0.016 },
      { kind: "set", path: ["envelope", "sustain"], value: 0.027 },
    ])).toMatchObject({
      text: `define coin as synth with
  envelope = { attack = 0.01, decay = 0.016, sustain = 0.027, }
end
`,
    });
  });

  it("fills an empty table with several fields", () => {
    expect(edit(`define coin as synth with
  envelope = {}
end
`, 0, [
      { kind: "set", path: ["envelope", "attack"], value: 0.001 },
      { kind: "set", path: ["envelope", "decay"], value: 0.016 },
    ])).toMatchObject({
      text: `define coin as synth with
  envelope = { attack = 0.001, decay = 0.016 }
end
`,
    });
  });

  it("removes a table's only field and adds another, keeping the table", () => {
    expect(edit(`define coin as synth with
  pitch = { frequency_ramp = 0.5 }
end
`, 0, [
      { kind: "reset", path: ["pitch", "frequency_ramp"] },
      { kind: "set", path: ["pitch", "frequency"], value: 6250 },
    ])).toMatchObject({
      text: `define coin as synth with
  pitch = { frequency = 6250 }
end
`,
    });
  });

  it("separates several fields added to a multiline table whose last field has no comma", () => {
    const source = `define coin as synth with
  envelope = {
    offset = 0.1 -- keep
  }
end
`;
    expect(edit(source, 0, [
      { kind: "set", path: ["envelope", "offset"], value: 0.2 },
      { kind: "set", path: ["envelope", "attack"], value: 0.001 },
      { kind: "set", path: ["envelope", "decay"], value: 0.016 },
    ])).toMatchObject({
      text: `define coin as synth with
  envelope = {
    offset = 0.2, -- keep
    attack = 0.001,
    decay = 0.016
  }
end
`,
    });
  });

  it("lays out point records added to a written multiline table one record per line", () => {
    const source = `define coin as synth with
  envelope = {
    attack = 0.01
  }
end
`;
    expect(edit(source, 0, [{ kind: "set", path: ["envelope", "points"], value: points }])).toMatchObject({
      text: `define coin as synth with
  envelope = {
    attack = 0.01,
    points = {
      { time = 0, level = 1 },
      { time = 0.046, level = 0.91 },
      { time = 0.069, level = 0 }
    }
  }
end
`,
    });
  });

  it("replaces a written point list with records of a different length, keeping its layout", () => {
    const source = `define coin as synth with
  envelope = {
    points = {
      { time = 0, level = 1 },
      { time = 0.02, level = 0 }
    }
  }
end
`;
    expect(edit(source, 0, [{ kind: "set", path: ["envelope", "points"], value: points }])).toEqual({
      text: `define coin as synth with
  envelope = {
    points = {
      { time = 0, level = 1 },
      { time = 0.046, level = 0.91 },
      { time = 0.069, level = 0 }
    }
  }
end
`,
      count: 1,
    });
    expect(edit(`define coin as synth with
  envelope = { points = {} }
end
`, 0, [{ kind: "set", path: ["envelope", "points"], value: points }])).toMatchObject({
      text: `define coin as synth with
  envelope = { points = { { time = 0, level = 1 }, { time = 0.046, level = 0.91 }, { time = 0.069, level = 0 } } }
end
`,
    });
  });

  it("lays out a new block that holds point records one record per line", () => {
    const source = `define coin as synth with
  pitch = { frequency = 660 }
end
`;
    expect(edit(source, 0, [
      { kind: "set", path: ["envelope"], value: { attack: 0.001, points } },
      { kind: "set", path: ["delay"], value: { on: true, length: 0.000435 } },
    ])).toEqual({
      text: `define coin as synth with
  pitch = { frequency = 660 }
  envelope = {
    attack = 0.001,
    points = {
      { time = 0, level = 1 },
      { time = 0.046, level = 0.91 },
      { time = 0.069, level = 0 }
    }
  }
  delay = { on = true, length = 0.000435 }
end
`,
      count: 1,
    });
  });

  it("plans an operation that depends on an earlier one in the batch", () => {
    expect(edit(`define coin as synth with
  pitch = { frequency = 660 }
end
`, 0, [
      { kind: "set", path: ["envelope", "points"], value: [{ time: 0, level: 1 }] },
      { kind: "insert", path: ["envelope", "points"], index: 1, value: { time: 0.069, level: 0 } },
    ])).toMatchObject({
      text: `define coin as synth with
  pitch = { frequency = 660 }
  envelope = { points = { { time = 0, level = 1 }, { time = 0.069, level = 0 } } }
end
`,
    });
  });

  it("names the original line when an operation in a batch is refused", () => {
    expect(edit(`scene start
  Coin.
end
define coin as synth with
  pitch = { frequency = 660 }
  delay = { on = true, length = 2 * 0.1 }
end
`, 3, [
      { kind: "reset", path: ["pitch"] },
      { kind: "set", path: ["delay", "length"], value: 0.0004 },
    ])).toEqual({ refused: "delay.length is calculated on line 6. Edit it in the script." });
  });

  it("keeps the comments of a list it replaces", () => {
    const source = `define coin as synth with
  envelope = {
    points = {
      -- keep my note
    }
  }
end
`;
    expect(edit(source, 0, [{ kind: "set", path: ["envelope", "points"], value: points.slice(0, 2) }])).toEqual({
      text: `define coin as synth with
  envelope = {
    points = {
      { time = 0, level = 1 },
      { time = 0.046, level = 0.91 }
      -- keep my note
    }
  }
end
`,
      count: 1,
    });
  });

  it("refuses to replace a list that holds a calculated value and names it", () => {
    const source = `define coin as synth with
  envelope = { points = { { time = 0, level = 0.5 * 2 } } }
end
`;
    expect(edit(source, 0, [{ kind: "set", path: ["envelope", "points"], value: points }])).toEqual({
      refused: "envelope.points.0.level is calculated on line 2. Edit it in the script.",
    });
  });
});
