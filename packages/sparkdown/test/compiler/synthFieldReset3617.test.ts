import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { defineNodeAt, planDefinitionEdits } from "../../src/compiler/inspector/definitionFieldSources";
import type { FieldOperation } from "../../src/compiler/types/inspectionTypes";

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

describe("resetting a field in a define synth body", () => {
  it("removes the space before a trailing comment with the field", () => {
    const text = "define synth.coin {\n  shape = \"triangle\" -- bright\n  volume = 0.3\n}\n";
    expect(edit(text, 0, [{ kind: "reset", path: ["shape"] }])).toEqual({
      text: "define synth.coin {\n  -- bright\n  volume = 0.3\n}\n",
      count: 1,
    });
  });

  it("keeps the indent and drops the space before a trailing comment when a field follows another", () => {
    const last = "define synth.coin {\n  volume = 0.3\n  shape = \"triangle\" -- bright\n}\n";
    expect(edit(last, 0, [{ kind: "reset", path: ["shape"] }])).toEqual({
      text: "define synth.coin {\n  volume = 0.3\n  -- bright\n}\n",
      count: 1,
    });
    const middle = "define synth.coin {\n  volume = 0.3\n  shape = \"triangle\" -- bright\n  speed = 2\n}\n";
    expect(edit(middle, 0, [{ kind: "reset", path: ["shape"] }])).toEqual({
      text: "define synth.coin {\n  volume = 0.3\n  -- bright\n  speed = 2\n}\n",
      count: 1,
    });
  });

  it("keeps the indent of a later field with a trailing comment in a multi-line group", () => {
    const text = "define synth.coin {\n  envelope = {\n    attack = 0.010,\n    release = 0.080 -- long\n  }\n}\n";
    expect(edit(text, 0, [{ kind: "reset", path: ["envelope", "release"] }])).toEqual({
      text: "define synth.coin {\n  envelope = {\n    attack = 0.010\n    -- long\n  }\n}\n",
      count: 2,
    });
  });

  it("removes the `declare` with the field it adds", () => {
    const text = "define synth.coin {\n  declare mood = 1\n  volume = 0.3\n}\n";
    expect(edit(text, 0, [{ kind: "reset", path: ["mood"] }])).toEqual({
      text: "define synth.coin {\n  volume = 0.3\n}\n",
      count: 1,
    });
    const inside = "define synth.coin {\n  envelope {\n    declare mood = 1\n    attack = 0.010\n  }\n}\n";
    expect(edit(inside, 0, [{ kind: "reset", path: ["envelope", "mood"] }])).toEqual({
      text: "define synth.coin {\n  envelope {\n    attack = 0.010\n  }\n}\n",
      count: 1,
    });
  });

  it("keeps an earlier group of the same name when resetting a field of the later one", () => {
    const text = "define synth.coin {\n  envelope = { release = 0.080 }\n  envelope = { attack = 0.010 }\n}\n";
    expect(edit(text, 0, [{ kind: "reset", path: ["envelope", "attack"] }])).toEqual({
      text: text.replace("{ attack = 0.010 }", "{  }"),
      count: 1,
    });
  });
});
