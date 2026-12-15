import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import {
  defineNodeAt,
  planDefinitionEdits,
  definitionFieldSources,
  type FieldOperation,
} from "../../src/compiler/utils/definitionFieldSources";
import { synthNumberFields } from "../../src/compiler/utils/synthFieldSources";

const uri = "file:///synth.sd";

const typewriter = readFileSync(
  new URL("../../../spark-engine/test/game/modules/audio/fixtures/story_key.sd", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");

const open = (text: string) => {
  const registry = new SparkdownDocumentRegistry(["semantics"]);
  registry.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  return { document: registry.get(uri)!, tree: registry.tree(uri)! };
};

const edit = (text: string, operations: FieldOperation[], line = 0) => {
  const { document, tree } = open(text);
  const result = planDefinitionEdits(document, defineNodeAt(tree, document, line)!, operations, "synth");
  if ("refused" in result) return result;
  const edits = [...result.edits].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start));
  let out = text;
  for (const { range, newText } of edits) {
    out = out.slice(0, document.offsetAt(range.start)) + newText + out.slice(document.offsetAt(range.end));
  }
  return { text: out, count: result.edits.length };
};

const pointLine = (time: string, level: string) => `      { time = ${time}, level = ${level} },\n`;

describe("envelope point records", () => {
  it("maps each of Typewriter's ten points to its own time and level literals", () => {
    const { document, tree } = open(typewriter);
    const sources = definitionFieldSources(document, defineNodeAt(tree, document, 0)!);
    expect(sources["envelope.points"]).toMatchObject({ kind: "list" });
    const pairs = Array.from({ length: 10 }, (_, index) => [
      document.getText(sources[`envelope.points.${index}.time`]!.range),
      document.getText(sources[`envelope.points.${index}.level`]!.range),
    ]);
    expect(pairs).toEqual([
      ["0", "1"], ["0.011", "1"], ["0.012", "0.36"], ["0.023", "0.105"], ["0.035", "0.035"],
      ["0.045", "0.035"], ["0.046", "0.91"], ["0.055", "0.91"], ["0.058", "0.17"], ["0.069", "0"],
    ]);
    expect(sources["envelope.points.6"]).toMatchObject({ kind: "table", range: { start: { line: 16 } } });
    expect(sources["envelope.points.10"]).toBeUndefined();
  });

  it("writes a fractional time and level into one record and nothing else", () => {
    expect(edit(typewriter, [
      { kind: "set", path: ["envelope", "points", "6", "time"], value: 0.048125 },
      { kind: "set", path: ["envelope", "points", "6", "level"], value: 0.525 },
    ])).toEqual({
      text: typewriter.replace("{ time = 0.046, level = 0.91 }", "{ time = 0.048125, level = 0.525 }"),
      count: 1,
    });
  });

  it("inserts a record on its own line before the record it precedes", () => {
    expect(edit(typewriter, [
      { kind: "insert", path: ["envelope", "points"], index: 7, value: { time: 0.0505, level: 0.91 } },
    ])).toEqual({
      text: typewriter.replace(pointLine("0.055", "0.91"), pointLine("0.0505", "0.91") + pointLine("0.055", "0.91")),
      count: 1,
    });
  });

  it("inserts a record above the comments that lead the record it precedes", () => {
    const commented = `define tap as synth with
  envelope = {
    points = {
      { time = 0, level = 1 }, -- start
      -- End of attack
      -- (held)
      { time = 0.1, level = 0 },
    }
  }
end
`;
    expect(edit(commented, [{ kind: "insert", path: ["envelope", "points"], index: 1, value: { time: 0.05, level: 0.5 } }])).toEqual({
      text: commented.replace("      -- End of attack\n", "      { time = 0.05, level = 0.5 },\n      -- End of attack\n"),
      count: 1,
    });
    const first = commented.replace("      { time = 0, level = 1 }, -- start\n", "");
    expect(edit(first, [{ kind: "insert", path: ["envelope", "points"], index: 0, value: { time: 0, level: 1 } }])).toEqual({
      text: first.replace("      -- End of attack\n", "      { time = 0, level = 1 },\n      -- End of attack\n"),
      count: 1,
    });
    const apart = commented.replace("-- (held)\n", "-- (held)\n\n");
    expect(edit(apart, [{ kind: "insert", path: ["envelope", "points"], index: 1, value: { time: 0.05, level: 0.5 } }])).toEqual({
      text: apart.replace("      { time = 0.1, level = 0 },\n", "      { time = 0.05, level = 0.5 },\n      { time = 0.1, level = 0 },\n"),
      count: 1,
    });
  });

  it("inserts a record before a block comment that leads the next record on its line", () => {
    const block = `define tap as synth with
  envelope = {
    points = {
      { time = 0, level = 1 },
      --[[ End of attack ]] { time = 0.1, level = 0 },
    }
  }
end
`;
    expect(edit(block, [{ kind: "insert", path: ["envelope", "points"], index: 1, value: { time: 0.05, level: 0.5 } }])).toEqual({
      text: block.replace("      --[[ End of attack ]]", "      { time = 0.05, level = 0.5 },\n      --[[ End of attack ]]"),
      count: 1,
    });
    const inline = block.replace("{ time = 0, level = 1 },\n      --[[", "{ time = 0, level = 1 }, --[[");
    expect(edit(inline, [{ kind: "insert", path: ["envelope", "points"], index: 1, value: { time: 0.05, level: 0.5 } }])).toEqual({
      text: inline.replace("--[[ End of attack ]]", "{ time = 0.05, level = 0.5 }, --[[ End of attack ]]"),
      count: 1,
    });
  });

  it("writes a record key that is not a plain name in brackets", () => {
    const plain = `define tap as synth with
  volume = 0.4
end
`;
    expect(edit(plain, [{
      kind: "set",
      path: ["envelope", "points"],
      value: [{ time: 0, level: 0.5, "label-text": "attack", end: true, shape: { curve: [1, 2] } }],
    }])).toEqual({
      text: plain.replace("end\n", '  envelope = { points = { { time = 0, level = 0.5, ["label-text"] = "attack", ["end"] = true, shape = { curve = { 1, 2 } } } } }\nend\n'),
      count: 1,
    });
  });

  it("writes a copied record's keys, strings and numbers as Luau reads them back", () => {
    const plain = `define tap as synth with
  volume = 0.4
end
`;
    const bell = String.fromCharCode(7);
    const result = edit(plain, [{
      kind: "set",
      path: ["envelope", "points"],
      value: [{ time: 0.0451234567891234, level: 0.5, [`label${bell}`]: `a"b${bell}` }],
    }]);
    expect(result).toEqual({
      text: plain.replace("end\n", `  envelope = { points = { { time = 0.0451234567891234, level = 0.5, ["label\\007"] = "a\\"b\\007" } } }\nend\n`),
      count: 1,
    });
    const { document, tree } = open((result as { text: string }).text);
    const sources = definitionFieldSources(document, defineNodeAt(tree, document, 0)!);
    expect(sources["envelope.points.0.time"]).toMatchObject({ kind: "literal", value: 0.0451234567891234 });
    expect(sources[`envelope.points.0.label${bell}`]).toMatchObject({ kind: "literal", value: `a"b${bell}` });
  });

  it("reads a list ending in a call or varargs as calculated, since its length is only known when it runs", () => {
    for (const tail of ["pointPair()", "..."]) {
      const { document, tree } = open(`define tap as synth with
  envelope = { points = { { time = 0, level = 1 }, ${tail} } }
end
`);
      const sources = definitionFieldSources(document, defineNodeAt(tree, document, 0)!);
      expect(sources["envelope.points"]).toMatchObject({ kind: "expression" });
      expect(sources["envelope.points.0"]).toBeUndefined();
    }
  });

  it("removes every repeated points key with the last visible record, so inherited points apply", () => {
    const repeated = `define tap as base with
  envelope = { points = { { time = 0, level = 0.5 } }, points = { { time = 0.1, level = 0.75 } } }
end
`;
    expect(edit(repeated, [{ kind: "reset", path: ["envelope", "points", "0"] }])).toEqual({
      text: "define tap as base with\nend\n",
      count: 1,
    });
  });

  it("writes a tiny nonzero value without rounding it to zero", () => {
    const one = `define tap as synth with
  envelope = { points = { { time = 0, level = 0.5 } } }
end
`;
    expect(edit(one, [{ kind: "set", path: ["envelope", "points", "0", "level"], value: 1e-21 }])).toEqual({
      text: one.replace("level = 0.5", "level = 1e-21"),
      count: 1,
    });
    expect(edit(one, [{ kind: "set", path: ["envelope", "points", "0", "level"], value: 1.23456789012e-19 }])).toEqual({
      text: one.replace("level = 0.5", "level = 1.23456789012e-19"),
      count: 1,
    });
  });

  it("appends a record after the last one and gives that one a separator", () => {
    expect(edit(typewriter, [
      { kind: "insert", path: ["envelope", "points"], index: 10, value: { time: 0.08, level: 0 } },
    ])).toEqual({
      text: typewriter.replace("{ time = 0.069, level = 0 }\n", "{ time = 0.069, level = 0 },\n      { time = 0.08, level = 0 }\n"),
      count: 1,
    });
  });

  it("removes one record's line and keeps its neighbours", () => {
    expect(edit(typewriter, [{ kind: "reset", path: ["envelope", "points", "3"] }])).toEqual({
      text: typewriter.replace(pointLine("0.023", "0.105"), ""),
      count: 1,
    });
  });

  it("removes the points override with its last record and keeps the rest of the envelope", () => {
    const one = `define tap as synth with
  envelope = {
    attack = 0.002, -- quick
    points = { { time = 0, level = 0.5 } }
  }
end
`;
    expect(edit(one, [{ kind: "reset", path: ["envelope", "points", "0"] }])).toEqual({
      text: one.replace("\n    points = { { time = 0, level = 0.5 } }", ""),
      count: 1,
    });
  });

  it("removes the points override with its last record even when a comment sits inside the list", () => {
    const commented = `define tap as base with
  volume = 0.4
  envelope = {
    points = {
      -- the second impact
      { time = 0, level = 0.5 }
    }
  }
end
`;
    expect(edit(commented, [{ kind: "reset", path: ["envelope", "points", "0"] }])).toEqual({
      text: "define tap as base with\n  volume = 0.4\n  -- the second impact\nend\n",
      count: 1,
    });
  });

  it("inserts between inline records with the list's own separator", () => {
    const inline = `define tap as synth with
  envelope = { points = { { time = 0, level = 1 }; { time = 0.02, level = 0 } } }
end
`;
    expect(edit(inline, [{ kind: "insert", path: ["envelope", "points"], index: 1, value: { time: 0.01, level: 0.5 } }])).toEqual({
      text: inline.replace("{ time = 0, level = 1 }; ", "{ time = 0, level = 1 }; { time = 0.01, level = 0.5 }; "),
      count: 1,
    });
  });

  it("adds a first record to an empty points table", () => {
    const empty = `define tap as synth with
  envelope = { points = {} }
end
`;
    expect(edit(empty, [{ kind: "insert", path: ["envelope", "points"], index: 0, value: { time: 0, level: 1 } }])).toEqual({
      text: empty.replace("points = {}", "points = { { time = 0, level = 1 } }"),
      count: 1,
    });
  });

  it("writes a whole points list as a new local override", () => {
    const plain = `define tap as synth with
  envelope = { attack = 0.01 }
end
`;
    expect(edit(plain, [{
      kind: "set",
      path: ["envelope", "points"],
      value: [{ time: 0, level: 1 }, { time: 0.0125, level: 0.25 }],
    }])).toEqual({
      text: plain.replace("attack = 0.01 }", "attack = 0.01, points = { { time = 0, level = 1 }, { time = 0.0125, level = 0.25 } } }"),
      count: 1,
    });
  });

  it("refuses a calculated point and a record that is not written", () => {
    const calculated = `define tap as synth with
  envelope = { points = { { time = 0.01 * 2, level = 1 } } }
end
`;
    expect(edit(calculated, [{ kind: "set", path: ["envelope", "points", "0", "time"], value: 0.03 }])).toEqual({
      refused: "envelope.points.0.time is calculated on line 2. Edit it in the script.",
    });
    expect(edit(calculated, [{ kind: "set", path: ["envelope", "points", "1", "time"], value: 0.03 }])).toEqual({
      refused: "envelope.points has no record 2.",
    });
    expect(edit(`define tap as synth with
  envelope = { attack = 0.01 }
end
`, [{ kind: "insert", path: ["envelope", "points"], index: 0, value: { time: 0, level: 1 } }])).toEqual({
      refused: "envelope.points is not written in this synth.",
    });
  });

  it("lists point literals for source scrubbing with the schema's record bounds", () => {
    const { document, tree } = open(typewriter);
    const schema = { envelope: { points: [{ time: [0.000001, 0, 5], level: [0.01, 0, 1] }] } };
    const fields = synthNumberFields(document, tree, undefined, schema);
    expect(fields.find(({ path }) => path === "envelope.points.6.level")).toMatchObject({
      text: "0.91", value: 0.91, step: 0.01, min: 0, max: 1,
    });
    expect(fields.filter(({ path }) => path.startsWith("envelope.points."))).toHaveLength(20);
  });
});
